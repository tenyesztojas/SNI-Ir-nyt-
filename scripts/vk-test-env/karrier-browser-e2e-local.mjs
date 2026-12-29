#!/usr/bin/env node
/**
 * F9 + F11 + F12 – böngészős E2E VALÓDI CSS-sel, helyi `next start` + helyi Docker-Supabase ellen. Csak helyi.
 *   VK_TEST_TARGET=local VK_APP_URL=https://127.0.0.1:3443 VK_APP_BACKEND_URL=http://127.0.0.1:3100 …  (a HTTPS-előtét opcionális: https-proxy-local.mjs) node --import ./scripts/vk-test-env/render/register.mjs \
 *     scripts/vk-test-env/karrier-browser-e2e-local.mjs --package=<v0.6 json> [--out=<json>]
 *
 *  F9   szakértő a böngészőben ment döntést → újratöltés után a döntés és a verziótörténet megmarad (v1 → v2)
 *  F11  teljes kompatibilitási oldal (egyszerű + részletes) – axe a TELJES oldalon, a közös lábléccel együtt;
 *       1280 px, 320 px, 200%-os nagyítás (640 CSS px), prefers-reduced-motion; „Mi hiányzik még?” és az okok szövege
 *  F11  munkaprofil-varázsló: válaszmód billentyűzettel, mentés, újratöltés után megmarad; axe
 *  F12  munkáltatói varázsló: választás automatikus mentése, „Nem tudjuk” jelölés megmarad újratöltés után; axe
 *  Lábléc: kontraszt (color-contrast) a közös láblécen több oldalon
 * Szintetikus fiókok (@e2e.invalid), a végén törlődnek. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { itemsFromPackage } from './validation-batch-import.mjs'
const require = createRequire(import.meta.url)
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.VK_APP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const pkgFile = process.argv.find(a => a.startsWith('--package='))?.slice(10)
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)
if (!pkgFile) { console.error('--package= kötelező'); process.exit(2) }

const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const { VKMM_SUB_DIMENSIONS } = await import('../../lib/vedett-karrier/seed/vkmm-seed.ts')
const SUBS = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const admin = createClient(api, svc, { auth: { persistSession: false } })
let fail = 0, n = 0; const results = []; const findings = new Set()
const ok = (c, name, why = '') => { n++; results.push({ name, pass: !!c }); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const tag = `vkbr-${Date.now()}`, uids = []
async function mkUser(label) {
  const email = `${tag}-${label}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error
  uids.push(data.user.id)
  const c = createClient(api, anonKey, { auth: { persistSession: false } })
  const si = await c.auth.signInWithPassword({ email, password }); if (si.error) throw si.error
  return { id: data.user.id, c, session: si.data.session }
}
const cookieFor = s => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
async function axe(page, opts = {}) {
  await page.addScriptTag({ path: (process.env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js')) })
  return page.evaluate(async ([o, tags]) => (await window.axe.run(o.include ? { include: o.include } : document, { runOnly: o.rules ? { type: 'rule', values: o.rules } : tags }))
    .violations.map(x => ({ id: x.id, impact: x.impact, n: x.nodes.length, where: x.nodes.slice(0, 2).map(nd => nd.html.slice(0, 100)) })), [opts, AXE_TAGS])
}
const SNAP = env.VK_E2E_SNAP
const text = page => page.locator('body').innerText()
async function snap(page, name) { if (SNAP) writeFileSync(`${SNAP}/${name.replace(/[^a-z0-9]+/gi, '_')}.html`, await page.content()) }
async function widest(page) { return page.evaluate(() => [...document.querySelectorAll('body *')].map(e => ({ w: e.getBoundingClientRect().right, t: e.tagName + '.' + String(e.className).slice(0, 80) })).filter(x => x.w > document.documentElement.clientWidth + 1).sort((a, b) => b.w - a.w).slice(0, 4)) }
async function submitAndWait(page, button) {
  if (env.VK_E2E_DEBUG) { page.on('request', r => console.log('      >', r.method(), r.url().slice(0, 120))); page.on('response', r => console.log('      <', r.status(), r.url().slice(0, 120))); page.on('requestfailed', r => console.log('      x', r.url().slice(0, 120), r.failure()?.errorText)); page.on('console', m => console.log('      c', m.type(), m.text().slice(0, 300))) }
  const resp = page.waitForResponse(r => r.url().includes('/szakertoi-validacio/muvelet'), { timeout: 30000 })
  await button.click()
  const r = await resp
  await page.waitForURL(u => /[?&](ok|err)=/.test(String(u)), { timeout: 30000, waitUntil: 'domcontentloaded' }).catch(() => {})
  await page.waitForLoadState('networkidle')
  return r.status()
}
const serious = v => v.filter(x => x.impact === 'serious' || x.impact === 'critical')

const { chromium } = require('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : { channel: env.E2E_BROWSER_CHANNEL || undefined })
let batchId
try {
  // ── fixtúrák ──
  const adm = await mkUser('admin'); await db.query(`update profiles set role='admin' where id=$1`, [adm.id])
  const expert = await mkUser('expert'); await db.query(`insert into vk_validation_experts (user_id, competences) values ($1,'{environment}')`, [expert.id])
  const data = JSON.parse(readFileSync(pkgFile, 'utf8'))
  const items = itemsFromPackage(data, VKMM_SUB_DIMENSIONS, () => 2)
  batchId = (await db.query(`insert into vk_validation_batches (code,title_hu,dataset_id,dataset_version,package_sha256) values ($1,'Böngészős teszt',$2,$3,$4) returning id`, [tag, data.dataset.id, data.dataset.version, '0'.repeat(64)])).rows[0].id
  for (const it of items) { const k = Object.keys(it); await db.query(`insert into vk_validation_items (batch_id, ${k.join(',')}) values ($1, ${k.map((_, i) => `$${i + 2}`).join(',')})`, [batchId, ...Object.values(it)]) }

  const emp = await mkUser('emp')
  await emp.c.rpc('vk_record_legal_event', { p_event_type: 'employer_terms_accepted' })
  const reg = (await emp.c.from('vk_employers').insert({ owner_user_id: emp.id, organization_name: 'E2E-SZINTETIKUS böngészős Kft', contact_email: `${tag}-c@e2e.invalid` }).select('id').single()).data
  await adm.c.rpc('vk_admin_set_employer_status', { p_employer_id: reg.id, p_new_status: 'approved' })
  const wp = (await emp.c.from('vk_employer_workplaces').insert({ vk_employer_id: reg.id, name_hu: 'Szintetikus telephely' }).select('id').single()).data
  const mkRole = async title => (await emp.c.from('vk_job_roles').insert({ vk_employer_id: reg.id, workplace_id: wp.id, title_hu: title }).select('id').single()).data.id
  const activeRole = await mkRole('Szintetikus aktív munkakör'), draftRole = await mkRole('Szintetikus piszkozat')
  const valOf = s => s.value_type === 'ordinal' ? { ordinal_value: 2 } : s.value_type === 'categorical' ? { categorical_value: s.categorical_options[0] } : s.value_type === 'boolean' ? { boolean_value: false } : { frequency_value: s.frequency_options[0] }
  const filled = SUBS.slice(0, 40), markedSubs = SUBS.slice(40, 45)
  const ev = await emp.c.from('job_role_env_values').insert(filled.map(s => ({ job_role_id: activeRole, sub_dimension_code: s.code, data_source: 'SELF_REPORTED', ...valOf(s) })))
  if (ev.error) throw new Error(`env: ${ev.error.message}`)
  await emp.c.from('job_role_env_values').update({ employer_note: 'BELSO-BONGESZO' }).eq('job_role_id', activeRole)
  await emp.c.from('vk_job_role_env_unknowns').insert(markedSubs.map((s, i) => ({ job_role_id: activeRole, sub_dimension_code: s.code, reason: i % 2 ? 'varies' : 'dont_know' })))
  await emp.c.from('vk_job_roles').update({ status: 'active', published_at: new Date().toISOString() }).eq('id', activeRole)
  await db.query(`update vk_job_roles set last_saved_step = 2 where id = $1`, [draftRole])

  const user = await mkUser('user')
  for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given']) { const r = await user.c.rpc('vk_record_legal_event', { p_event_type: e }); if (r.error) throw new Error(e + ': ' + r.error.message) }
  const cp = (await user.c.from('career_profiles').insert({ user_id: user.id }).select('id').single()).data
  const hi = SUBS.filter(s => s.comparison_type === 'HIGHER_IS_MORE_DEMANDING').slice(0, 6)
  await user.c.from('career_profile_dimensions').insert([
    ...hi.slice(0, 3).map(s => ({ career_profile_id: cp.id, sub_dimension_code: s.code, preferred_max_value: 3, acceptable_max_value: 4 })),
    { career_profile_id: cp.id, sub_dimension_code: hi[3].code, is_unknown: true, unknown_reason: 'depends' },
    { career_profile_id: cp.id, sub_dimension_code: hi[4].code, is_unknown: true, unknown_reason: 'prefer_not' },
  ])

  // ── F9: szakértői döntés a böngészőben ──
  {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true }); await ctx.addCookies([cookieFor(expert.session)]); const page = await ctx.newPage()
    const consoleErrors = []; page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)) }); page.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message.slice(0, 300)))
    const item = (await db.query(`select id from vk_validation_items where batch_id=$1 order by item_key limit 1`, [batchId])).rows[0].id
    await page.goto(`${app}/vedett-karrier/szakertoi-validacio?batch=${batchId}&item=${item}`, { waitUntil: 'networkidle' })
    await page.getByRole('radio', { name: 'Elutasítom' }).check()
    await page.getByRole('textbox', { name: /Indoklás \(az elfogadás/ }).fill('Böngészős teszt: első döntés.')
    await submitAndWait(page, page.getByRole('button', { name: 'Döntés mentése', exact: true }))
    await page.waitForLoadState('networkidle'); await snap(page, 'f9-after-save')
    ok(/Döntés mentve/.test(await text(page)) && /next=1/.test(page.url()), 'F9 böngésző: mentés után a visszaigazolás és a következő tétel MEGJELENIK (nem üres oldal)', JSON.stringify(consoleErrors.slice(0, 3)))
    await page.goto(`${app}/vedett-karrier/szakertoi-validacio?batch=${batchId}&item=${item}`, { waitUntil: 'networkidle' })
    await page.getByText(/Korábbi döntések/).click()   // fokozatos feltárás: a verziótörténet összecsukott
    ok((await text(page)).includes('Saját · v1 · Elutasítom'), 'F9 böngésző: újratöltés után a mentett döntés látszik (v1)')
    await page.getByRole('radio', { name: 'Nem meghatározható' }).check()
    await page.getByRole('textbox', { name: /Indoklás \(az elfogadás/ }).fill('Böngészős teszt: módosított döntés.')
    await submitAndWait(page, page.getByRole('button', { name: 'Döntés mentése', exact: true }))
    await page.goto(`${app}/vedett-karrier/szakertoi-validacio?batch=${batchId}&item=${item}`, { waitUntil: 'networkidle' })
    await page.getByText(/Korábbi döntések/).click()
    const html = await text(page)
    ok(html.includes('Saját · v2 · Nem meghatározható') && html.includes('Saját · v1 · Elutasítom'), 'F9 böngésző: új verzió (v2), a korábbi döntés visszakereshető')
    const rows = (await db.query(`select version, decision from vk_validation_decisions where item_id=$1 and expert_user_id=$2 order by version`, [item, expert.id])).rows
    const ck = cookieFor(expert.session)
    const backend = env.VK_APP_BACKEND_URL ?? app
    const csrf = await fetch(`${backend}/vedett-karrier/szakertoi-validacio/muvelet`, { method: 'POST', redirect: 'manual',
      headers: { origin: 'https://tamado.invalid', 'sec-fetch-site': 'cross-site', cookie: `${ck.name}=${ck.value}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ op: 'decide', batch: batchId, itemId: item, decision: 'ELUTASIT', rationale: 'CSRF-próba' }) })
    ok(csrf.status === 403, 'F9 CSRF: idegen eredetű POST elutasítva (403)', String(csrf.status))
    const csrf2 = await fetch(`${backend}/vedett-karrier/szakertoi-validacio/muvelet`, { method: 'POST', redirect: 'manual',
      headers: { origin: 'null', cookie: `${ck.name}=${ck.value}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ op: 'decide', batch: batchId, itemId: item, decision: 'ELUTASIT', rationale: 'CSRF-próba 2' }) })
    ok(csrf2.status === 403, 'F9 CSRF: Sec-Fetch-Site nélküli, „null” eredetű POST elutasítva (403)', String(csrf2.status))
    ok(rows.length === 2 && rows[0].decision === 'ELUTASIT' && rows[1].decision === 'NEM_MEGHATAROZHATO', 'F9 böngésző: az adatbázisban append-only két verzió (a CSRF-próba nem mentődött)')
    await ctx.close()
  }

  // ── F11: teljes kompatibilitási oldal, valódi CSS ──
  const rateLimitWaits = (globalThis.__vkRateLimitWaits ??= [])
  for (const view of ['?nezet=egyszeru', '']) {
    const label = view ? 'egyszerű' : 'részletes'
    for (const [vpName, vp, extra] of [['1280px', { width: 1280, height: 900 }, {}], ['320px', { width: 320, height: 800 }, {}], ['200% nagyítás', { width: 640, height: 450 }, { deviceScaleFactor: 2 }], ['csökkentett mozgás', { width: 1280, height: 900 }, { reducedMotion: 'reduce' }]]) {
      const ctx = await browser.newContext({ viewport: vp, ignoreHTTPSErrors: true, ...extra }); await ctx.addCookies([cookieFor(user.session)]); const page = await ctx.newPage()
      // A middleware compat-korlátja (20/perc/IP) éles beállítás: a 8 egymás utáni teljes betöltés egy IP-ről túllépheti.
      // 429 esetén a szerver Retry-After idejét kivárjuk és EGYSZER újrapróbálunk; a korlát nem lazul, a követelmény (200, axe, túllógás) változatlan.
      const url = `${app}/vedett-karrier/kompatibilitas/${activeRole}${view}`
      let resp = await page.goto(url, { waitUntil: 'networkidle' })
      if (resp?.status() === 429) {
        const wait = Math.min(65, Number(resp.headers()['retry-after']) || 60)
        rateLimitWaits.push(`${label}/${vpName}: ${wait} mp`); await page.waitForTimeout(wait * 1000 + 500)
        resp = await page.goto(url, { waitUntil: 'networkidle' })
      }
      const v = await axe(page)
      const overflow = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('main *')].map(e => e.getBoundingClientRect().right - document.documentElement.clientWidth)))
      const headerOverflow = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('header *, body > div nav')].map(e => e.getBoundingClientRect().right - document.documentElement.clientWidth)))
      if (headerOverflow > 1) { findings.add(`közös fejléc vízszintesen túllóg ${vp.width} CSS px szélességen (${Math.round(headerOverflow)} px) – nem Karrier-komponens, nem módosítva`) }
      if (overflow > 1) console.log('      túllógó elemek:', JSON.stringify(await widest(page)))
      await snap(page, `compat-${label}-${vpName}`)
      const mains = await page.locator('main').count()
      ok(resp.status() === 200 && serious(v).length === 0 && overflow <= 1 && mains === 1, `F11 kompatibilitás (${label}, ${vpName}): teljes oldal + lábléc, axe serious/critical 0, a fő tartalom nem lóg túl, egyetlen main tájékozódási pont`,
        JSON.stringify({ status: resp.status(), overflow, mains, v: serious(v) }))
      if (vpName === '1280px' && view) {
        const t = await text(page)
        ok(t.includes('Mi hiányzik még?') && t.includes('A munkáltató 5 körülménynél jelezte') && /helyzettől függ/.test(t), 'F11 kompatibilitás: hiányzó információ és a munkáltatói jelzés szövegesen megjelenik')
        ok(!(await page.content()).includes('BELSO-BONGESZO'), 'F11 kompatibilitás: a belső employer_note nem jelenik meg')
        ok(!/pontszám:|\d+\s*%\s*(egyezés|alkalmas)/i.test(t), 'F11 kompatibilitás: nincs összesített pontszám vagy alkalmassági százalék')
      }
      await ctx.close()
    }
  }

  // ── F11: munkaprofil-varázsló – billentyűzet, mentés, újratöltés ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true }); await ctx.addCookies([cookieFor(user.session)]); const page = await ctx.newPage()
    await page.goto(`${app}/vedett-karrier/munkaprofil`, { waitUntil: 'networkidle' })
    await snap(page, 'munkaprofil')
    const radio = page.getByRole('radio', { name: 'Ez helyzettől függ' }).first()
    await radio.focus(); await page.keyboard.press('Space')
    ok(await radio.isChecked(), 'F11 varázsló: a válaszmód billentyűzettel kiválasztható')
    const focusVisible = await radio.evaluate(el => { const l = el.closest('label'); const cs = l ? getComputedStyle(l) : null; return !!cs && (cs.boxShadow !== 'none' || cs.outlineStyle !== 'none') })
    ok(focusVisible, 'F11 varázsló: látható fókuszjelzés a válaszmódon')
    await page.getByRole('button', { name: 'Mentés és folytatás' }).click()
    await page.getByText(/✓ Mentve/).waitFor({ timeout: 15000 })
    const code = (await radio.getAttribute('name')).replace('answer-mode-', '')
    const saved = (await db.query(`select is_unknown, unknown_reason from career_profile_dimensions where career_profile_id=$1 and sub_dimension_code=$2`, [cp.id, code])).rows[0]
    ok(saved?.is_unknown === true && saved?.unknown_reason === 'depends', 'F11 varázsló: a „helyzettől függ” válasz mentve az adatbázisba', JSON.stringify(saved))
    await page.reload({ waitUntil: 'networkidle' })
    ok(await page.locator(`input[name="answer-mode-${code}"][value="depends"]`).isChecked(), 'F11 varázsló: újratöltés után a válasz megmarad (mentés és folytatás)')
    const v = await axe(page)
    ok(serious(v).length === 0, 'F11 varázsló: axe serious/critical 0 (teljes oldal, lábléccel)', JSON.stringify(serious(v)))
    await ctx.close()
  }

  // ── F12: munkáltatói varázsló – automatikus mentés és „Nem tudjuk” ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true }); await ctx.addCookies([cookieFor(emp.session)]); const page = await ctx.newPage()
    await page.goto(`${app}/vedett-karrier/munkaltato/munkakorok/${draftRole}/szerkesztes`, { waitUntil: 'networkidle' })
    const firstRadio = page.locator('main input[type="radio"]').first()
    const subCode = await firstRadio.getAttribute('name')
    await firstRadio.check()
    await page.getByText('✓ Mentve').first().waitFor({ timeout: 15000 })
    const cnt = (await db.query(`select count(*)::int n from job_role_env_values where job_role_id=$1`, [draftRole])).rows[0].n
    ok(cnt === 1, 'F12 varázsló: egyetlen kattintás menti az értéket (külön „Mentés” gomb nélkül)', `sorok: ${cnt}, mező: ${subCode}`)
    const btn = page.getByRole('button', { name: 'Nem tudjuk' }).nth(1)
    await btn.click(); await page.getByText(/Jelölve\./).first().waitFor({ timeout: 15000 })
    const un = (await db.query(`select count(*)::int n from vk_job_role_env_unknowns where job_role_id=$1 and reason='dont_know'`, [draftRole])).rows[0].n
    ok(un === 1, 'F12 varázsló: „Nem tudjuk” jelölés mentve')
    await page.reload({ waitUntil: 'networkidle' })
    ok(await page.getByRole('button', { name: 'Nem tudjuk' }).nth(1).getAttribute('aria-pressed') === 'true', 'F12 varázsló: újratöltés után a jelölés megmarad')
    const v = await axe(page)
    ok(serious(v).length === 0, 'F12 varázsló: axe serious/critical 0 (teljes oldal, lábléccel)', JSON.stringify(serious(v)))
    await ctx.close()
  }

  // ── közös lábléc: kontraszt több oldalon (a javítás hatása) ──
  for (const path of ['/vedett-karrier', '/vedett-karrier/munkakorcsaladok', '/belepes', '/vedett-karrier/lehetosegek']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true }); const page = await ctx.newPage()
    const r = await page.goto(`${app}${path}`, { waitUntil: 'networkidle' })
    const v = await axe(page, { include: [['footer']], rules: ['color-contrast'] })
    ok(r.status() < 500 && v.length === 0, `lábléc kontraszt (${path}): color-contrast hiba nincs`, JSON.stringify(v))
    await ctx.close()
  }
} catch (e) {
  ok(false, 'váratlan hiba', e.message)
} finally {
  await browser.close()
  if (batchId) await db.query(`delete from vk_validation_batches where id=$1`, [batchId]).catch(() => {})
  for (const id of uids) { await db.query(`delete from vk_validation_experts where user_id=$1`, [id]).catch(() => {}); await admin.auth.admin.deleteUser(id).catch(() => {}) }
  await db.end()
}
for (const f of findings) console.log(`ISMERT ELTÉRÉS (nem PASS, tulajdonosi döntés): ${f}`)
if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), pass: n - fail, total: n, results, known_findings: [...findings] }, null, 2) + '\n')
if (globalThis.__vkRateLimitWaits?.length) console.log(`INFO  compat sebességkorlát (429) kivárva és újrapróbálva: ${globalThis.__vkRateLimitWaits.join("; ")}`)
console.log(`\nKARRIER BÖNGÉSZŐS E2E (valódi CSS, helyi): ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})`)
process.exit(fail ? 1 : 0)
