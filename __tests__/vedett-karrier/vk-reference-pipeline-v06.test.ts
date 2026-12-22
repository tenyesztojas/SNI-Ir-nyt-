// F8 – v0.6 referenciaadat-pipeline. SZINTETIKUS, O*NET-formátumú bemenettel (nem valódi O*NET-érték, nem szakmai adat).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildV06, parseOnetTable, resolveElement, crosswalkFromBase, canonical, validationRows, toCsv, PipelineError, rowId, DECISIONS }
  from '../../scripts/vk-test-env/reference-pipeline-v06.mjs'
import { validateSchema, validateContent } from '../../scripts/vk-test-env/import-reference-data.mjs'
import { VKMM_SUB_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'

const methodology = JSON.parse(readFileSync('docs/vedett-karrier/reference/v06-methodology.json', 'utf8'))
const mapping = JSON.parse(readFileSync('docs/vedett-karrier/reference/v06-source-mapping.json', 'utf8'))
const HEAD = 'O*NET-SOC Code\tElement ID\tElement Name\tScale ID\tCategory\tData Value\tN\tRecommend Suppress'
// szintetikus elemazonosítók (SYN.*): a pipeline a NEVET oldja fel a fájlból, azonosítót nem talál ki
const WC = [['Sounds, Noise Levels Are Distracting or Uncomfortable', 'SYN.1'], ['Physical Proximity', 'SYN.2'], ['Telephone Conversations', 'SYN.3'],
  ['Face-to-Face Discussions', 'SYN.4'], ['E-Mail', 'SYN.5'], ['Letters and Memos', 'SYN.6'], ['Deal With External Customers', 'SYN.7'], ['Work With Work Group or Team', 'SYN.8'],
  ['Contact With Others', 'SYN.9'], ['Importance of Repeating Same Tasks', 'SYN.10'], ['Time Pressure', 'SYN.11'], ['Freedom to Make Decisions', 'SYN.12'],
  ['Spend Time Making Repetitive Motions', 'SYN.13'], ['Outdoors, Exposed to Weather', 'SYN.14'], ['Outdoors, Under Cover', 'SYN.15']]
const AB = [['Finger Dexterity', 'SYN.A1'], ['Manual Dexterity', 'SYN.A2']]
type Over = Record<string, Record<string, number | [number, 'Y']>>
function tables(over: Over = {}) {
  const socs = ['11-1111.00', '22-2222.00', '33-3333.00']
  const line = (soc: string, [name, id]: string[], scale: string) => {
    const o = over[soc]?.[name]; const [v, s] = Array.isArray(o) ? o : [o ?? 2.2, 'N']
    return `${soc}\t${id}\t${name}\t${scale}\tn/a\t${v}\t20\t${s}`
  }
  const wc = [HEAD, ...socs.flatMap(s => WC.map(e => line(s, e, 'CX'))), `11-1111.00\tSYN.1\t${WC[0][0]}\tCXP\t1\t40\t20\tN`]   // CXP-sor: nem használható
  const ab = [HEAD, ...socs.flatMap(s => AB.map(e => line(s, e, 'IM')))]
  return { work_context: parseOnetTable(wc.join('\n')), abilities: parseOnetTable(ab.join('\r\n')) }
}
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
const run = (o: Partial<Parameters<typeof buildV06>[0]> = {}) => buildV06({ base: base(), methodology, mapping, subDims: VKMM_SUB_DIMENSIONS, tables: tables(), crosswalk: cw, version: '0.6.0', date: '2026-12-23', onetVersion: '31.0', ...o })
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
  assert.match(e.provenance.source_element, /^SYN\.1 /); assert.deepEqual(e.provenance.source_value, { '11-1111.00': { 'SYN.1': 2.6 }, '22-2222.00': { 'SYN.1': 3.4 } })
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
  assert.throws(() => run({ tables: t }), (e: PipelineError) => e.code === 'ELEMENT_NOT_FOUND')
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
