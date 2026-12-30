#!/usr/bin/env node
/**
 * Védett Karrier – Karrieriránytű eredménykártya böngészős E2E (asztali + mobil), helyi Docker-Supabase-en.
 *
 * Minimális szintetikus adatot ír (csak VK_TEST_TARGET=local): az RLS-teszt fiók preferenciái és
 * érdeklődése, valamint 3 munkakörcsalád „E2E-SZINTETIKUS” környezeti profilja:
 *   A: validált illeszkedés · B: nehézséget jelenthet · C: előzetes (nem validált) adat + hiány.
 * Ellenőrzi a három csoport és az „előzetes” jelölés megjelenését, a munkakörcsalád-adatlap általános
 * referencia-blokkját (boolean és frequency értékkel), és hogy mobilon nincs vízszintes túlcsordulás.
 * Előfeltétel: run-local-docker.sh lépései (adatbázis, fiókok) és futó `next dev` (E2E_BASE_URL).
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { loginVia } from './_login.mjs'
import { assertKarrierTestTarget, need } from '../vk-test-env/_guard.mjs'
import { watchCsp } from './_csp.mjs'
import { evidence } from './_evidence.mjs'


const env = process.env
if (env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const dbUrl = need(env, 'VK_TEST_DB_URL'); assertKarrierTestTarget({ env, urls: [dbUrl] })
const BASE = (env.E2E_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '')
const creds = JSON.parse(readFileSync('.vk-test-env/credentials.local.json', 'utf8'))
const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()

// ── Szintetikus adat (idempotens) ──
const uid = creds.E2E_RLS_ID
const fams = (await db.query(`select distinct on (left(task_pattern_summary, 20)) id, slug, name_hu
  from job_families where is_active order by left(task_pattern_summary, 20), display_order limit 3`)).rows
if (fams.length < 3) throw new Error('kevés munkakörcsalád')
const prov = vs => ({ kind: 'source_transformed', source_id: 'synthetic', validation_status: vs })
const profiles = [
  [{ sub_dimension_code: 'env_noise', status: 'value', typical_ordinal: 1, provenance: prov('internally_reviewed') },
   { sub_dimension_code: 'env_temperature', status: 'value', typical_category: 'comfortable', provenance: prov('internally_reviewed') },
   { sub_dimension_code: 'time_shift_work', status: 'value', typical_boolean: false, provenance: prov('internally_reviewed') },
   { sub_dimension_code: 'comm_phone', status: 'value', typical_frequency: 'none', provenance: prov('internally_reviewed') }],
  [{ sub_dimension_code: 'env_noise', status: 'value', typical_ordinal: 5, provenance: prov('internally_reviewed') },
   { sub_dimension_code: 'time_shift_work', status: 'value', typical_boolean: true, provenance: prov('internally_reviewed') }],
  [{ sub_dimension_code: 'env_noise', status: 'value', typical_ordinal: 2, provenance: prov('unvalidated') },
   { sub_dimension_code: 'env_light', status: 'unknown', provenance: { kind: 'unknown', validation_status: 'unvalidated' } }],
]
for (let i = 0; i < 3; i++) {
  await db.query(`insert into job_family_env_profile (job_family_id, profile_entries, notes_hu, dataset_id, dataset_version)
    values ($1,$2,'E2E-SZINTETIKUS','vk-e2e-szintetikus','0.0.0') on conflict (job_family_id) do update
    set profile_entries = excluded.profile_entries, dataset_id = excluded.dataset_id, updated_at = now()`, [fams[i].id, JSON.stringify(profiles[i])])
  await db.query(`insert into career_interests (user_id, job_family_id, interest_level) values ($1,$2,'strong')
    on conflict do nothing`, [uid, fams[i].id])
}
let cp = (await db.query(`select id from career_profiles where user_id=$1 and is_active`, [uid])).rows[0]
cp ??= (await db.query(`insert into career_profiles (user_id, is_active) values ($1, true) returning id`, [uid])).rows[0]
const dims = [
  ['env_noise', { preferred_max_value: 2, acceptable_max_value: 3 }],
  ['env_temperature', { preferred_categories_json: JSON.stringify(['comfortable']), acceptable_categories_json: JSON.stringify(['comfortable']) }],
  ['time_shift_work', { preferred_boolean: false, acceptable_boolean_json: JSON.stringify([false]) }],
  ['comm_phone', { preferred_min_frequency: 'none', preferred_max_frequency: 'rare', acceptable_min_frequency: 'none', acceptable_max_frequency: 'rare' }],
]
for (const [code, cols] of dims) {
  const keys = Object.keys(cols)
  await db.query(`delete from career_profile_dimensions where career_profile_id=$1 and sub_dimension_code=$2`, [cp.id, code])
  await db.query(`insert into career_profile_dimensions (career_profile_id, sub_dimension_code, ${keys.join(',')})
    values ($1,$2,${keys.map((_, i) => `$${i + 3}`).join(',')})`, [cp.id, code, ...Object.values(cols)])
}
const descCount = (await db.query(`select count(*)::int n from skills where coalesce(description_hu,'') <> ''`)).rows[0].n
await db.end()

// ── Böngésző ──
const { chromium, devices } = await import('playwright')
// E2E_BROWSER_CHANNEL=msedge: rendszer-Edge (Windows); üres: Playwright Chromium
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : env.E2E_BROWSER_CHANNEL ? { channel: env.E2E_BROWSER_CHANNEL } : {})
let fail = 0, results_count = 0
const skips = []
const SCALE = Math.min(5, Math.max(1, Number(env.E2E_TIMEOUT_SCALE) || 1)), T = ms => Math.round(ms * SCALE)   // csak időkorlát (Windows next dev)
const ok = (c, n, why = '') => { results_count++; console.log(`${c ? 'PASS' : 'FAIL'}: ${n}${c ? '' : ' – ' + why}`); if (!c) fail++ }
for (const vp of ['desktop', 'mobile']) {
  const ctx = await browser.newContext(vp === 'mobile' ? { ...devices['Pixel 7'], locale: 'hu-HU' } : { viewport: { width: 1366, height: 900 }, locale: 'hu-HU' })
  await ctx.addInitScript(() => { try { localStorage.setItem('pwa-banner-dismissed', String(Date.now())) } catch {} })
  const csp = []; await watchCsp(ctx, csp)
  ctx.setDefaultTimeout(T(30000)); ctx.setDefaultNavigationTimeout(T(30000))
  const p = await ctx.newPage()
  p.on('pageerror', e => console.log(`  böngészőhiba (${vp}): ${String(e?.message ?? e).slice(0, 300)}`))
  p.on('response', r => { if (r.status() >= 500 && r.url().startsWith(BASE)) console.log(`  HTTP ${r.status()} ${new URL(r.url()).pathname}`) })
  await loginVia(p, { base: BASE, next: '/vedett-karrier/karrieriranytu', email: creds.E2E_RLS_EMAIL, password: creds.E2E_RLS_PASSWORD, T })
  // F5: hozzájárulás nélkül a személyre szabott oldal a hozzájárulási oldalra irányít (fail-closed)
  await p.goto(`${BASE}/vedett-karrier/karrieriranytu`)
  await p.waitForURL(/\/vedett-karrier\/hozzajarulas/, { timeout: T(30000) }).catch(() => {})
  if (vp === 'desktop') ok(p.url().includes('/vedett-karrier/hozzajarulas'), `${vp}: hozzájárulás nélkül nincs személyre szabott oldal`, p.url())
  if (p.url().includes('/hozzajarulas')) {
    const cb = p.locator('input[name="terms_18"]')
    if (await cb.isVisible().catch(() => false)) {
      ok(!(await cb.isChecked()), `${vp}: a nyilatkozat nincs előre bejelölve`)
      await cb.check(); await p.getByRole('button', { name: /^Tovább$/ }).click()
      await p.locator('input[name="personalization"]').waitFor({ timeout: T(20000) })
    } else ok(true, `${vp}: a nyilatkozat nincs előre bejelölve (már elfogadva)`)
    const pc = p.locator('input[name="personalization"]')
    ok(!(await pc.isChecked()), `${vp}: a személyre szabási hozzájárulás nincs előre bejelölve`)
    await pc.check(); await p.getByRole('button', { name: /Hozzájárulok/ }).click()
    await p.waitForURL(/\/karrieriranytu/, { timeout: T(30000) })
  }
  const btn = p.getByRole('button', { name: /Csak szükséges sütik/ }); if (await btn.isVisible().catch(() => false)) await btn.click()
  // F17 (integráció): a kártya <article>; a szövegezés: „Ami illeszkedhet…” / „Amire érdemes rákérdezni…” / bizonytalan blokk
  const card = name => p.locator('article').filter({ has: p.getByRole('heading', { name, exact: true }) }).first()
  await card(fams[0].name_hu).waitFor({ timeout: T(30000) })
  // a bizonytalansági blokk a „Részletek” összecsukott szakaszban van: a felhasználóhoz hasonlóan kinyitjuk
  for (const f of fams.slice(0, 3)) await card(f.name_hu).locator('summary').first().click()
  const a = await card(fams[0].name_hu).innerText(), b = await card(fams[1].name_hu).innerText(), c = await card(fams[2].name_hu).innerText()
  ok(/Ami illeszkedhet a válaszaidhoz:.*Zajszint/s.test(a) && !/Amire érdemes rákérdezni/.test(a), `${vp}: illeszkedő értékek`, a.slice(0, 200))
  ok(/Amire érdemes rákérdezni:.*Zajszint/s.test(b), `${vp}: nehézséget jelentő értékek`, b.slice(0, 200))
  ok(/munkakörülményről nincs elég információ/.test(c) && /munkakörnyezeti adatok egy része előzetes/.test(c), `${vp}: ismeretlen és előzetes jelölés`, c.slice(0, 200))
  ok(!/munkakörnyezeti adatok egy része előzetes/.test(a), `${vp}: validált adat nem kap előzetes jelölést`)
  ok([a, b, c].every(t => /nem konkrét munkahely|konkrét munkahelyen/i.test(t) || /munkáltató adatai számítanak/.test(t)), `${vp}: általános referencia elkülönítve a munkáltatói adattól`)
  ok(![a, b, c].map(t => t.replace(/nem jelenti, hogy nem lennél alkalmas/g, '')).some(t => /alkalmas|pontszám|%/.test(t)), `${vp}: nincs alkalmassági minősítés vagy pontszám`)
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  ok(overflow <= 1, `${vp}: nincs vízszintes túlcsordulás (eredmények)`, `${overflow}px`)
  mkdirSync('e2e-results/discovery', { recursive: true })
  await p.screenshot({ path: `e2e-results/discovery/${vp}-karrieriranytu.png`, fullPage: true })
  await p.goto(`${BASE}/vedett-karrier/munkakorcsaladok/${fams[0].slug}`)
  const sec = p.getByTestId('family-env-profile')
  const s = await sec.innerText().catch(() => '')
  ok(/Jellemzően nem/.test(s) && /Nincs telefonhasználat/.test(s) && /nem egy konkrét munkahelyé/.test(s), `${vp}: adatlap boolean + frequency + referencia-jelölés`, s.slice(0, 200))
  await p.goto(`${BASE}/vedett-karrier/munkakorcsaladok/${fams[2].slug}`)
  const s3 = await p.getByTestId('family-env-profile').innerText().catch(() => '')
  ok(/még nincs adat/.test(s3) && /Előzetes/.test(s3), `${vp}: adatlap hiány és előzetes jelölés`, s3.slice(0, 200))
  const ov2 = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  ok(ov2 <= 1, `${vp}: nincs vízszintes túlcsordulás (adatlap)`, `${ov2}px`)
  await p.screenshot({ path: `e2e-results/discovery/${vp}-adatlap.png`, fullPage: true })
  if (descCount > 0) {
    await p.goto(`${BASE}/vedett-karrier/kepessegek`)
    await p.getByTestId('skill-description').first().waitFor({ timeout: T(20000) }).catch(() => {})
    const n = await p.getByTestId('skill-description').count()
    ok(n > 0, `${vp}: magyar képességleírások megjelennek (${n} látható, ${descCount} importálva)`)
  } else { skips.push(`${vp}: magyar képességleírások – nincs importált v0.5 képességleírás`); console.log(`SKIP: ${vp}: nincs importált képességleírás (nem jelölt sikeresnek)`) }
  // F5: visszavonás → az adatok törlődnek, a személyre szabott oldal ismét zárt
  if (vp === 'mobile') {
    await p.goto(`${BASE}/vedett-karrier/hozzajarulas`)
    await p.locator('input[type="checkbox"][name="confirm"]').check()   // W2/F29: kötelező, szerveroldalon is ellenőrzött megerősítés
    await p.getByRole('button', { name: /visszavonása/ }).click()
    await p.waitForURL(/visszavonva=1/, { timeout: T(30000) }).catch(() => {})
    await p.goto(`${BASE}/vedett-karrier/karrieriranytu`)
    ok(p.url().includes('/hozzajarulas'), `${vp}: visszavonás után a személyre szabott oldal zárt`, p.url())
  }
  ok(csp.length === 0, `${vp}: nincs CSP-sértés`, csp.slice(0, 3).join(' ¦ '))
  await ctx.close()
}
await browser.close()
// belső SKIP-ek külön: referenciaadat nélkül a funkció nem tekinthető ellenőrzöttnek
mkdirSync('e2e-results/discovery', { recursive: true })
writeFileSync('e2e-results/discovery/results.json', JSON.stringify({ generated_at: new Date().toISOString(), evidence: evidence(), pass: results_count - fail, fail, skip: skips.length, skips }, null, 2))
console.log(`\nKarrieriránytű E2E: ${results_count - fail} PASS, ${fail} FAIL, ${skips.length} SKIP${skips.length ? ' (referenciaadat hiányzik – nem teljes körű)' : ''}`)
process.exit(fail ? 1 : 0)
