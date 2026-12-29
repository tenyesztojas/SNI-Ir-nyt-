#!/usr/bin/env node
/**
 * Védett Karrier – F25.1: forráskompatibilitási regresszió a VALÓDI, hivatalos O*NET 31.0 fájlokkal (nem szintetikus fixture-rel).
 *   node scripts/vk-test-env/onet-real-regression.mjs --onet-dir=<a kibontott db_31_0_text mappa> [--out=<json>]
 * 1. teljes előellenőrzés a módszertan minden elemére (azonosító, 31.0 név, skála, tartomány, horgonyok) → PASS kell
 * 2. a 31.0 előtti, név szerinti módszertan a valódi fájlon EGY futásban jelenti az összes eltérést (nem csak az elsőt)
 * 3. szándékos névmódosítás / horgonycsere / tartományon kívüli érték a valódi táblán → a megfelelő hiba
 * 4. valódi transzformáció valódi foglalkozáskódokra: a használt elemekből érték vagy dokumentált ismeretlen; nincs
 *    elemhiány miatti leállás; megfeleltetés nélküli család explicit ismeretlen (szakértői validáció); determinizmus
 * A forrásfájl nem kerül a repóba. Kilépés: 0 PASS · 1 FAIL · 3 BLOCKED (nincs forrás).
 */
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { repoRootFrom } from './lib/paths.mjs'
import { parseOnetTable, parseOnetCategories, preflightOnet, buildV06, canonical } from './reference-pipeline-v06.mjs'

const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const dir = arg('onet-dir'), out = arg('out')
const checks = []
const ok = (c, name, detail = '') => { checks.push({ name, status: c ? 'PASS' : 'FAIL', detail }); console.log(`${c ? 'PASS' : 'FAIL'}: ${name}${!c && detail ? ' – ' + detail : ''}`) }
const finish = () => {
  const fail = checks.filter(c => c.status === 'FAIL').length
  if (out) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), onet_dir_files: FILES, checks, pass: checks.length - fail, fail }, null, 2) + '\n') }
  console.log(`O*NET 31.0 FORRÁSKOMPATIBILITÁS (valódi fájl): ${fail ? 'FAIL' : 'PASS'} – ${checks.length - fail} PASS, ${fail} FAIL`)
  process.exit(fail ? 1 : 0)
}
const FILES = {}
if (!dir || !['Work Context.txt', 'Abilities.txt', 'Work Context Categories.txt'].every(f => existsSync(join(dir, f)))) {
  console.log(`BLOCKED: a hivatalos O*NET 31.0 fájlok nincsenek meg (${dir ?? '--onet-dir nincs megadva'}) – szintetikus helyettesítő nem készül`); process.exit(3)
}
const root = repoRootFrom(import.meta.url, 2)   // fileURLToPath – Windows-on is helyes
const methodology = JSON.parse(readFileSync(join(root, 'docs/vedett-karrier/reference/v06-methodology.json'), 'utf8'))
const mapping = JSON.parse(readFileSync(join(root, 'docs/vedett-karrier/reference/v06-source-mapping.json'), 'utf8'))
const { VKMM_SUB_DIMENSIONS } = await import(pathToFileURL(join(root, 'lib/vedett-karrier/seed/vkmm-seed.ts')).href)
const read = f => { const b = readFileSync(join(dir, f)); FILES[f] = createHash('sha256').update(b).digest('hex'); return b.toString('utf8') }
const tables = { work_context: parseOnetTable(read('Work Context.txt'), 'Work Context.txt'), abilities: parseOnetTable(read('Abilities.txt'), 'Abilities.txt') }
const categories = parseOnetCategories(read('Work Context Categories.txt'))

// 1. teljes előellenőrzés
const pre = preflightOnet({ methodology, tables, categories })
ok(pre.status === 'PASS' && pre.checked === Object.values(methodology.sub_dimensions).reduce((n, s) => n + (s.elements ?? []).length, 0),
  `előellenőrzés: mind a ${pre.checked} módszertani elem (${pre.used} használt) azonosító, 31.0 név, skála, tartomány és horgony szerint egyezik`, pre.errors.map(e => `${e.code} ${e.sub_dimension}`).join('; '))
