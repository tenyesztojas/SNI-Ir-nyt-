#!/usr/bin/env node
/**
 * F13 + F20 – böngészős E2E (valódi build, `next start`) helyi Docker-Supabase ellen. Csak helyi.
 *   VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3205 VK_CHROMIUM_PATH=… node scripts/vk-test-env/admin-pilot-browser-e2e.mjs [--out=<json>]
 * Desktop (1280) ÉS mobil (375) nézetben, mindkettőben a teljes folyamat:
 *  jogosultság (anon / nem admin → átirányítás), admin-kezdőlap és 7 aloldal (axe WCAG 2.1 AA, vízszintes túlcsordulás),
 *  pilot létrehozása (konfigurált alapértékek), indítás zárt kapuval (hibaüzenet) és nyitottal, meghívó (egyszer látható kód),
 *  résztvevői beváltás + visszajelzés + hibajelzés + kilépés, meghívó-visszavonás, álnevesített résztvevőlista,
 *  export (szabad szöveg nélkül), lezárás; szakértői szerepkör megadása / visszavonása; munkakör moderálása indoklással;
 *  munkáltató-jóváhagyás megerősítéssel. Szintetikus fiókok (@e2e.invalid); a pilot_enabled kapu az eredetire áll vissza.
 */
import { createRequire } from 'node:module'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { withTimeout, caseStart, onWatchdog, ResultLog } from './_watchdog.mjs'
const require = createRequire(import.meta.url)
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.VK_APP_URL ?? 'http://127.0.0.1:3205').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6) ?? 'e2e-results/f13-f20-admin/results.json'
// F27: folyamatos, atomi eredménymentés (minden eset után) – megszakadt futásnál is megmarad, meddig jutott és mi bukott először
const log = new ResultLog(out, { suite: 'F13/F20 admin E2E', app: (process.env.VK_APP_URL ?? 'http://127.0.0.1:3205') })

