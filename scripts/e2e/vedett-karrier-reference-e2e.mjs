#!/usr/bin/env node
/**
 * Védett Karrier – a TÉNYLEGES (eredeti) referenciacsomag funkcionális E2E-ellenőrzése. Csak helyi Docker-Supabase.
 *   node scripts/e2e/vedett-karrier-reference-e2e.mjs
 * Bemenet: VK_REFERENCE_DIR (alap: .vk-test-env/reference, gitignore-olt) – vk-reference-data-v1.json, vk-skills-description-hu.json.
 * A csomagot NEM módosítja és NEM helyettesíti szintetikus adattal; hiányában BLOCKED (kilépés 3), soha nem PASS.
 *
 * Előfeltétel: a reference-data-check.mjs (import, darabszámok, idempotencia, ismeretlen ≠ 0, státuszok) már lefutott.
 * Ez a szkript:
 *  1. visszaállítja a valódi referenciaadatot (a szintetikus Karrieriránytű-E2E 3 családprofilt felülír), idempotens újraimporttal;
 *  2. könyvtárszinten (a valódi összevető motorral, mind a 25 családra): ismeretlen soha nem illeszkedő/nehézség, előzetes jelölés, lefedettség;
 *  3. böngészőben: munkakörcsalád-lista (mind a 25 család), adatlapok (érték/ismeretlen/„Előzetes” darabszám pontosan),
 *     Karrieriránytű-kártyák magyarázata a motor kimenetével egyezik, magyar képességleírások a csomagból, nincs CSP-sértés.
 * Csak a szintetikus tesztfelhasználó (E2E_RLS) preferenciái/érdeklődései íródnak; a referenciaadat érintetlen.
 * Kimenet: e2e-results/reference/results.json (futásazonosítóval). Kilépés: 0 PASS · 1 FAIL · 3 BLOCKED.
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { loginVia } from './_login.mjs'
import { assertKarrierTestTarget, need } from '../vk-test-env/_guard.mjs'
import { watchCsp } from './_csp.mjs'
import { evidence } from './_evidence.mjs'
import { preferenceColumns } from './_vkmm-preference-fixture.mjs'
import { runImport } from '../vk-test-env/import-reference-data.mjs'

const env = process.env
if (env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const OUT = env.VK_REFERENCE_FILE ? 'e2e-results/reference-v06' : 'e2e-results/reference'
mkdirSync(OUT, { recursive: true })
const checks = []
const write = (extra = {}) => {
  const fail = checks.filter(c => c.status === 'FAIL').length, skip = checks.filter(c => c.status === 'SKIP').length
  writeFileSync(join(OUT, 'results.json'), JSON.stringify({ generated_at: new Date().toISOString(), evidence: evidence(), pass: checks.length - fail - skip, fail, skip, skips: checks.filter(c => c.status === 'SKIP').map(c => c.name), results: checks, ...extra }, null, 2))
  return { fail, skip }
}
const dir = env.VK_REFERENCE_DIR ?? '.vk-test-env/reference'
// VK_REFERENCE_FILE: a valódi forrásokból előállt v0.6 csomag (master runner F8.4) – ugyanazzal a tényleges importtal és ellenőrzéssel
const file = env.VK_REFERENCE_FILE || join(dir, 'vk-reference-data-v1.json'), descFile = join(dir, 'vk-skills-description-hu.json')
if (!existsSync(file) || !existsSync(descFile)) {
  checks.push({ name: 'eredeti referenciacsomag elérhető', status: 'SKIP', error: `nincs a ${dir} mappában – helyettesítő adatot nem gyártunk` })
  write({ blocked: true }); console.log(`BLOCKED: a referenciacsomag nincs a ${dir} mappában (nem jelölt sikeresnek).`); process.exit(3)
}
const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex')
const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const descs = JSON.parse(readFileSync(descFile, 'utf8').replace(/^\uFEFF/, ''))
const pkg = { id: data.dataset?.id, version: data.dataset?.version, sha256: { data: sha(file), descriptions: sha(descFile) } }

const ok = (c, name, why = '') => { checks.push({ name, status: c ? 'PASS' : 'FAIL', ...(c ? {} : { error: String(why).slice(0, 400) }) }); console.log(`${c ? 'PASS' : 'FAIL'}: ${name}${c ? '' : ' – ' + String(why).slice(0, 300)}`) }

const { compareFamilyEnvironment } = await import(new URL('../../lib/vedett-karrier/discovery/family-env.ts', import.meta.url).href)
const { VKMM_SUB_DIMENSIONS } = await import(new URL('../../lib/vedett-karrier/seed/vkmm-seed.ts', import.meta.url).href)
const SUB = new Map(VKMM_SUB_DIMENSIONS.map(s => [s.code, s]))
const VALIDATED = new Set(['internally_reviewed', 'expert_validated'])
const VALUE_KEYS = { ordinal: 'typical_ordinal', categorical: 'typical_category', boolean: 'typical_boolean', frequency: 'typical_frequency' }
const hasVal = e => { const s = SUB.get(e.sub_dimension_code); return !!s && e.status !== 'unknown' && e[VALUE_KEYS[s.value_type]] !== undefined && e[VALUE_KEYS[s.value_type]] !== null && e[VALUE_KEYS[s.value_type]] !== '' }

const dbUrl = need(env, 'VK_TEST_DB_URL'); assertKarrierTestTarget({ env, urls: [dbUrl] })
const BASE = (env.E2E_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '')
const creds = JSON.parse(readFileSync('.vk-test-env/credentials.local.json', 'utf8'))
const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
let fams, profByFam, savedRows, interestSlugs
try {
  // 1. valódi adat visszaállítása: a szintetikus E2E-adatkészlet sorai törlődnek, majd idempotens újraimport
  await db.query(`delete from job_family_env_profile where dataset_id = 'vk-e2e-szintetikus'`)
  const r = await runImport({ file, apply: true, client: db })
  ok(r.ok, 'valódi referenciaadat (újra)importálva a szintetikus E2E után', r.errors?.slice(0, 3).join('; '))
  const left = (await db.query(`select count(*)::int n from job_family_env_profile where dataset_id <> $1`, [pkg.id])).rows[0].n
  ok(left === 0, 'a családprofilok kizárólag a valódi csomagból származnak (nincs szintetikus maradvány)', `${left} más eredetű sor`)

  const slugs = data.job_family_env_profile.map(f => f.job_family_slug)
  fams = (await db.query(`select id, slug, name_hu from job_families where slug = any($1) and is_active`, [slugs])).rows
  ok(slugs.length > 0 && fams.length === slugs.length, `${slugs.length} munkakörcsalád a csomagban, mind aktív családként az adatbázisban (${fams.length})`)
  profByFam = new Map((await db.query(`select f.slug, p.profile_entries from job_family_env_profile p join job_families f on f.id = p.job_family_id where p.dataset_id = $1`, [pkg.id])).rows.map(x => [x.slug, x.profile_entries]))
  const all = [...profByFam.values()].flat()
  const pe = data.job_family_env_profile.flatMap(f => f.entries)
  ok(all.length === pe.length && all.filter(hasVal).length === pe.filter(hasVal).length && all.filter(e => e.status === 'unknown').length === pe.filter(e => e.status === 'unknown').length,
    `környezeti bejegyzések a DB-ben a csomag szerint: ${all.length}/${pe.length} (érték ${all.filter(hasVal).length}, ismeretlen ${all.filter(e => e.status === 'unknown').length})`)

  // a szintetikus tesztfelhasználó preferenciái: minden olyan aldimenzióra, amelyhez a csomag értéket ad (a valódi értékek összevetése)
  const uid = creds.E2E_RLS_ID
  const valueCodes = [...new Set(all.filter(hasVal).map(e => e.sub_dimension_code))]
  let cp = (await db.query(`select id from career_profiles where user_id=$1 and is_active`, [uid])).rows[0]
  cp ??= (await db.query(`insert into career_profiles (user_id, is_active) values ($1, true) returning id`, [uid])).rows[0]
  await db.query(`delete from career_profile_dimensions where career_profile_id=$1`, [cp.id])
  for (const code of valueCodes) {
    const cols = preferenceColumns(SUB.get(code))   // a tényleges definícióból (comparison_type), a trigger szabályai szerint
    const keys = Object.keys(cols)
    await db.query(`insert into career_profile_dimensions (career_profile_id, sub_dimension_code, ${keys.join(',')}) values ($1,$2,${keys.map((_, i) => `$${i + 3}`).join(',')})`, [cp.id, code, ...Object.values(cols)])
  }
  savedRows = (await db.query(`select * from career_profile_dimensions where career_profile_id=$1`, [cp.id])).rows
  // érdeklődés: a legtöbb értékkel bíró családok (a kártyákon így valódi értékek jelennek meg)
  const ranked = [...profByFam.entries()].map(([slug, en]) => [slug, en.filter(hasVal).length]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  interestSlugs = ranked.slice(0, 5).map(x => x[0])
  await db.query(`delete from career_interests where user_id=$1`, [uid])
  for (const slug of interestSlugs) await db.query(`insert into career_interests (user_id, job_family_id, interest_level) values ($1,(select id from job_families where slug=$2),'strong') on conflict do nothing`, [uid, slug])
} finally { await db.end() }

// 2. könyvtárszintű invariánsok mind a 25 családra (a valódi összevető motorral)
const expected = new Map()
let inv = []
for (const f of fams) {
  const en = profByFam.get(f.slug) ?? []
  const c = compareFamilyEnvironment(savedRows, en, VKMM_SUB_DIMENSIONS)
  expected.set(f.slug, c)
  const unknownCodes = new Set(en.filter(e => !hasVal(e)).map(e => e.sub_dimension_code))
  if ([...c.fits, ...c.mayBeHard].some(code => unknownCodes.has(code))) inv.push(`${f.slug}: ismeretlen érték illeszkedőként/nehézségként`)
  if (c.referenceCoverage.withReference !== en.filter(hasVal).length) inv.push(`${f.slug}: lefedettség ${c.referenceCoverage.withReference} ≠ ${en.filter(hasVal).length}`)
  const unval = en.filter(e => hasVal(e) && !VALIDATED.has(e.provenance?.validation_status ?? '')).length
  if (c.validatedReferences !== en.filter(hasVal).length - unval) inv.push(`${f.slug}: validált referencia ${c.validatedReferences}`)
  if (unval > 0 && c.unvalidated.length === 0) inv.push(`${f.slug}: nem validált érték előzetes jelölés nélkül`)
}
ok(inv.length === 0, `motor: ismeretlen soha nem illeszkedő/nehézség; nem validált → előzetes; lefedettség = értékes bejegyzések (${fams.length} család)`, inv.slice(0, 5).join('; '))

// 3. böngésző
const { chromium, devices } = await import('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : env.E2E_BROWSER_CHANNEL ? { channel: env.E2E_BROWSER_CHANNEL } : {})
const SCALE = Math.min(5, Math.max(1, Number(env.E2E_TIMEOUT_SCALE) || 1)), T = ms => Math.round(ms * SCALE)
const descTexts = new Set(descs.map(d => String(d.description_hu ?? '').trim()).filter(Boolean))
for (const vp of ['desktop', 'mobile']) {
  const ctx = await browser.newContext(vp === 'mobile' ? { ...devices['Pixel 7'], locale: 'hu-HU' } : { viewport: { width: 1366, height: 900 }, locale: 'hu-HU' })
  await ctx.addInitScript(() => { try { localStorage.setItem('pwa-banner-dismissed', String(Date.now())) } catch {} })
  const csp = []; await watchCsp(ctx, csp)
  ctx.setDefaultTimeout(T(30000)); ctx.setDefaultNavigationTimeout(T(30000))
  const p = await ctx.newPage()
  p.on('pageerror', e => console.log(`  PAGEERROR ${String(e.message).slice(0, 200)}`))
  p.on('response', r => { if (r.status() >= 500 && r.url().startsWith(BASE)) console.log(`  HTTP ${r.status()} ${new URL(r.url()).pathname}`) })
  await loginVia(p, { base: BASE, next: '/vedett-karrier/karrieriranytu', email: creds.E2E_RLS_EMAIL, password: creds.E2E_RLS_PASSWORD, T })
  await p.goto(`${BASE}/vedett-karrier/karrieriranytu`)
  await p.waitForURL(/\/vedett-karrier\/(hozzajarulas|karrieriranytu)/, { timeout: T(30000) }).catch(() => {})
  if (p.url().includes('/hozzajarulas')) {   // a szintetikus tesztfelhasználó hozzájárulása (a korábbi E2E visszavonhatta)
    const cb = p.locator('input[name="terms_18"]')
    if (await cb.isVisible().catch(() => false)) { await cb.check(); await p.getByRole('button', { name: /^Tovább$/ }).click(); await p.locator('input[name="personalization"]').waitFor({ timeout: T(20000) }) }
    await p.locator('input[name="personalization"]').check(); await p.getByRole('button', { name: /Hozzájárulok/ }).click()
    await p.waitForURL(/\/karrieriranytu/, { timeout: T(30000) })
  }
  const btn = p.getByRole('button', { name: /Csak szükséges sütik/ }); if (await btn.isVisible().catch(() => false)) await btn.click()

  // Karrieriránytű: a kártyák magyarázata = a motor kimenete a valódi adatra
  // F17 kártyaszerződés: <article aria-labelledby> + a család címsora (a régi div.rounded-xl szerkezet megszűnt)
  const card = name => p.locator('article').filter({ has: p.getByRole('heading', { name, exact: true }) }).first()
  // F17 óta a kártyák egy Suspense-határ mögött, streamelve érkeznek: a betöltési helyőrző eltűnéséig várunk (nem az első címsorig)
  const tLoad = Date.now()
  const streamed = await p.getByText('Karrieriránytű betöltése…').waitFor({ state: 'detached', timeout: T(60000) }).then(() => true, () => false)
  ok(streamed, `${vp}: a Karrieriránytű tartalma betöltődik (streamelt Suspense-határ, ${Date.now() - tLoad} ms)`, 'a betöltési helyőrző 60 s után is látszik')
  const shown = []
  for (const f of fams) if (await card(f.name_hu).isVisible().catch(() => false)) shown.push(f)
  ok(shown.some(f => interestSlugs.includes(f.slug)), `${vp}: Karrieriránytű valódi referenciájú családkártyákat mutat (${shown.length})`, `látható: ${shown.map(f => f.slug).join(', ') || 'egy sem'}`)
  const bad = []
  for (const f of shown) {
    const el = card(f.name_hu), c = expected.get(f.slug)
    const t = await el.innerText(), all = (await el.textContent()) ?? ''   // textContent: a zárt <details> tartalma is
    const nm = code => SUB.get(code)?.name_user_hu ?? code
    const line = re => (t.split('\n').find(l => re.test(l)) ?? '')
    const envBox = el.locator('div', { has: p.getByRole('heading', { name: /Munkakörülmények – általános kép/ }) }).last()
    const envText = (await envBox.count()) ? await envBox.innerText() : ''
    if (c.fits.length ? !c.fits.every(code => line(/Ami illeszkedhet a válaszaidhoz:/).includes(nm(code))) : /Ami illeszkedhet a válaszaidhoz:/.test(t)) bad.push(`${f.slug}: illeszkedő`)
    if (c.mayBeHard.length ? !c.mayBeHard.every(code => line(/Amire érdemes rákérdezni:/).includes(nm(code))) : /Amire érdemes rákérdezni:/.test(t)) bad.push(`${f.slug}: nehézség`)
    const unk = all.match(/(\d+) munkakörülményről nincs elég információ/)
    if (c.unknown.length ? Number(unk?.[1]) !== c.unknown.length : !!unk) bad.push(`${f.slug}: ismeretlen darabszám (várt ${c.unknown.length}, látható ${unk?.[1] ?? 'nincs'})`)
    const cov = envText.match(/Általános adat (\d+) körülményről van \((\d+)-ból\)/)
    if (!cov || Number(cov[1]) !== c.referenceCoverage.withReference || Number(cov[2]) !== c.referenceCoverage.total) bad.push(`${f.slug}: lefedettség (várt ${c.referenceCoverage.withReference}/${c.referenceCoverage.total}, látható ${cov ? cov[1] + '/' + cov[2] : 'nincs'})`)
    // validált/előzetes: a környezeti blokk forrásjelölése „Előzetes adat”, ha van nem validált érték, különben „Dokumentált adat”
    if (/Előzetes adat/.test(envText) !== c.unvalidated.length > 0) bad.push(`${f.slug}: előzetes jelölés (nem validált ${c.unvalidated.length})`)
    if (c.unvalidated.length === 0 && c.validatedReferences > 0 && !/Dokumentált adat/.test(envText)) bad.push(`${f.slug}: validált jelölés hiányzik`)
    // a kártya egyetlen engedett előfordulása a tagadó megnyugtatás („nem jelenti, hogy nem lennél alkalmas”); minden más „alkalmas” minősítésnek számít
    if (/alkalmas|pontszám|\d+\s*%/.test(t.replace(/nem jelenti, hogy nem lennél alkalmas/g, ''))) bad.push(`${f.slug}: minősítés/pontszám`)
  }
  ok(shown.length > 0 && bad.length === 0, `${vp}: kártyák magyarázata egyezik a motorral (illeszkedő, nehézség, ismeretlen db, lefedettség, validált/előzetes jelölés; nincs pontszám)`, bad.slice(0, 5).join('; '))
  await p.screenshot({ path: join(OUT, `${vp}-karrieriranytu.png`), fullPage: true })

  // munkakörcsalád-lista: mind a 25 család
  await p.goto(`${BASE}/vedett-karrier/munkakorcsaladok`)
  const listText = await p.locator('body').innerText().catch(() => '')
  const missing = fams.filter(f => !listText.includes(f.name_hu)).map(f => f.slug)
  ok(missing.length === 0, `${vp}: a munkakörcsalád-listán mind a ${fams.length} család megjelenik`, `hiányzik: ${missing.join(', ')}`)

  // adatlapok: értékes sorok száma, ismeretlen összesítés, „Előzetes” jelölés – pontosan a csomag szerint
  const pages = vp === 'desktop' ? fams : fams.filter(f => interestSlugs.includes(f.slug))
  const pbad = []
  for (const f of pages) {
    const en = (profByFam.get(f.slug) ?? []).filter(e => SUB.has(e.sub_dimension_code))
    const nVal = new Set(en.filter(hasVal).map(e => e.sub_dimension_code)).size, nUnk = en.filter(e => !hasVal(e)).length
    const nPre = new Set(en.filter(e => hasVal(e) && !VALIDATED.has(e.provenance?.validation_status ?? '')).map(e => e.sub_dimension_code)).size
    await p.goto(`${BASE}/vedett-karrier/munkakorcsaladok/${f.slug}`)
    const sec = p.getByTestId('family-env-profile')
    if (!en.length) { if (await sec.count()) pbad.push(`${f.slug}: profil nélkül is megjelenik`); continue }
    await sec.waitFor({ timeout: T(20000) }).catch(() => {})
    const li = await sec.locator('li').count(), pre = await sec.locator('li').filter({ has: p.locator('span', { hasText: /^Előzetes$/ }) }).count()   // a jelvény (kis-/nagybetű-érzékeny, pontos), nem az aldimenzió nevében szereplő „előzetes” szó
    const s = await sec.innerText().catch(() => '')
    if (li !== nVal) pbad.push(`${f.slug}: értékes sor ${li} ≠ ${nVal}`)
    if (pre !== nPre) pbad.push(`${f.slug}: „Előzetes” ${pre} ≠ ${nPre}`)
    if (nUnk && !s.includes(`${nUnk} szempontról még nincs adat`)) pbad.push(`${f.slug}: ismeretlen összesítés (várt ${nUnk})`)
    if (!nVal && !/még nincs általános munkakörülmény-adat/.test(s)) pbad.push(`${f.slug}: érték nélküli családnál hiányzik a „nincs adat” szöveg`)
    const ov = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    if (ov > 1) pbad.push(`${f.slug}: vízszintes túlcsordulás ${ov}px`)
  }
  ok(pbad.length === 0, `${vp}: ${pages.length} adatlap – értékes sorok, ismeretlen (nem nulla) összesítés és „Előzetes” jelölés pontosan a csomag szerint`, pbad.slice(0, 6).join('; '))

  // magyar képességleírások: a megjelenők a csomag szövegei
  await p.goto(`${BASE}/vedett-karrier/kepessegek`)
  await p.getByTestId('skill-description').first().waitFor({ timeout: T(20000) }).catch(() => {})
  const shownDesc = (await p.getByTestId('skill-description').allInnerTexts()).map(x => x.trim()).filter(Boolean)
  const foreign = shownDesc.filter(x => !descTexts.has(x))
  ok(shownDesc.length > 0 && foreign.length === 0, `${vp}: magyar képességleírások a csomagból (${shownDesc.length} látható, ${descTexts.size} a csomagban)`, foreign.length ? `nem csomagbeli: ${foreign.slice(0, 2).join(' ¦ ')}` : 'nincs látható leírás')
  ok(csp.length === 0, `${vp}: nincs CSP-sértés`, csp.slice(0, 3).join(' ¦ '))
  // a tesztfelhasználó állapotának visszaállítása: hozzájárulás visszavonása (F5: a személyes adatok törlődnek),
  // így az ismételt futás (pl. folytatás) Karrieriránytű-E2E-je ugyanabból a kiinduló állapotból indul
  if (vp === 'mobile') {
    await p.goto(`${BASE}/vedett-karrier/hozzajarulas`)
    await p.locator('input[type="checkbox"][name="confirm"]').check()   // W2/F29: kötelező, szerveroldalon is ellenőrzött megerősítés
    await p.getByRole('button', { name: /visszavonása/ }).click()
    await p.waitForURL(/visszavonva=1/, { timeout: T(30000) }).catch(() => {})
    ok(p.url().includes('visszavonva=1'), 'a tesztfelhasználó hozzájárulása a végén visszavonva (kiinduló állapot)', p.url())
  }
  await ctx.close()
}
await browser.close()
const { fail } = write({ package: pkg, families_checked: fams.length, interest_families: interestSlugs })
console.log(`\nReferenciaadat E2E (${pkg.id} ${pkg.version}): ${checks.length - fail} PASS, ${fail} FAIL – LOCAL-DOCKER (nem hosztolt), szakmai validációt nem helyettesít`)
process.exit(fail ? 1 : 0)
