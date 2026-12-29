// F8 – v0.6 referenciaadat-pipeline. SZINTETIKUS, O*NET-formátumú bemenettel (nem valódi O*NET-érték, nem szakmai adat).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildV06, parseOnetTable, parseOnetCategories, preflightOnet, resolveElement, crosswalkFromBase, canonical, validationRows, toCsv, PipelineError, rowId, DECISIONS }
  from '../../scripts/vk-test-env/reference-pipeline-v06.mjs'
import { syntheticOnetTexts, ONET_HEAD as HEAD } from '../../scripts/vk-test-env/onet-synthetic.mjs'
import { validateSchema, validateContent } from '../../scripts/vk-test-env/import-reference-data.mjs'
import { VKMM_SUB_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'

const methodology = JSON.parse(readFileSync('docs/vedett-karrier/reference/v06-methodology.json', 'utf8'))
const mapping = JSON.parse(readFileSync('docs/vedett-karrier/reference/v06-source-mapping.json', 'utf8'))
// F25.1: a szintetikus táblák a MÓDSZERTANBÓL épülnek (stabil O*NET Element ID, 31.0 név, horgonyok) – a fixture nem sodródhat el
// a valódi forrástól. Az értékek szintetikusak; a felülírás a 31.0 vagy a 31.0 előtti név szerint is megadható.
type Over = Record<string, Record<string, number | [number, 'Y']>>
const CAT = parseOnetCategories(syntheticOnetTexts(methodology).categories)
function tables(over: Over = {}) {
  const T = syntheticOnetTexts(methodology, { socs: ['11-1111.00', '22-2222.00', '33-3333.00'], value: 2.2, over })
  return { work_context: parseOnetTable(T.work_context), abilities: parseOnetTable(T.abilities.replace(/\n/g, '\r\n')) }
}
const NOISE = '4.C.2.b.1.a'
const base = () => ({
  dataset: { id: 'vk-jobfamily-ref', version: '0.5.0', created_at: '2026-12-01', methodology_ref: 'SZINTETIKUS', sources: [{ source_id: 'synthetic', name: 'Szintetikus', version: '0', license: 'n/a', url: 'https://example.test' }] },
  job_family_skills: [{ job_family_slug: 'admin-strukturalt', skill_code: 'data-entry', relevance: 'core', provenance: { kind: 'professional_inference', source_id: 'synthetic', source_occupation_codes: ['11-1111.00', '22-2222.00'], validation_status: 'unvalidated' } }],
  job_family_env_profile: [
    { job_family_slug: 'admin-strukturalt', notes_hu: null, entries: [
      { sub_dimension_code: 'env_noise', status: 'unknown', provenance: { kind: 'unknown', validation_status: 'unvalidated' } },
      { sub_dimension_code: 'env_crowding', status: 'value', typical_ordinal: 4, provenance: { kind: 'professional_inference', source_id: 'synthetic', validation_status: 'expert_validated' } },
      { sub_dimension_code: 'comm_customer', status: 'value', typical_ordinal: 5, provenance: { kind: 'professional_inference', source_id: 'synthetic', validation_status: 'unvalidated' } }] },
    { job_family_slug: 'kerteszet', notes_hu: null, entries: [] }],
})
const cw = { 'admin-strukturalt': ['11-1111.00', '22-2222.00'] }
const run = (o: Partial<Parameters<typeof buildV06>[0]> = {}) => buildV06({ base: base(), methodology, mapping, subDims: VKMM_SUB_DIMENSIONS, tables: tables(), categories: CAT, crosswalk: cw, version: '0.6.0', date: '2026-12-23', onetVersion: '31.0', ...o })
const entry = (d: any, fam: string, code: string) => d.job_family_env_profile.find((f: any) => f.job_family_slug === fam).entries.find((e: any) => e.sub_dimension_code === code)

test('módszertan: mind az 51 aldimenzió besorolva (2: 14, 3: 17, 4: 20), minden 2-es transzformációval', () => {
  const { report } = run()
  const n = Object.fromEntries(Object.entries(report.categories).map(([k, v]) => [k, (v as string[]).length]))
  assert.deepEqual(n, { 2: 14, 3: 17, 4: 20 })
  assert.equal(Object.values(report.categories).flat().length, 51)
  for (const [k, s] of Object.entries(methodology.sub_dimensions) as [string, any][]) assert.equal(s.cat === 2, !!s.transformation, k)
})
test('determinizmus: azonos bemenet → bájtazonos csomag és jelentés', () => {
  const a = run(), b = run()
  assert.equal(canonical(a.data), canonical(b.data)); assert.equal(canonical(a.report), canonical(b.report))
})
test('transzformáció: CX-sáv, alsó medián, forrásérték megőrizve, unvalidated, elemazonosító a fájlból', () => {
  const t = tables({ '11-1111.00': { 'Sounds, Noise Levels Are Distracting or Uncomfortable': 2.6 }, '22-2222.00': { 'Sounds, Noise Levels Are Distracting or Uncomfortable': 3.4 } })
  const e = entry(run({ tables: t }).data, 'admin-strukturalt', 'env_noise')
  assert.equal(e.status, 'value'); assert.equal(e.typical_ordinal, 3)
  assert.equal(e.provenance.kind, 'source_transformed'); assert.equal(e.provenance.validation_status, 'unvalidated')
  assert.match(e.provenance.source_element, /^4\.C\.2\.b\.1\.a /); assert.deepEqual(e.provenance.source_value, { '11-1111.00': { [NOISE]: 2.6 }, '22-2222.00': { [NOISE]: 3.4 } })
})
test('többértelműség: foglalkozások közti sávterjedelem > 1 → unknown, érték nélkül (nem átlag, nem 0)', () => {
  const t = tables({ '11-1111.00': { 'Sounds, Noise Levels Are Distracting or Uncomfortable': 1.2 }, '22-2222.00': { 'Sounds, Noise Levels Are Distracting or Uncomfortable': 4.8 } })
  const e = entry(run({ tables: t }).data, 'admin-strukturalt', 'env_noise')
  assert.equal(e.status, 'unknown'); assert.equal(e.typical_ordinal, undefined); assert.match(e.provenance.notes, /^ambiguous_across_occupations/)
})
test('Recommend Suppress = Y kizárva; ha nem marad foglalkozás → unknown (no_source_data)', () => {
  const t = tables({ '11-1111.00': { 'Time Pressure': [4.9, 'Y'] }, '22-2222.00': { 'Time Pressure': [4.9, 'Y'] } })
  const e = entry(run({ tables: t }).data, 'admin-strukturalt', 'time_deadline_pressure')
  assert.equal(e.status, 'unknown'); assert.match(e.provenance.notes, /^no_source_data/)
  const t2 = tables({ '11-1111.00': { 'Time Pressure': [1.0, 'Y'] }, '22-2222.00': { 'Time Pressure': 4.4 } })
  assert.deepEqual(entry(run({ tables: t2 }).data, 'admin-strukturalt', 'time_deadline_pressure').provenance.source_occupation_codes, ['22-2222.00'])
})
test('validált bázisérték nem íródik felül; meglévő nem validált érték megmarad, ütközés jelentve', () => {
  const t = tables({ '11-1111.00': { 'Physical Proximity': 1, 'Deal With External Customers': 1 }, '22-2222.00': { 'Physical Proximity': 1, 'Deal With External Customers': 1 } })
  const { data, report } = run({ tables: t })
  assert.equal(entry(data, 'admin-strukturalt', 'env_crowding').typical_ordinal, 4)
  assert.equal(entry(data, 'admin-strukturalt', 'env_crowding').provenance.validation_status, 'expert_validated')
  assert.equal(entry(data, 'admin-strukturalt', 'comm_customer').typical_ordinal, 5)
  assert.deepEqual(report.conflicts, [{ family: 'admin-strukturalt', code: 'comm_customer', v05: 5, v06: 1 }])
})
test('gyakoriság: rögzített tábla, a „central” sosem kerül kiosztásra; holtverseny → unknown', () => {
  const t = tables({ '11-1111.00': { 'Telephone Conversations': 5 }, '22-2222.00': { 'Telephone Conversations': 4.6 } })
  assert.equal(entry(run({ tables: t }).data, 'admin-strukturalt', 'comm_phone').typical_frequency, 'regular')
  const t2 = tables({ '11-1111.00': { 'Telephone Conversations': 1 }, '22-2222.00': { 'Telephone Conversations': 5 } })
  assert.equal(entry(run({ tables: t2 }).data, 'admin-strukturalt', 'comm_phone').status, 'unknown')
  assert.ok(!Object.values(methodology.transformations.onet_cx_frequency_v1.table).includes('central'))
})
test('megfeleltetés nélküli család: minden transzformálható aldimenzió unknown (no_crosswalk), érték nélkül', () => {
  const { data, report } = run()
  const k = data.job_family_env_profile.find((f: any) => f.job_family_slug === 'kerteszet')
  assert.equal(k.entries.length, 14); assert.ok(k.entries.every((e: any) => e.status === 'unknown' && !('typical_ordinal' in e) && /^no_crosswalk/.test(e.provenance.notes)))
  assert.deepEqual(report.families_without_crosswalk, ['kerteszet'])
})
test('hibaágak: rossz forrásverzió, hiányzó elem, hiányzó oszlop, hiányzó dátum, ismeretlen dimenzió, inkompatibilis modell', () => {
  assert.throws(() => run({ onetVersion: '30.0' }), (e: PipelineError) => e.code === 'SOURCE_VERSION')
  const t = tables(); t.work_context = t.work_context.filter((r: any) => r.name !== 'Time Pressure')
  assert.throws(() => run({ tables: t }), (e: any) => e.code === 'SOURCE_PREFLIGHT' && e.preflight.errors.some((x: any) => x.code === 'ELEMENT_NOT_FOUND' && x.id === '4.C.3.d.1'))
  assert.throws(() => parseOnetTable('O*NET-SOC Code\tElement ID\n1\t2'), (e: PipelineError) => e.code === 'SCHEMA')
  assert.throws(() => parseOnetTable(`${HEAD}\n11-1111.00\tX\tY\tCX\tn/a\tabc\t1\tN`), (e: PipelineError) => e.code === 'SCHEMA')
  assert.throws(() => run({ date: '' }), (e: PipelineError) => e.code === 'ARG')
  const m2 = structuredClone(methodology); m2.sub_dimensions.nincs_ilyen = { cat: 3, transformation: null, elements: [] }
  assert.throws(() => run({ methodology: m2 }), (e: PipelineError) => e.code === 'UNKNOWN_DIMENSION')
  const m3 = structuredClone(methodology); m3.sub_dimensions.comm_phone.transformation = 'onet_cx_band_v1'
  assert.throws(() => run({ methodology: m3 }), (e: PipelineError) => e.code === 'INCOMPATIBLE_MODEL')
  const amb = parseOnetTable(`${HEAD}\n11-1111.00\tA\tTime Pressure\tCX\tn/a\t1\t1\tN\n22-2222.00\tB\tTime Pressure\tCX\tn/a\t1\t1\tN`)
  assert.throws(() => resolveElement(amb, 'Time Pressure', 'CX'), (e: PipelineError) => e.code === 'ELEMENT_AMBIGUOUS')
})
test('a kimenet megfelel az import-szerződésnek (séma + tartalom az importáló saját validátorával)', () => {
  const schema = JSON.parse(readFileSync('docs/vedett-karrier/f3/reference-import.schema.json', 'utf8'))
  const { data } = run()
  assert.deepEqual(validateSchema(data, schema), [])
  const ref = { families: new Set(['admin-strukturalt', 'kerteszet']), skills: new Set(['data-entry']), subs: new Map(VKMM_SUB_DIMENSIONS.map(s => [s.code, s])) }
  assert.deepEqual(validateContent(data, ref), [])
})
test('szakértői CSV: stabil sorazonosító, üres döntésoszlopok, sor-ellenőrző, UTF-8 BOM + CRLF', () => {
  const { data, report } = run()
  const cls = (c: string) => Object.entries(report.categories).find(([, v]) => (v as string[]).includes(c))?.[0]
  const rows = validationRows(data, VKMM_SUB_DIMENSIONS, cls)
  const h = rows[0]; const i = (n: string) => h.indexOf(n)
  assert.equal(rows.length - 1, data.job_family_env_profile.reduce((n: number, f: any) => n + f.entries.length, 0) + data.job_family_skills.length)
  const r = rows.find(x => x[0] === rowId('kornyezet', 'admin-strukturalt', 'env_noise'))!
  assert.equal(r[i('dontes')], ''); assert.equal(r[i('v06_kategoria')], '2'); assert.match(r[i('sor_ellenorzo')], /^[0-9a-f]{16}$/)
  const csv = toCsv(rows); assert.ok(csv.startsWith('\uFEFF')); assert.ok(csv.includes('\r\n'))
  assert.deepEqual(DECISIONS, ['JOVAHAGY', 'MODOSIT', 'ELUTASIT', 'NEM_MEGHATAROZHATO', 'TOVABBI_INFO', 'MAS_KOMPETENCIA'])
})
test('megfeleltetés a v0.5 forráskövetéséből (új adatgyűjtés nélkül), csak érvényes O*NET-SOC formátum', () => {
  const b = base(); b.job_family_skills[0].provenance.source_occupation_codes.push('nem-kod')
  assert.deepEqual(crosswalkFromBase(b), { 'admin-strukturalt': ['11-1111.00', '22-2222.00'] })
})

test('F25.1 azonosító szerinti feloldás: a stabil Element ID dönt, névváltozás → ELEMENT_NAME_MISMATCH (nincs csendes közelítés)', () => {
  const t = tables()
  assert.equal(resolveElement(t.work_context, { id: NOISE, scale: 'CX', name: 'Exposed to Sounds, Noise Levels that are Distracting or Uncomfortable' }), NOISE)
  assert.throws(() => resolveElement(t.work_context, { id: NOISE, scale: 'CX', name: 'Sounds, Noise Levels Are Distracting or Uncomfortable' }), (e: PipelineError) => e.code === 'ELEMENT_NAME_MISMATCH')
  assert.throws(() => resolveElement(t.work_context, { id: '9.Z.9', scale: 'CX', name: 'x' }), (e: PipelineError) => e.code === 'ELEMENT_NOT_FOUND')
  for (const s of Object.values(methodology.sub_dimensions) as any[]) for (const e of s.elements ?? []) assert.match(e.id, /^(4\.C|1\.A)\./, `${e.name}: stabil O*NET Element ID kötelező`)
})
test('F25.1 előellenőrzés: MINDEN hiba egyetlen futásban (több hiányzó/átnevezett/skálán kívüli elem egyszerre)', () => {
  const t = tables({ '11-1111.00': { 'Finger Dexterity': 6.5 } })
  t.work_context = t.work_context.filter((r: any) => r.id !== '4.C.2.a.3').map((r: any) => r.id === '4.C.3.d.1' ? { ...r, name: 'Time Pressure (régi)' } : r)
  const pre = preflightOnet({ methodology, tables: t, categories: CAT })
  assert.equal(pre.status, 'FAIL')
  const codes = pre.errors.map((e: any) => `${e.code}:${e.id}`)
  for (const c of ['ELEMENT_NOT_FOUND:4.C.2.a.3', 'ELEMENT_NAME_MISMATCH:4.C.3.d.1', 'VALUE_OUT_OF_RANGE:1.A.2.a.3']) assert.ok(codes.includes(c), `${c} – ${codes.join(', ')}`)
  assert.equal(preflightOnet({ methodology, tables: tables(), categories: CAT }).status, 'PASS')
  const noAnchors = preflightOnet({ methodology, tables: tables() })
  assert.ok(noAnchors.errors.length > 0 && noAnchors.errors.every((e: any) => e.code === 'ANCHORS_SOURCE_MISSING'), 'horgonyfájl nélkül nem PASS')
  const flipped = CAT.map((c: any) => c.id === '4.C.3.a.4' && c.category === '1' ? { ...c, description: 'A lot of freedom' } : c)
  assert.ok(preflightOnet({ methodology, tables: tables(), categories: flipped }).errors.some((e: any) => e.code === 'ANCHOR_MISMATCH' && e.id === '4.C.3.a.4'))
})
test('F25.1 a szintetikus fixture-ek a módszertanból épülnek – nincs beégetett, 31.0 előtti elemnév a tesztekben és a generátorokban', () => {
  for (const f of ['__tests__/vedett-karrier/vk-reference-pipeline-v06.test.ts', '__tests__/vedett-karrier/vk-reference-alternatives-f8.test.ts', 'scripts/vk-test-env/f8-synthetic-package.mjs', 'scripts/vk-test-env/reference-alternatives-db-test.mjs'])
    { const legacy = ['Outdoors, Exposed', ' to Weather', 'Work With Work Group', ' or Team'], src = readFileSync(f, 'utf8')
      assert.ok(!src.includes(`'${legacy[0]}${legacy[1]}'`) && !src.includes(`'${legacy[2]}${legacy[3]}'`), f) }
})