const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const admin = createClient(api, svc, { auth: { persistSession: false } })
let fail = 0, n = 0; const results = []
const ok = (c, name, why = '') => { n++; results.push({ name, pass: !!c }); log.add(name, c, why); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const tag = `vkadmbr-${Date.now().toString(36)}`, users = []
async function mkUser(label) {
  const email = `${tag}-${label}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error
  const c = createClient(api, anonKey, { auth: { persistSession: false } })
  const si = await c.auth.signInWithPassword({ email, password }); if (si.error) throw si.error
  const u = { id: data.user.id, email, c, session: si.data.session }; users.push(u); return u
}
const cookieFor = s => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const findings = new Set()
// A teljes oldalt vizsgáljuk; a KÖZÖS fejléc (nem Karrier-komponens, ebben a munkafolyamatban tilos módosítani) találatai
// külön, megállapításként kerülnek a jelentésbe – nem rejtjük el őket, de nem a Karrier-oldal hibái.
async function axe(page) {
  // F27: korlátos várakozás – a page.evaluate-nek nincs saját időkorlátja; egy blokkolt oldal nem akaszthatja meg a futást
  await withTimeout(page.addScriptTag({ path: (process.env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js')) }), 30000, 'axe betöltése')
  const r = await withTimeout(page.evaluate(async tags => {
    const all = (await window.axe.run(document, { runOnly: tags })).violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
    const own = [], header = []
    for (const v of all) for (const nd of v.nodes) {
      const el = document.querySelector(nd.target[0]); const inHeader = !!el && !!el.closest('header')
      ;(inHeader ? header : own).push(`${v.id}: ${nd.html.slice(0, 90)}`)
    }
    return { own, header }
  }, AXE_TAGS), 60000, 'axe-vizsgálat')
  for (const h of r.header) findings.add(`közös fejléc (nem módosítva): ${h}`)
  return r.own
}
const overflow = page => withTimeout(page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 15000, 'túlcsordulás-mérés')
const origFlag = (await db.query(`select enabled from vk_settings where key = 'pilot_enabled'`)).rows[0]?.enabled ?? false
const setFlag = v => db.query(`insert into vk_settings (key, enabled) values ('pilot_enabled', $1) on conflict (key) do update set enabled = excluded.enabled`, [v])
const statusText = (scope, re, timeout = 20000) => scope.getByRole('status').filter({ hasText: re }).first().waitFor({ timeout })
const SECRET = `TITKOS-${tag}`

const { chromium } = require('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : {})
let livePage = null
const shot = async (label) => { try { const f = `e2e-results/f13-f20-admin/fail-${label.replace(/[^\w-]+/g, '_').slice(0, 80)}.png`; await withTimeout(livePage?.screenshot({ path: f, fullPage: false }), 10000, 'képernyőkép'); console.log(`  képernyőkép: ${f}`) } catch {} }
// F27: kemény határidőnél a futás nem tűnik el nyomtalanul – képernyőkép, WATCHDOG-állapot, a pilot-kapu visszaállítása
onWatchdog(async () => { await shot('watchdog'); log.flush('WATCHDOG'); await setFlag(origFlag).catch(() => {}) })
async function ctxFor(user, viewport) {
  const ctx = await browser.newContext({ viewport, locale: 'hu-HU' })
  ctx.setDefaultTimeout(30000); ctx.setDefaultNavigationTimeout(45000)   // F27: egyetlen művelet sem vár korlátlanul
  if (user) await ctx.addCookies([cookieFor(user.session)])
  ctx.on('page', pg => { livePage = pg; pg.on('pageerror', e => console.log(`[böngésző pageerror] ${String(e.message).slice(0, 300)}`)) })
  return ctx
}

try {
  const adm = await mkUser('admin'); await db.query(`update profiles set role = 'admin' where id = $1`, [adm.id])
  const plain = await mkUser('user')

  for (const [vpName, viewport] of [['desktop', { width: 1280, height: 900 }], ['mobil', { width: 375, height: 800 }]]) {
    const V = s => `[${vpName}] ${s}`
    const part = await mkUser(`part-${vpName}`), exp = await mkUser(`exp-${vpName}`), emp = await mkUser(`emp-${vpName}`)
    for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given']) await part.c.rpc('vk_record_legal_event', { p_event_type: e })
    await emp.c.rpc('vk_record_legal_event', { p_event_type: 'employer_terms_accepted' })
    const ORG = `E2E-SZINTETIKUS ${tag} ${vpName}`
    const reg = await emp.c.from('vk_employers').insert({ owner_user_id: emp.id, organization_name: ORG, contact_email: `${tag}-${vpName}-c@e2e.invalid` }).select('id').single()

    // ── jogosultság ──
    const anonCtx = await ctxFor(null, viewport); const ap = await anonCtx.newPage()
    await ap.goto(`${app}/admin/vedett-karrier`); ok(!new URL(ap.url()).pathname.startsWith('/admin'), V('anon → az adminfelületről átirányítva'), ap.url())
    await ap.goto(`${app}/admin/vedett-karrier/pilotok`); ok(!new URL(ap.url()).pathname.startsWith('/admin'), V('anon → pilot-admin átirányítva'))
    const er = await ap.request.get(`${app}/admin/vedett-karrier/pilotok/00000000-0000-4000-8000-000000000000/export`, { maxRedirects: 0 })
    ok(er.status() !== 200, V('anon → export nem érhető el'), String(er.status()))
    await anonCtx.close()
    const plainCtx = await ctxFor(plain, viewport); const pp = await plainCtx.newPage()
    for (const path of ['/admin/vedett-karrier', '/admin/vedett-karrier/szakertok', '/admin/vedett-karrier/naplo']) {
      await pp.goto(`${app}${path}`); ok(!new URL(pp.url()).pathname.startsWith('/admin'), V(`nem admin → ${path} átirányítva`), pp.url())
    }
    const per = await pp.request.get(`${app}/admin/vedett-karrier/pilotok/00000000-0000-4000-8000-000000000000/export`, { maxRedirects: 0 })
    ok(per.status() === 403 || per.status() === 307, V('nem admin → export 403/átirányítás'), String(per.status()))
    await plainCtx.close()

    // ── admin: kezdőlap és aloldalak ──
    const actx = await ctxFor(adm, viewport); const a = await actx.newPage()
    for (const path of ['', '/munkaltatok', '/munkakorok', '/lehetosegek', '/szakertok', '/referenciaadatok', '/pilotok', '/naplo']) {
      const label = V(`admin ${path || '/'}: betölt, axe 0 súlyos, nincs vízszintes túlcsordulás`); caseStart(label)
      try {
        const r = await a.goto(`${app}/admin/vedett-karrier${path}`, { waitUntil: 'networkidle' })
        const v = await axe(a), of = await overflow(a)
        const good = r?.status() === 200 && v.length === 0 && of <= 1
        ok(good, label, `status ${r?.status()} axe ${v.join(' | ')} overflow ${of}`); if (!good) await shot(label)
      } catch (e) { ok(false, label, e.message); await shot(label) }   // egy oldal hibája/időkorlátja nem állítja meg a többit
    }
    await a.goto(`${app}/admin/vedett-karrier`)
    const home = await a.getByRole('main').first().innerText()
    ok(/Teendők és hibák/.test(home) && /Technikai állapot/.test(home) && !home.includes(part.email) && !home.includes(emp.email), V('kezdőlap: összesítés, technikai állapot, személyes adat nélkül'))

    // ── munkáltató jóváhagyása megerősítéssel ──
    await a.goto(`${app}/admin/vedett-karrier/munkaltatok`)
    const card = a.locator('li').filter({ hasText: ORG }).first()
    await card.getByRole('button', { name: 'Jóváhagyás' }).click()
    const before = (await db.query(`select status from vk_employers where id = $1`, [reg.data.id])).rows[0].status
    await card.getByRole('button', { name: /Jóváhagyás megerősítése/ }).click()
    await card.getByText('Jóváhagyott').waitFor({ timeout: 20000 }).catch(() => {})
    const after = (await db.query(`select status from vk_employers where id = $1`, [reg.data.id])).rows[0].status
    ok(before === 'pending' && after === 'approved', V('munkáltató: első kattintás csak megerősítést kér, a megerősítés jóváhagy'), `${before}→${after}`)

    // ── pilot létrehozása ──
    await a.goto(`${app}/admin/vedett-karrier/pilotok`)
    ok(await a.locator('#vk-pilot-new-maxParticipants').inputValue() === '10' && await a.locator('#vk-pilot-new-maxEmployers').inputValue() === '3', V('pilot-űrlap: konfigurált alapértékek (10 / 3)'))
    const code = `${tag}-${vpName}`.slice(0, 40)
    await a.locator('#vk-pilot-new-code').fill(code)
    await a.locator('#vk-pilot-new-title').fill(`Szintetikus E2E pilot ${vpName}`)
    // az alapértelmezett kezdés holnap (a résztvevők a kezdő időpont előtt nem csatlakozhatnak) – a teszt a mai napot választja
    await a.locator('#vk-pilot-new-startsOn').fill(new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' }))
    await a.getByRole('button', { name: 'Pilot létrehozása' }).click()
    await a.getByRole('button', { name: 'Mentés – megerősítés' }).click()
    await a.waitForURL(/\/pilotok\/[0-9a-f-]{36}$/, { timeout: 30000 })
    const pid = a.url().split('/').pop()
    ok(/Piszkozat/.test(await a.getByTestId('vk-pilot-status').innerText()), V('pilot létrejött piszkozatként, a részletes oldalra irányít'))
    const axP = await axe(a); ok(axP.length === 0 && (await overflow(a)) <= 1, V('pilot részletes oldal: axe 0 súlyos, nincs túlcsordulás'), axP.join(' | '))

    // indítás zárt kapuval → hibaüzenet, majd nyitott kapuval
    await setFlag(false)
    await a.getByTestId('vk-pilot-to-active').getByRole('button', { name: 'Indítás' }).click()
    await a.getByTestId('vk-pilot-to-active').getByRole('button', { name: /megerősítés/ }).click()
    await a.getByRole('alert').filter({ hasText: /kapu zárva/ }).first().waitFor({ timeout: 20000 }).then(() => ok(true, V('indítás zárt kapuval: érthető hibaüzenet')), e => ok(false, V('indítás zárt kapuval: érthető hibaüzenet'), e.message))
    await setFlag(true)
    await a.reload()
    await a.getByTestId('vk-pilot-to-active').getByRole('button', { name: 'Indítás' }).click()
    await a.getByTestId('vk-pilot-to-active').getByRole('button', { name: /megerősítés/ }).click()
    await a.getByTestId('vk-pilot-status').filter({ hasText: 'Aktív' }).waitFor({ timeout: 20000 }).catch(() => {})
    ok((await db.query(`select status from vk_pilot_programs where id = $1`, [pid])).rows[0].status === 'active', V('indítás nyitott kapuval (csak helyben)'))

    // meghívók
    const invite = async () => {
      await a.locator('#vk-invite-role').selectOption('participant')
      await a.getByRole('button', { name: 'Meghívó létrehozása' }).click()
      const t = a.getByTestId('vk-invite-token'); await t.waitFor({ timeout: 20000 }); return (await t.innerText()).trim()
    }
    const token = await invite()
    ok(/^[0-9a-f]{64}$/.test(token), V('meghívó: a kód egyszer megjelenik'))
    await a.reload()
    ok(!(await a.content()).includes(token), V('meghívó: újratöltés után a kód már nem látható'))
    await invite(); await a.reload()
    const openInv = a.getByTestId('vk-inv-open').first()
    await openInv.getByRole('button', { name: 'Visszavonás' }).click()
    await openInv.getByRole('button', { name: /megerősítés/ }).click()
    await statusText(a, /visszavonva/)
    await a.reload()
    ok(await a.getByTestId('vk-inv-revoked').count() === 1, V('meghívó visszavonása megerősítéssel'))

    // ── résztvevő ──
    const pctx = await ctxFor(part, viewport); const p = await pctx.newPage()
    await p.goto(`${app}/vedett-karrier/pilot?meghivo=${token}`, { waitUntil: 'networkidle' })
    ok(await p.locator('#vk-redeem-token').inputValue() === token, V('résztvevő: a hivatkozás előtölti a meghívókódot'))
    const axR = await axe(p); ok(axR.length === 0 && (await overflow(p)) <= 1, V('résztvevői oldal (beváltás): axe 0 súlyos, nincs túlcsordulás'), axR.join(' | '))
    await p.getByRole('button', { name: 'Csatlakozom' }).click()
    // siker után a beváltó űrlap helyét a pilot kártyája veszi át (frissítés)
    await p.getByRole('heading', { name: `Szintetikus E2E pilot ${vpName}` }).waitFor({ timeout: 20000 })
      .catch(async () => console.log('      redeem:', (await p.locator('[role=alert],[role=status]').allInnerTexts()).join(' | ')))
    await p.reload({ waitUntil: 'networkidle' })
    ok(await p.getByRole('heading', { name: `Szintetikus E2E pilot ${vpName}` }).isVisible(), V('résztvevő: beváltás után a pilot megjelenik'),
      `${(await p.locator('[role=alert],[role=status]').allInnerTexts()).join(' | ')} @ ${p.url()}`)
    const sel = p.locator('select[id$="-page"]')
    await sel.selectOption('kompatibilitas')
    await p.locator('select[id$="-rating"]').selectOption('4')
    await p.locator('textarea[id$="-comment"]').fill(SECRET)
    await p.getByRole('button', { name: 'Visszajelzés küldése' }).click()
    await statusText(p, /Köszönjük a visszajelzést/)
    await p.getByLabel('Hibajelzés').check()
    await p.locator('select[id$="-cat"]').selectOption('lassu')
    await p.locator('select[id$="-sev"]').selectOption('high')
    await p.getByRole('button', { name: 'Hibajelzés küldése' }).click()
    await statusText(p, /hibajelzést rögzítettük/)
    const fbn = (await db.query(`select count(*) filter (where kind='feedback')::int f, count(*) filter (where kind='bug')::int b from vk_pilot_feedback where program_id = $1`, [pid])).rows[0]
    ok(fbn.f === 1 && fbn.b === 1, V('résztvevő: visszajelzés és hibajelzés mentve'), JSON.stringify(fbn))
    const axF = await axe(p); ok(axF.length === 0 && (await overflow(p)) <= 1, V('résztvevői oldal (visszajelzés): axe 0 súlyos, nincs túlcsordulás'), axF.join(' | '))

    // admin: álnév, összesítés rejtve, export
    await a.reload({ waitUntil: 'networkidle' })
    const partsTxt = await a.getByTestId('vk-pilot-participants').innerText()
    ok(/R-[0-9a-f]{10}/.test(partsTxt) && !partsTxt.includes(part.email), V('admin: résztvevő álnéven, e-mail nélkül'))
    ok(/kevés adat \(rejtve\)/.test(await a.getByTestId('vk-pilot-feedback').innerText()) && !(await a.content()).includes(SECRET), V('admin: kis elemszámú visszajelzés rejtve, szabad szöveg nem látszik'))
    const ex = await a.request.get(`${app}/admin/vedett-karrier/pilotok/${pid}/export`)
    const exTxt = await ex.text()
    ok(ex.status() === 200 && /attachment/.test(ex.headers()['content-disposition'] ?? '') && !exTxt.includes(SECRET) && !exTxt.includes(part.id) && JSON.parse(exTxt).participants_active === 1,
      V('export: JSON-letöltés, szabad szöveg és azonosító nélkül'), `${ex.status()} ${exTxt.slice(0, 120)}`)

    // kilépés
    await p.getByRole('button', { name: 'Kilépés a pilotból' }).click()
    await p.getByRole('button', { name: 'Kilépés – megerősítés' }).click()
    await statusText(p, /Kiléptél/).catch(() => {})
    const left = (await db.query(`select left_at from vk_pilot_participants where program_id = $1 and user_id = $2`, [pid, part.id])).rows[0]
    ok(!!left?.left_at, V('résztvevő: kilépés megerősítéssel'))
    await pctx.close()

    // lezárás
    await a.reload()
    await a.getByTestId('vk-pilot-to-stopped').getByRole('button', { name: 'Lezárás' }).click()
    await a.getByTestId('vk-pilot-to-stopped').locator('textarea').fill('Szintetikus E2E lezárás')
    await a.getByTestId('vk-pilot-to-stopped').getByRole('button', { name: /megerősítés/ }).click()
    await a.getByTestId('vk-pilot-status').filter({ hasText: 'Lezárva' }).waitFor({ timeout: 20000 }).catch(() => {})
    const fin = (await db.query(`select status, status_note from vk_pilot_programs where id = $1`, [pid])).rows[0]
    ok(fin.status === 'stopped' && fin.status_note === 'Szintetikus E2E lezárás' && await a.getByTestId('vk-pilot-to-active').count() === 0, V('lezárás megjegyzéssel; utána nincs indítógomb'), JSON.stringify(fin))
    const auditTxt = await a.getByTestId('vk-pilot-audit').innerText()
    ok(/Pilot létrehozva/.test(auditTxt) && /Pilot állapotváltás/.test(auditTxt) && /Pilot-összesítés exportálva/.test(auditTxt) && /Résztvevő kilépett/.test(auditTxt), V('a pilot auditnaplója a felületen'))

    // ── szakértő ──
    await a.goto(`${app}/admin/vedett-karrier/szakertok`)
    await a.locator('#vk-expert-email').fill(exp.email)
    await a.getByLabel('Munkakörnyezet').check()
    await a.getByRole('button', { name: 'Szerepkör megadása' }).click()
    await a.getByRole('button', { name: 'Megadás – megerősítés' }).click()
    await statusText(a, /szakértői szerepkör érvényes/)
    ok((await exp.c.rpc('vk_is_validation_expert')).data === true, V('szakértői szerepkör megadása a felületen'))
    await a.reload()
    const xcard = a.getByTestId('vk-admin-experts').locator('li').filter({ hasText: exp.email })
    await xcard.getByRole('button', { name: 'Szerepkör visszavonása' }).click()
    await xcard.getByRole('button', { name: /megerősítés/ }).click()
    await statusText(xcard, /Visszavonva/).catch(() => {})
    ok((await exp.c.rpc('vk_is_validation_expert')).data === false, V('szakértői szerepkör visszavonása megerősítéssel'))

    // ── munkakör moderálása ──
    const jr = await emp.c.from('vk_job_roles').insert({ vk_employer_id: reg.data.id, title_hu: `E2E munkakör ${tag} ${vpName}`, status: 'active', published_at: new Date().toISOString() }).select('id').single()
    await a.goto(`${app}/admin/vedett-karrier/munkakorok`)
    const jcard = a.getByTestId(`vk-jr-${jr.data.id}`)
    ok(/Aktív, de a kitöltöttség/.test(await jcard.innerText()), V('minőségellenőrzés: aktív, hiányos munkakör kritikus jelzést kap'))
    await jcard.getByRole('button', { name: 'Moderálás (zárolás)' }).click()
    await jcard.getByRole('button', { name: /megerősítés/ }).click()
    await jcard.getByRole('alert').filter({ hasText: /10 karakteres/ }).waitFor({ timeout: 10000 }).then(() => ok(true, V('moderálás indoklás nélkül nem küldhető')), e => ok(false, V('moderálás indoklás nélkül nem küldhető'), e.message))
    await jcard.locator('textarea').fill('Szintetikus E2E moderálási indoklás.')
    await jcard.getByRole('button', { name: /megerősítés/ }).click()
    await statusText(jcard, /Zárolva/).catch(() => {})
    const js = (await db.query(`select status from vk_job_roles where id = $1`, [jr.data.id])).rows[0].status
    const reAct = await emp.c.from('vk_job_roles').update({ status: 'active' }).eq('id', jr.data.id).select('id')
    ok(js === 'draft' && !!reAct.error, V('moderálás: a munkakör piszkozatba kerül, a munkáltató nem teheti közzé'), `${js} ${reAct.error?.message}`)
    await a.goto(`${app}/admin/vedett-karrier/naplo`)
    const nap = await a.getByTestId('vk-admin-audit').innerText()
    ok(/Moderálási zárolás/.test(nap) && /Szakértői szerepkör megadva/.test(nap) && /Munkáltatói státusz/.test(nap), V('egységes auditnapló: moderálás, szakértő, munkáltató'))
    await actx.close()
    await db.query(`delete from vk_admin_moderation_holds where target_id = $1`, [jr.data.id]).catch(() => {})
  }
} catch (e) {
  ok(false, `váratlan hiba${log.results.length ? ` (az utolsó eset után: ${log.results.at(-1).name})` : ''}`, e.stack ?? e.message); await shot('varatlan-hiba')
} finally {
  await setFlag(origFlag).catch(() => {})
  await db.query(`delete from vk_pilot_programs where code like $1`, [`${tag}%`]).catch(() => {})
  await db.query(`delete from vk_validation_experts where user_id = any($1::uuid[])`, [users.map(u => u.id)]).catch(() => {})
  for (const u of users) await admin.auth.admin.deleteUser(u.id).catch(() => {})
  await withTimeout(browser.close(), 20000, 'böngésző bezárása').catch(e => console.log(e.message)); await withTimeout(db.end(), 10000, 'adatbázis-kapcsolat zárása').catch(() => {})
}
log.meta.findings = [...findings]; log.flush(fail ? 'FAIL' : 'PASS')
for (const f of findings) console.log(`MEGÁLLAPÍTÁS  ${f}`)
console.log(`\nF13/F20 ADMIN BÖNGÉSZŐS E2E: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n}); pilot_enabled visszaállítva: ${origFlag}`)
process.exit(fail ? 1 : 0)