ok(pre.elements.filter(e => e.used).every(e => e.usable_rows > 100), 'minden használt elemhez >100 felhasználható (nem elnyomott, n/a kategóriájú) foglalkozási sor', pre.elements.filter(e => e.used && !(e.usable_rows > 100)).map(e => e.id).join(', '))

// 2. a 31.0 előtti, név szerinti módszertan: MINDEN eltérés egy futásban
const legacy = JSON.parse(JSON.stringify(methodology))
for (const s of Object.values(legacy.sub_dimensions)) s.elements = (s.elements ?? []).map(e => ({ scale: e.scale, name: e.name_legacy ?? e.name, id: e.name_legacy ? e.id : e.id }))
for (const s of Object.values(legacy.sub_dimensions)) for (const e of s.elements) e.name = methodology.sub_dimensions[Object.keys(legacy.sub_dimensions).find(k => legacy.sub_dimensions[k] === s)].elements.find(x => x.id === e.id).name_legacy ?? e.name
const lp = preflightOnet({ methodology: legacy, tables, categories })
const renamed = Object.values(methodology.sub_dimensions).flatMap(s => s.elements ?? []).filter(e => e.name_legacy).length
ok(lp.errors.filter(e => e.code === 'ELEMENT_NAME_MISMATCH').length === renamed, `a 31.0 előtti nevek: mind a ${renamed} névváltozás egyetlen futásban jelentve (nem csak az első)`, `${lp.errors.length} hiba`)
ok(lp.errors.some(e => e.code === 'ELEMENT_NAME_MISMATCH' && e.id === '4.C.2.b.1.a' && /Exposed to Sounds, Noise Levels that are Distracting or Uncomfortable/.test(e.found_name)), 'a natív Windows-hiba eleme (zaj, 4.C.2.b.1.a) azonosítva, a valódi 31.0 névvel')
let threw = null; try { buildV06({ base: { dataset: {}, job_family_env_profile: [] }, methodology: legacy, mapping, subDims: VKMM_SUB_DIMENSIONS, tables, categories, crosswalk: {}, version: '0.6.0', date: '2026-12-29', onetVersion: '31.0' }) } catch (e) { threw = e }
ok(threw?.code === 'SOURCE_PREFLIGHT' && threw.preflight.errors.length >= renamed, 'a pipeline a régi módszertannal SOURCE_PREFLIGHT-tal áll meg, az összes hibával (nem ELEMENT_NOT_FOUND az elsőnél)', threw ? `${threw.code}` : 'nem állt meg')

// 3. szándékos rontás a valódi táblán
const clone = t => t.map(r => ({ ...r }))
const t1 = { ...tables, work_context: clone(tables.work_context) }; for (const r of t1.work_context) if (r.id === '4.C.3.d.1') r.name = 'Time Pressure (módosítva)'
ok(preflightOnet({ methodology, tables: t1, categories }).errors.some(e => e.code === 'ELEMENT_NAME_MISMATCH' && e.id === '4.C.3.d.1'), 'névváltozás a forrásban → ELEMENT_NAME_MISMATCH (nincs csendes közelítés)')
const c1 = categories.map(c => c.id === '4.C.3.a.4' && c.scale === 'CXP' && c.category === '1' ? { ...c, description: 'A lot of freedom' } : c)
ok(preflightOnet({ methodology, tables, categories: c1 }).errors.some(e => e.code === 'ANCHOR_MISMATCH' && e.id === '4.C.3.a.4'), 'megfordult skálairány (horgonycsere) → ANCHOR_MISMATCH')
ok(preflightOnet({ methodology, tables, categories: undefined }).errors.some(e => e.code === 'ANCHORS_SOURCE_MISSING'), 'horgonyfájl nélkül a szemantika nem ellenőrizhető → hiba (nem PASS)')
const t2 = { ...tables, abilities: clone(tables.abilities) }; const r2 = t2.abilities.find(r => r.id === '1.A.2.a.3' && r.scale === 'IM' && !r.suppress); r2.value = 7.2
ok(preflightOnet({ methodology, tables: t2, categories }).errors.some(e => e.code === 'VALUE_OUT_OF_RANGE' && e.id === '1.A.2.a.3'), 'skálán kívüli érték (IM 7.2) → VALUE_OUT_OF_RANGE')
const t3 = { ...tables, work_context: tables.work_context.filter(r => r.id !== '4.C.2.a.3') }
ok(preflightOnet({ methodology, tables: t3, categories }).errors.some(e => e.code === 'ELEMENT_NOT_FOUND' && e.id === '4.C.2.a.3'), 'hiányzó elem → ELEMENT_NOT_FOUND az azonosítóval')

