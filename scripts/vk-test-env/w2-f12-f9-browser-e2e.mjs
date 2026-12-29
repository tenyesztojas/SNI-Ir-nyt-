#!/usr/bin/env node
/**
 * W2 – böngészős E2E (Playwright, valódi CSS), helyi `next start` + helyi Docker-Supabase. Csak helyi.
 *   VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3212 VK_CHROMIUM_PATH=… node scripts/vk-test-env/w2-f12-f9-browser-e2e.mjs [--out=<json>]
 * Desktop (1280) ÉS mobil (375), nézetenként külön szintetikus fiókokkal:
 *   F12: jóváhagyott munkáltató → „Szervezeti adatok szerkesztése” → kapcsolattartó azonnal → névmódosítás ellenőrzésre →
 *        admin: elutasítás (indoklás nélkül nem megy) → új javaslat → admin jóváhagyás → az új név érvényes, napló látható;
 *        felfüggesztett munkáltató: nincs űrlap. Minden fő nézeten axe (serious/critical = 0), nincs vízszintes túllógás.
 *   F9:  tömeges „további vizsgálat” heterogén kijelölésre: előnézet (nem blokkol, indoklás ≥ 10 karakter) → mentés →
 *        a DB-oldali „további vizsgálat” szűrő pontosan ezeket mutatja; a heterogén ELUTASIT továbbra is blokkolva.
 * Saját szintetikus fiókok (@e2e.invalid), a végén csak a saját adatát törli. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
const require = createRequire(import.meta.url)
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.VK_APP_URL ?? 'http://127.0.0.1:3212').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)

const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const admin = createClient(api, svc, { auth: { persistSession: false } })
let fail = 0, n = 0; const results = []
const ok = (c, name, why = '') => { n++; results.push({ name, pass: !!c }); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + String(why).slice(0, 600)}`); if (!c) fail++ }
const tag = `vkw2e2e-${Date.now()}`, uids = [], batchIds = []
async function mkUser(label) {
  const email = `${tag}-${label}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error
  uids.push(data.user.id)
  const si = await createClient(api, anonKey, { auth: { persistSession: false } }).auth.signInWithPassword({ email, password }); if (si.error) throw si.error
  return { id: data.user.id, session: si.data.session, client: createClient(api, anonKey, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${si.data.session.access_token}` } } }) }
}
const cookieFor = s => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })
async function axe(page) {
  await page.addScriptTag({ path: (process.env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js')) })
  return page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }))
    .violations.map(x => ({ id: x.id, impact: x.impact, n: x.nodes.length, where: x.nodes.slice(0, 2).map(nd => nd.html.slice(0, 120)) })))
}
const serious = v => v.filter(x => x.impact === 'serious' || x.impact === 'critical')
const overflowOf = page => page.evaluate(() => {
  const inScroller = e => { for (let p = e.parentElement; p && p.tagName !== 'MAIN'; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowX)) return true; return false }
  const w = document.documentElement.clientWidth
  const bad = [...document.querySelectorAll('main *')].filter(e => !inScroller(e)).map(e => ({ d: e.getBoundingClientRect().right - w, t: e.tagName + '.' + String(e.className).slice(0, 60) })).filter(x => x.d > 1).sort((a, b) => b.d - a.d)
  return bad.length ? { max: bad[0].d, top: bad.slice(0, 3) } : { max: 0 }
})
const body = page => page.locator('main').first().innerText()
async function a11y(page, label) {
  const v = await axe(page), of = await overflowOf(page)
  ok(serious(v).length === 0 && of.max <= 1, `${label}: axe serious/critical 0, nincs vízszintes túllógás`, JSON.stringify({ overflow: of, v: serious(v) }))
}
const empRow = id => db.query('select organization_name, contact_email, website_url, status from vk_employers where id=$1', [id]).then(r => r.rows[0])
const until = async (fn, ms = 15000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v || Date.now() - t0 > ms) return v; await new Promise(r => setTimeout(r, 250)) } }

const { chromium } = require('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : { channel: env.E2E_BROWSER_CHANNEL || undefined })
try {
  for (const [vpName, vp] of [['desktop 1280', { width: 1280, height: 900 }], ['mobil 375', { width: 375, height: 812 }]]) {
    const L = s => `[${vpName}] ${s}`, vk = vpName.startsWith('desktop') ? 'd' : 'm'
    const [emp, sus, adm, expert] = [await mkUser(`${vk}-emp`), await mkUser(`${vk}-sus`), await mkUser(`${vk}-admin`), await mkUser(`${vk}-expert`)]
    await db.query(`update profiles set role='admin' where id=$1`, [adm.id])
    const orgName = `E2E-SZINTETIKUS ${tag} ${vk} Kft.`
    for (const [u, nm] of [[emp, orgName], [sus, `E2E-SZINTETIKUS ${tag} ${vk} felfüggesztett`]])
      await db.query(`insert into vk_employers (owner_user_id, organization_name, contact_email, website_url) values ($1,$2,$3,'https://regi.e2e.invalid')`, [u.id, nm, `${tag}-${vk}-kapcs@e2e.invalid`])
    const empId = (await db.query('select id from vk_employers where owner_user_id=$1', [emp.id])).rows[0].id
    const susId = (await db.query('select id from vk_employers where owner_user_id=$1', [sus.id])).rows[0].id
    for (const id of [empId, susId]) { const r = await adm.client.rpc('vk_admin_set_employer_status', { p_employer_id: id, p_new_status: 'approved' }); if (r.error) throw new Error(r.error.message) }
    { const r = await adm.client.rpc('vk_admin_set_employer_status', { p_employer_id: susId, p_new_status: 'suspended', p_reason: 'E2E szintetikus felfüggesztés' }); if (r.error) throw new Error(r.error.message) }

    const errs = []
    const ctxE = await browser.newContext({ viewport: vp }); await ctxE.addCookies([cookieFor(emp.session)]); const pe = await ctxE.newPage()
    const ctxA = await browser.newContext({ viewport: vp }); await ctxA.addCookies([cookieFor(adm.session)]); const pa = await ctxA.newPage()
    for (const p of [pe, pa]) p.on('pageerror', e => errs.push(e.message.slice(0, 120) + ' @ ' + p.url()))

    // ── F12: munkáltatói felület → szerkesztés ──
    await pe.goto(`${app}/vedett-karrier/munkaltato`, { waitUntil: 'networkidle' })
    const link = pe.getByRole('link', { name: 'Szervezeti adatok szerkesztése' })
    ok(await link.count() === 1 && (await pe.getByTestId('vk-org-profile').innerText()).includes(orgName), L('jóváhagyott munkáltató: a szervezeti profil látható, szerkesztési link elérhető'))
    await Promise.all([pe.waitForURL(/\/munkaltato\/profil/, { waitUntil: 'networkidle' }), link.click()])
    ok(await pe.getByTestId('vk-org-profile-form').count() === 1 && await pe.getByTestId('vk-org-profile-history').count() === 1, L('profil oldal: űrlap és napló'))
    await a11y(pe, L('szervezeti adatok szerkesztése'))
    for (const f of ['status', 'owner_user_id', 'status_reason'])
      ok(await pe.locator(`[name=${f}]`).count() === 0, L(`nincs szerkeszthető ${f} mező`))
    const save = pe.getByRole('button', { name: 'Szervezeti adatok mentése' })
    ok(await save.isDisabled(), L('változtatás nélkül a mentés gomb nem aktív'))
    const newMail = `${tag}-${vk}-uj@e2e.invalid`
    await pe.locator('#vk-profile-contact-email').fill(newMail)
    ok(/azonnal/i.test(await pe.getByTestId('vk-org-profile-plan').innerText()), L('előnézet: a kapcsolattartó azonnal módosul'), await pe.getByTestId('vk-org-profile-plan').innerText())
    await save.click()
    await pe.getByText('A kapcsolattartó e-mail-cím módosult.').waitFor({ timeout: 15000 }).catch(() => {})
    ok((await empRow(empId)).contact_email === newMail, L('kapcsolattartó mentve (DB)'))
    // névmódosítás → ellenőrzés
    await pe.reload({ waitUntil: 'networkidle' })
    const name1 = `${orgName} – Új Név`
    await pe.locator('#vk-profile-org-name').fill(name1)
    ok(/ellenőr/i.test(await pe.getByTestId('vk-org-profile-plan').innerText()), L('előnézet: a névmódosítás adminisztrátori ellenőrzést igényel'))
    await save.click()
    await pe.getByTestId('vk-org-profile-pending').waitFor({ timeout: 15000 }).catch(() => {})
    let row = await empRow(empId)
    ok(row.organization_name === orgName && row.status === 'approved' && (await pe.getByTestId('vk-org-profile-pending').innerText()).includes(name1), L('névmódosítás: ellenőrzésre vár, a régi név érvényes, a státusz jóváhagyott'))
    await a11y(pe, L('függő ellenőrzési kérelem'))
    await pe.goto(`${app}/vedett-karrier/munkaltato`, { waitUntil: 'networkidle' })
    ok(await pe.getByTestId('vk-org-profile-pending-note').count() === 1, L('munkáltatói kezdőlap: jelzés a függő módosításról'))

    // ── admin: elutasítás ──
    await pa.goto(`${app}/admin/vedett-karrier/munkaltatok`, { waitUntil: 'networkidle' })
    const art = pa.getByTestId('vk-profile-request').filter({ hasText: name1 })
    ok(await art.count() === 1, L('admin: a kérelem listázva (jelenlegi és javasolt adatok)'))
    await a11y(pa, L('admin munkáltatók + profilkérelmek'))
    await art.getByRole('button', { name: 'Módosítás elutasítása' }).click()
    await art.getByRole('textbox').fill('rövid')
    await art.getByRole('button', { name: 'Elutasítás véglegesítése' }).click()
    ok(/legalább 10 karakteres/.test(await art.getByRole('alert').innerText().catch(() => '')), L('admin: indoklás nélküli elutasítás nem megy'))
    await art.getByRole('textbox').fill('A név nem egyezik a cégjegyzékkel (E2E).')
    await art.getByRole('button', { name: 'Elutasítás véglegesítése' }).click()
    const rej = await until(async () => (await db.query(`select status from vk_employer_profile_requests where employer_id=$1 order by created_at desc limit 1`, [empId])).rows[0]?.status === 'rejected')
    await pa.waitForLoadState('networkidle')
    ok(rej && (await empRow(empId)).organization_name === orgName && await until(async () => (await art.count()) === 0), L('admin: elutasítva, a név változatlan, a kérelem eltűnt a listából'))

    // ── új javaslat → jóváhagyás ──
    const name2 = `${orgName} Zrt.`
    await pe.goto(`${app}/vedett-karrier/munkaltato/profil`, { waitUntil: 'networkidle' })
    ok((await pe.getByTestId('vk-org-profile-history').innerText()).includes('elutas'), L('munkáltató: a napló mutatja az elutasítást és indoklását'), await pe.getByTestId('vk-org-profile-history').innerText())
    await pe.locator('#vk-profile-org-name').fill(name2)
    await pe.locator('#vk-profile-website').fill('https://uj.e2e.invalid')
    await save.click()
    await pe.getByTestId('vk-org-profile-pending').waitFor({ timeout: 15000 }).catch(() => {})
    await pa.goto(`${app}/admin/vedett-karrier/munkaltatok`, { waitUntil: 'networkidle' })
    const art2 = pa.getByTestId('vk-profile-request').filter({ hasText: name2 })
    await art2.getByRole('button', { name: 'Módosítás jóváhagyása' }).click()
    await art2.getByRole('button', { name: 'Jóváhagyás véglegesítése' }).click()
    row = await until(async () => { const r = await empRow(empId); return r.organization_name === name2 ? r : null })
    ok(row && row.website_url === 'https://uj.e2e.invalid' && row.status === 'approved', L('admin jóváhagyás: az új név és weboldal érvényes, a státusz jóváhagyott'), JSON.stringify(row))
    await pe.goto(`${app}/vedett-karrier/munkaltato/profil`, { waitUntil: 'networkidle' })
    const cur = await pe.getByTestId('vk-org-profile-current').innerText()
    ok(cur.includes(name2) && await pe.getByTestId('vk-org-profile-pending').count() === 0, L('munkáltató: az új adatok érvényesek, nincs függő kérelem'))
    const ev = Number((await db.query('select count(*) from vk_employer_profile_events where employer_id=$1', [empId])).rows[0].count)
    ok(ev >= 5, L(`minden módosítás és döntés naplózva (${ev} esemény)`))

    // ── felfüggesztett ──
    {
      const ctxS = await browser.newContext({ viewport: vp }); await ctxS.addCookies([cookieFor(sus.session)]); const ps = await ctxS.newPage()
      ps.on('pageerror', e => errs.push(e.message.slice(0, 120) + ' @ ' + ps.url()))
      await ps.goto(`${app}/vedett-karrier/munkaltato/profil`, { waitUntil: 'networkidle' })
      ok(await ps.getByTestId('vk-org-profile-blocked').count() === 1 && await ps.getByTestId('vk-org-profile-form').count() === 0, L('felfüggesztett munkáltató: nincs szerkesztő űrlap, magyarázó üzenet'))
      await a11y(ps, L('felfüggesztett munkáltató profilja'))
      await ctxS.close()
    }

    // ── F9: tömeges „további vizsgálat” ──
    await db.query(`insert into vk_validation_experts (user_id, competences, granted_by) values ($1,'{environment}',$2)`, [expert.id, adm.id])
    const batchId = (await db.query(`insert into vk_validation_batches (code,title_hu,dataset_id,dataset_version,package_sha256) values ($1,'W2 tömeges E2E (szintetikus)','vk-szint','0.6.0',$2) returning id`, [`${tag}-${vk}`, 'e'.repeat(64)])).rows[0].id
    batchIds.push(batchId)
    const items = []
    for (const [k, fam, sub] of [[0, 'szint-irodai', 'env_noise'], [1, 'szint-raktar', 'env_light'], [2, 'szint-kert', 'env_crowding'], [3, 'szint-kert', 'env_noise'], [4, 'szint-irodai', 'env_light']])
      items.push((await db.query(`insert into vk_validation_items (batch_id,item_key,item_type,job_family_slug,sub_dimension_code,proposed_value,data_status,provenance_kind,source_id,source_element,transformation,uncertainty,row_checksum)
        values ($1,$2,'environment',$3,$4,'3','value','source_transformed','onet',$5,'szint_band_v1','low',$6) returning id`, [batchId, (0xe2e00 + k).toString(16).padStart(12, '0'), fam, sub, `elem-${k}`, (0xbeef00 + k).toString(16).padStart(16, '0')])).rows[0].id)
    const ctxX = await browser.newContext({ viewport: vp }); await ctxX.addCookies([cookieFor(expert.session)]); const px = await ctxX.newPage()
    px.on('pageerror', e => errs.push(e.message.slice(0, 120) + ' @ ' + px.url()))
    const base = `${app}/vedett-karrier/szakertoi-validacio?batch=${batchId}`
    const het = items.slice(0, 3)
    await px.goto(`${base}&status=pending&bulk=1&bdecision=ELUTASIT&${het.map(i => `itemIds=${i}`).join('&')}`, { waitUntil: 'networkidle' })
    ok(/nem homogének/.test(await px.getByTestId('vk-val-bulk-preview').innerText()) && await px.getByRole('button', { name: 'Tömeges döntés mentése' }).count() === 0, L('heterogén ELUTASIT: továbbra is blokkolva'))
    await px.goto(`${base}&status=pending&bulk=1&bdecision=TOVABBI_INFO&${het.map(i => `itemIds=${i}`).join('&')}`, { waitUntil: 'networkidle' })
    const pv = px.getByTestId('vk-val-bulk-preview')
    const pvt = await pv.innerText()
    ok(pvt.includes('További vizsgálat') || pvt.includes('további vizsgálat'), L('tömeges „további vizsgálat” előnézete elérhető'), pvt.slice(0, 300))
    ok((await pv.getByTestId('vk-val-bulk-count').innerText()) === '3' && (await pv.locator('tr[data-bulk-item]').count()) === 3 && /nem feltétel/.test(pvt) && await pv.getByRole('button', { name: 'Tömeges döntés mentése' }).count() === 1,
      L('heterogén kijelölés: az előnézet 3 tételt listáz, nem blokkol'), pvt.slice(0, 400))
    ok(await pv.getByRole('textbox', { name: /Indoklás/ }).getAttribute('minlength') === '10', L('az indoklás legalább 10 karakter (kliensoldalon is)'))
    ok(Number((await db.query('select count(*) from vk_validation_decisions where expert_user_id=$1', [expert.id])).rows[0].count) === 0, L('előnézet: megerősítés előtt semmi nem mentődött'))
    await a11y(px, L('tömeges további vizsgálat előnézete'))
    // rövid indoklás: a szerver is elutasítja (a kliensoldali minLength megkerülésével)
    await pv.getByRole('textbox', { name: /Indoklás/ }).evaluate(e => e.removeAttribute('minlength'))
    await pv.getByRole('textbox', { name: /Indoklás/ }).fill('rövid')
    await pv.getByRole('checkbox', { name: /Megerősítem/ }).check()
    await Promise.all([px.waitForURL(/[?&](ok|err)=/, { waitUntil: 'networkidle' }), pv.getByRole('button', { name: 'Tömeges döntés mentése' }).click()])
    ok(/10 karakter/.test(await body(px)) && Number((await db.query('select count(*) from vk_validation_decisions where expert_user_id=$1', [expert.id])).rows[0].count) === 0, L('rövid indoklás: szerveroldalon elutasítva, nem mentődött'), (await body(px)).slice(0, 300))
    await px.goto(`${base}&status=pending&bulk=1&bdecision=TOVABBI_INFO&${het.map(i => `itemIds=${i}`).join('&')}`, { waitUntil: 'networkidle' })
    await pv.getByRole('textbox', { name: /Indoklás/ }).fill('E2E: a forrás horgonyait helyszíni adattal kell ellenőrizni.')
    await pv.getByRole('checkbox', { name: /Megerősítem/ }).check()
    await Promise.all([px.waitForURL(/[?&](ok|err)=/, { waitUntil: 'networkidle' }), pv.getByRole('button', { name: 'Tömeges döntés mentése' }).click()])
    const dn = Number((await db.query(`select count(*) from vk_validation_decisions where expert_user_id=$1 and via_bulk and decision='TOVABBI_INFO' and rationale like 'E2E:%'`, [expert.id])).rows[0].count)
    ok((await body(px)).includes('3 tétel további vizsgálatra jelölve') && dn === 3, L('mentés: 3 tétel további vizsgálatra jelölve (via_bulk, indoklással)'), `${dn}`)
    await px.goto(`${base}&status=review`, { waitUntil: 'networkidle' })
    const t = await body(px)
    ok(t.includes('Tételek (3)'), L('DB-oldali szűrés: „további vizsgálat” állapot = 3 tétel'), t.slice(0, 400))
    await px.goto(`${base}&status=pending`, { waitUntil: 'networkidle' })
    ok((await body(px)).includes('Tételek (2)'), L('DB-oldali szűrés: feldolgozatlan = 2 tétel'))
    await a11y(px, L('szűrt lista'))

    ok(errs.length === 0, L('nincs böngészőoldali JavaScript-hiba'), JSON.stringify(errs.slice(0, 3)))
    await ctxE.close(); await ctxA.close(); await ctxX.close()
  }
} catch (e) { ok(false, 'váratlan hiba', e.stack ?? e.message) }
finally {
  await browser.close()
  try {
    await db.query('begin')
    for (const t of ['vk_validation_decisions:trg_vk_validation_decisions_append_only', 'vk_validation_events:trg_vk_validation_events_append_only']) { const [tb, tr] = t.split(':'); await db.query(`alter table ${tb} disable trigger ${tr}`) }
    for (const b of batchIds) {
      await db.query('delete from vk_validation_events where batch_id=$1', [b])
      await db.query('delete from vk_validation_decisions where item_id in (select id from vk_validation_items where batch_id=$1)', [b])
      await db.query('delete from vk_validation_items where batch_id=$1', [b]); await db.query('delete from vk_validation_batches where id=$1', [b])
    }
    for (const t of ['vk_validation_decisions:trg_vk_validation_decisions_append_only', 'vk_validation_events:trg_vk_validation_events_append_only']) { const [tb, tr] = t.split(':'); await db.query(`alter table ${tb} enable trigger ${tr}`) }
    await db.query('delete from vk_validation_experts where user_id = any($1::uuid[])', [uids])
    await db.query('commit')
  } catch (e) { await db.query('rollback').catch(() => {}); console.error('takarítás:', e.message) }
  for (const id of uids) await admin.auth.admin.deleteUser(id).catch(() => {})     // a munkáltatók, kérelmek és napló kaszkáddal törlődnek
  await db.end()
}
if (out) writeFileSync(out, JSON.stringify({ suite: 'W2 F12 profil + F9 tömeges E2E', app, at: new Date().toISOString(), pass: n - fail, total: n, results }, null, 2))
console.log(`\nW2 F12 PROFILSZERKESZTÉS + F9 TÖMEGES TOVÁBBI VIZSGÁLAT E2E (desktop + mobil, axe): ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})`)
process.exit(fail ? 1 : 0)