// 4. valódi transzformáció valódi foglalkozáskódokra (a családok és a megfeleltetés SZINTETIKUS – csak a feldolgozási út)
const socsIn = new Set(tables.work_context.map(r => r.soc))
const fam = { 'adat-szintetikus': ['43-9021.00', '43-9061.00'], 'kert-szintetikus': ['37-3011.00'], 'nincs-megfeleltetes': null }
ok(Object.values(fam).flat().filter(Boolean).every(s => socsIn.has(s)), 'a próbacsaládok foglalkozáskódjai valódi O*NET 31.0 kódok')
const base = { dataset: { id: 'vk-jobfamily-ref', version: '0.5.0', created_at: '2026-12-01', methodology_ref: 'SZINTETIKUS próba', sources: [{ source_id: 'synthetic', name: 'Szintetikus', version: '0', license: 'szintetikus – nem valódi adat (teszt)', url: 'https://example.test' }] },
  job_family_skills: [], job_family_env_profile: Object.keys(fam).map(slug => ({ job_family_slug: slug, entries: [] })) }
const crosswalk = Object.fromEntries(Object.entries(fam).filter(([, v]) => v).map(([k, v]) => [k, v]))
const run = () => buildV06({ base, methodology, mapping, subDims: VKMM_SUB_DIMENSIONS, tables, categories, crosswalk, synthetic: true, version: '0.6.0', date: '2026-12-29', onetVersion: '31.0' })
const a = run(), b = run()
ok(canonical(a.data) === canonical(b.data) && canonical(a.report) === canonical(b.report), 'determinizmus: két futás bájtazonos kimenetet ad a valódi forráson')
const used = Object.entries(methodology.sub_dimensions).filter(([, s]) => s.transformation).map(([k]) => k)
const fe = slug => a.data.job_family_env_profile.find(f => f.job_family_slug === slug).entries
const mapped = ['adat-szintetikus', 'kert-szintetikus'].flatMap(s => used.map(c => ({ s, c, e: fe(s).find(x => x.sub_dimension_code === c) })))
ok(mapped.every(x => x.e && (x.e.status === 'value' || /ambiguous_across_occupations|no_source_data/.test(x.e.provenance?.notes ?? ''))), `valódi forrásból: minden használt aldimenzió (${used.length}) érték vagy dokumentált okú ismeretlen`, mapped.filter(x => !x.e || (x.e.status !== 'value' && !/ambiguous|no_source_data/.test(x.e.provenance?.notes ?? ''))).map(x => `${x.s}/${x.c}`).slice(0, 4).join(', '))
const vals = mapped.filter(x => x.e?.status === 'value')
ok(vals.length >= used.length, `valódi O*NET-értékből származtatott bejegyzések: ${vals.length} (forráskövetéssel, validálatlanként)`, String(vals.length))
ok(vals.every(x => x.e.provenance?.source_id === 'onet' && x.e.provenance.validation_status === 'unvalidated' && /4\.C\.|1\.A\./.test(x.e.provenance.source_element)), 'minden származtatott érték: forrás O*NET, stabil elemazonosítóval, „unvalidated” (nincs automatikus szakértői validáció)')
ok(fe('nincs-megfeleltetes').every(e => e.status === 'unknown' && /no_crosswalk/.test(e.provenance?.notes ?? '')) && a.report.families_requiring_expert_validation.some(f => f.family === 'nincs-megfeleltetes'),
  'megfeleltetés nélküli család: explicit ismeretlen, szakértői validációt igénylőként jelentve (nincs kitalált érték, nincs nulla)')
ok(!JSON.stringify(a.data).match(/"typical_ordinal":0\b/), 'hiányzó értéket a pipeline nem cserél nullára')
finish()
