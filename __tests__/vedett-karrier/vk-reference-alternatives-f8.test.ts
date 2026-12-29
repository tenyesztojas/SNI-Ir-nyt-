// F8 – megfeleltetés alternatív jelöltekkel, sémakapu, licencszűrés, végső forrásfeloldás, v0.5→v0.6 lefedettség.
// MINDEN bemenet SZINTETIKUS (O*NET-formátumú, kitalált SYN.* azonosítókkal) – nem valódi O*NET-adat, nem szakmai megfeleltetés.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { deflateRawSync } from 'node:zlib'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { buildV06, parseOnetTable, canonical, validationRows, toCsv, PipelineError } from '../../scripts/vk-test-env/reference-pipeline-v06.mjs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { normalizeCrosswalk, mappingSection, validateMappingSection, reviewSourceValue, classifyLicense, MappingError } from '../../scripts/vk-test-env/reference-mapping.mjs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { resolveSources, resolveSummary } from '../../scripts/vk-test-env/reference-sources.mjs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { compareCoverage, renderCompare, isSynthetic } from '../../scripts/vk-test-env/reference-coverage-audit.mjs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { buildRows } from '../../scripts/vk-test-env/reference-validation-export.mjs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { itemsFromPackage } from '../../scripts/vk-test-env/validation-batch-import.mjs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { validateSchema } from '../../scripts/vk-test-env/import-reference-data.mjs'
import { VKMM_SUB_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'

const methodology = JSON.parse(readFileSync('docs/vedett-karrier/reference/v06-methodology.json', 'utf8'))
const srcMapping = JSON.parse(readFileSync('docs/vedett-karrier/reference/v06-source-mapping.json', 'utf8'))
const HEAD = 'O*NET-SOC Code\tElement ID\tElement Name\tScale ID\tCategory\tData Value\tN\tRecommend Suppress'
const WC = ['Sounds, Noise Levels Are Distracting or Uncomfortable', 'Physical Proximity', 'Telephone Conversations', 'Face-to-Face Discussions', 'E-Mail',
  'Letters and Memos', 'Deal With External Customers', 'Work With Work Group or Team', 'Contact With Others', 'Importance of Repeating Same Tasks',
  'Time Pressure', 'Freedom to Make Decisions', 'Spend Time Making Repetitive Motions', 'Outdoors, Exposed to Weather', 'Outdoors, Under Cover']
const AB = ['Finger Dexterity', 'Manual Dexterity']
const SOCS = ['11-1111.00', '22-2222.00', '33-3333.00', '44-4444.00']
const lines = (names: string[], p: string, scale: string, val: (soc: string) => number) => SOCS.flatMap(s => names.map((n, i) => `${s}\tSYN.${p}${i}\t${n}\t${scale}\tn/a\t${val(s)}\t20\tN`))
const wcText = [HEAD, ...lines(WC, 'W', 'CX', s => (s === '44-4444.00' ? 4.9 : 2.2))].join('\n') + '\n'
const abText = [HEAD, ...lines(AB, 'A', 'IM', () => 2.2)].join('\n') + '\n'
const tables = () => ({ work_context: parseOnetTable(wcText), abilities: parseOnetTable(abText) })
const KSH_SECRET = 'KSH-NYERS-ERTEK-7f3a'
const base = () => ({
  dataset: { id: 'vk-jobfamily-ref', version: '0.5.0', created_at: '2026-12-01', methodology_ref: 'SZINTETIKUS',
    sources: [{ source_id: 'synthetic', name: 'Szintetikus', version: '0', license: 'szintetikus – teszt', url: 'https://example.test' },
      { source_id: 'ksh', name: 'KSH FEOR–ISCO', version: 'FEOR-08', license: 'KSH – korlátozott felhasználás', url: 'https://example.test/ksh' }] },
  job_family_skills: [{ job_family_slug: 'admin-strukturalt', skill_code: 'data-entry', relevance: 'core', provenance: { kind: 'professional_inference', source_id: 'ksh', source_value: KSH_SECRET, validation_status: 'unvalidated' } }],
  job_family_env_profile: [
    { job_family_slug: 'admin-strukturalt', notes_hu: null, entries: [
      { sub_dimension_code: 'env_light', status: 'value', typical_ordinal: 3, provenance: { kind: 'professional_inference', source_id: 'ksh', source_value: { feor: KSH_SECRET }, validation_status: 'unvalidated' } }] },
    { job_family_slug: 'kerteszet', notes_hu: null, entries: [] },
    { job_family_slug: 'ugyfel-informacios', notes_hu: null, entries: [] }],
})
const cw = () => ({
  'admin-strukturalt': { primary: { onet_soc: ['11-1111.00', '22-2222.00'], isco08: ['4110'], feor08: ['4131'] }, uncertainty: 'medium', rationale_hu: 'SZINTETIKUS fő jelölt (teszt).',
    alternatives: [
      { system: 'onet_soc', code: '44-4444.00', rationale_hu: 'SZINTETIKUS alternatíva – eltérő értékekkel.', uncertainty: 'high' },
      { system: 'isco08', code: '4132', rationale_hu: 'SZINTETIKUS ISCO-alternatíva.', uncertainty: 'medium' },
      { system: 'onet_soc', code: '33-3333.00', rationale_hu: 'SZINTETIKUS alternatíva.', uncertainty: 'low' },
      { system: 'feor08', code: '4131', rationale_hu: 'KSH-ból – nem kerülhet ki.', uncertainty: 'low' },
      { system: 'isco08', code: '4222', rationale_hu: 'korlátozott forrásból – nem kerülhet ki.', uncertainty: 'low', source_id: 'ksh' }] },
  kerteszet: { primary: { onet_soc: [], isco08: ['6113'] }, uncertainty: 'high', rationale_hu: 'SZINTETIKUS: csak ISCO-08 fő jelölt.', alternatives_status: 'not_assessed', alternatives: [] },
})
const run = (o: Record<string, unknown> = {}) => buildV06({ base: base(), methodology, mapping: srcMapping, subDims: VKMM_SUB_DIMENSIONS, tables: tables(), crosswalk: cw(),
  version: '0.6.0', date: '2026-12-28', onetVersion: '31.0', ...o })
const mapOf = (d: any, slug: string) => d.job_family_occupation_mapping.find((m: any) => m.job_family_slug === slug)

test('alternatív jelöltek: minden családhoz pontosan egy megfeleltetés; fő jelölt + rangsor nélküli alternatívák indoklással és bizonytalansággal', () => {
  const { data, report } = run()
  assert.deepEqual(data.job_family_occupation_mapping.map((m: any) => m.job_family_slug), ['admin-strukturalt', 'kerteszet', 'ugyfel-informacios'])
  const a = mapOf(data, 'admin-strukturalt')
  assert.deepEqual(a.primary, { isco08: ['4110'], onet_soc: ['11-1111.00', '22-2222.00'] })
  assert.equal(a.primary_uncertainty, 'medium'); assert.equal(a.alternatives_status, 'assessed'); assert.equal(a.basis, 'crosswalk_file')
  // kanonikus (rendszer+kód) sorrend – a bemeneti sorrend nem hordoz preferenciát
  assert.deepEqual(a.alternatives.map((x: any) => `${x.system}|${x.code}`), ['isco08|4132', 'onet_soc|33-3333.00', 'onet_soc|44-4444.00'])
  for (const x of a.alternatives) { assert.ok(x.rationale_hu.length >= 5); assert.ok(['low', 'medium', 'high'].includes(x.uncertainty)); assert.deepEqual(Object.keys(x).sort(), ['code', 'rationale_hu', 'system', 'uncertainty']) }
  assert.equal(mapOf(data, 'kerteszet').alternatives_status, 'not_assessed')
  const u = mapOf(data, 'ugyfel-informacios'); assert.equal(u.basis, 'no_crosswalk'); assert.deepEqual(u.primary, { isco08: [], onet_soc: [] })
  assert.equal(report.occupation_mapping.alternatives_total, 3); assert.deepEqual(report.families_without_onet_primary, ['kerteszet'])
  assert.deepEqual(validateSchema(data), []); assert.deepEqual(validateMappingSection(data), [])
})

test('alternatíva soha nem ad értéket: az értékek kizárólag a fő O*NET-SOC jelöltből; alternatívák nélkül bájtazonos értékek', () => {
  const withAlt = run().data
  const c = cw(); c['admin-strukturalt'].alternatives = []
  const noAlt = run({ crosswalk: c }).data
  assert.equal(canonical(withAlt.job_family_env_profile), canonical(noAlt.job_family_env_profile))
  const e = withAlt.job_family_env_profile.find((f: any) => f.job_family_slug === 'admin-strukturalt').entries.find((x: any) => x.sub_dimension_code === 'env_noise')
  assert.equal(e.typical_ordinal, 2)   // a 44-4444.00 (4,9) alternatíva NEM számít bele
  assert.deepEqual(Object.keys(e.provenance.source_value).sort(), ['11-1111.00', '22-2222.00'])
  const k = withAlt.job_family_env_profile.find((f: any) => f.job_family_slug === 'kerteszet')
  assert.ok(k.entries.every((x: any) => x.status === 'unknown' && /^no_onet_primary/.test(x.provenance.notes)))
})

test('determinizmus: azonos bemenet → bájtazonos csomag és jelentés; a bemeneti alternatíva-sorrend nem számít', () => {
  const a = run(), b = run()
  assert.equal(canonical(a.data), canonical(b.data)); assert.equal(canonical(a.report), canonical(b.report))
  const c = cw(); c['admin-strukturalt'].alternatives.reverse()
  assert.equal(canonical(run({ crosswalk: c }).data), canonical(a.data))
})

test('licencszűrés: KSH / korlátozott licencű nyers érték és megfeleltetés-mező nem kerül a kimenetbe', () => {
  const { data, report } = run()
  const out = canonical(data)
  assert.ok(!out.includes(KSH_SECRET), 'KSH nyers érték a kimenetben')
  assert.ok(!out.includes('feor08') && !out.includes('4131') && !out.includes('4222'), 'KSH FEOR-08 / korlátozott alternatíva a kimenetben')
  const sk = data.job_family_skills[0]
  assert.equal(sk.provenance.source_value, undefined); assert.match(sk.provenance.notes, /licenc: a nyers forrásérték nem kerül a csomagba \(restricted\)/)
  assert.equal(report.license_filter.stripped_source_values, 2)
  assert.equal(report.license_filter.dropped_mapping_alternatives, 2); assert.equal(report.license_filter.dropped_mapping_primary_fields, 1)
  assert.deepEqual(report.license_filter.sources, [{ source_id: 'ksh', class: 'restricted' }, { source_id: 'synthetic', class: 'synthetic' }])
  // a forrás metaadata (attribúció) megmarad, csak az adat nem
  assert.ok(data.dataset.sources.some((s: any) => s.source_id === 'ksh'))
  const csv = toCsv(validationRows(data, VKMM_SUB_DIMENSIONS, () => '2'))
  assert.ok(!csv.includes(KSH_SECRET) && !csv.includes('""4131""') && !csv.includes('feor'))
})

test('licencosztályok', () => {
  assert.equal(classifyLicense('CC BY 4.0', 'onet'), 'open'); assert.equal(classifyLicense('EUPL 1.2', 'esco'), 'open')
  assert.equal(classifyLicense('KSH felhasználási feltételei', 'feor'), 'restricted'); assert.equal(classifyLicense('CC BY 4.0', 'ksh'), 'restricted')
  assert.equal(classifyLicense('n/a', 'synthetic'), 'synthetic'); assert.equal(classifyLicense('', 'x'), 'missing'); assert.equal(classifyLicense('valami', 'x'), 'unknown')
  assert.equal(classifyLicense('saját (Védett Karrier)', 'vk'), 'internal')
})

test('sémakapu – negatív esetek: rangsor/pontszám, ismeretlen mező, hibás kód, hiányzó indoklás/bizonytalanság, ismétlés, fő = alternatíva, not_assessed + alternatíva', () => {
  const alt = { system: 'onet_soc', code: '33-3333.00', rationale_hu: 'SZINTETIKUS indoklás.', uncertainty: 'low' }
  const fam = (o: Record<string, unknown>) => ({ x: { primary: { onet_soc: ['11-1111.00'], isco08: [] }, uncertainty: 'low', rationale_hu: 'SZINTETIKUS fő.', alternatives: [alt], ...o } })
  const bad: [string, Record<string, unknown>, RegExp][] = [
    ['rangsor', { alternatives: [{ ...alt, rank: 1 }] }, /rangsor\/pontszám\/súly nem megengedett/],
    ['pontszám a családon', { score: 0.9 }, /rangsor\/pontszám\/súly nem megengedett/],
    ['ismeretlen mező', { alternatives: [{ ...alt, megjegyzes: 'x' }] }, /ismeretlen mező: megjegyzes/],
    ['hibás kód', { alternatives: [{ ...alt, code: '33-333' }] }, /érvénytelen onet_soc kód/],
    ['ismeretlen rendszer', { alternatives: [{ ...alt, system: 'esco' }] }, /onet_soc \| isco08/],
    ['indoklás', { alternatives: [{ ...alt, rationale_hu: ' ' }] }, /indoklás kötelező/],
    ['bizonytalanság', { alternatives: [{ ...alt, uncertainty: 'nagyon' }] }, /low \| medium \| high/],
    ['ismétlés', { alternatives: [alt, alt] }, /ismétlődő alternatíva/],
    ['fő = alternatíva', { alternatives: [{ ...alt, code: '11-1111.00' }] }, /fő jelölt nem lehet egyben alternatíva/],
    ['not_assessed + alternatíva', { alternatives_status: 'not_assessed' }, /not_assessed állapotban/],
    ['nincs fő jelölt', { primary: { onet_soc: [], isco08: [] } }, /legalább egy O\*NET-SOC vagy ISCO-08 fő jelölt/],
    ['fő indoklás hiányzik', { rationale_hu: undefined }, /indoklás kötelező/],
  ]
  for (const [name, o, re] of bad) {
    assert.throws(() => normalizeCrosswalk(fam(o)), (e: any) => e instanceof MappingError && e.code === 'CROSSWALK_SCHEMA' && e.errors.some((m: string) => re.test(m)), name)
  }
  // a pipeline a hibás megfeleltetéssel nem fut tovább
  assert.throws(() => run({ crosswalk: fam({ alternatives: [{ ...alt, rank: 1 }] }) }), (e: any) => e instanceof PipelineError && e.code === 'CROSSWALK_SCHEMA')
  // csomagszintű kapu: nem kanonikus sorrend, hiányzó család, ismétlés, import-séma (rangsormező)
  const { data } = run()
  const d1 = structuredClone(data); mapOf(d1, 'admin-strukturalt').alternatives.reverse()
  assert.ok(validateMappingSection(d1).some((m: string) => /nem kanonikus/.test(m)))
  const d2 = structuredClone(data); d2.job_family_occupation_mapping.pop()
  assert.ok(validateMappingSection(d2).some((m: string) => /hiányzik a\(z\) ugyfel-informacios/.test(m)))
  const d3 = structuredClone(data); d3.job_family_occupation_mapping.push(structuredClone(d3.job_family_occupation_mapping[0]))
  assert.ok(validateMappingSection(d3).some((m: string) => /duplikált/.test(m)))
  const d4 = structuredClone(data); mapOf(d4, 'admin-strukturalt').alternatives[0].rank = 1
  assert.ok(validateSchema(d4).some((m: string) => /ismeretlen mező: rank/.test(m)))
  const d5 = structuredClone(data); mapOf(d5, 'ugyfel-informacios').basis = 'crosswalk_file'
  assert.ok(validateMappingSection(d5).some((m: string) => /no_crosswalk ⇔ üres fő jelölt/.test(m)))
})

test('régi alak és v0.5 forráskövetés: alternatívák „nem értékelt”, magas bizonytalanság, nem kitalált jelöltek', () => {
  const n = normalizeCrosswalk({ x: ['22-2222.00', '11-1111.00'] }, { basis: 'v05_source_occupation_codes' }).families.x
  assert.deepEqual(n.primary, { onet_soc: ['11-1111.00', '22-2222.00'], isco08: [] }); assert.equal(n.alternatives_status, 'not_assessed'); assert.deepEqual(n.alternatives, [])
  assert.equal(n.uncertainty, 'high'); assert.match(n.rationale_hu, /v0\.5 csomag forráskövetéséből/)
  assert.deepEqual(mappingSection(['y'], {})[0].basis, 'no_crosswalk')
})

test('szakértői felület: a forrásérték mellett a fő jelölt és az alternatívák (CSV, F9 tétel, validációs export); megfeleltetés nélkül változatlan', () => {
  const { data, report } = run()
  const cls = (c: string) => Object.entries(report.categories).find(([, v]) => (v as string[]).includes(c))?.[0]
  const items = itemsFromPackage(data, VKMM_SUB_DIMENSIONS, cls)
  const [head, ...rows] = validationRows(data, VKMM_SUB_DIMENSIONS, cls)
  const it = items.find((i: any) => i.job_family_slug === 'admin-strukturalt' && i.sub_dimension_code === 'env_noise')
  const sv = JSON.parse(it.source_value)
  assert.deepEqual(Object.keys(sv.forrasertek).sort(), ['11-1111.00', '22-2222.00'])
  assert.deepEqual(sv.megfeleltetes.alternativ_jeloltek.map((a: any) => a.kod), ['4132', '33-3333.00', '44-4444.00'])
  assert.ok(sv.megfeleltetes.alternativ_jeloltek.every((a: any) => a.indoklas && ['alacsony', 'közepes', 'magas'].includes(a.bizonytalansag)))
  assert.deepEqual(sv.megfeleltetes.fo_jelolt, { isco08: ['4110'], onet_soc: ['11-1111.00', '22-2222.00'] })
  const skill = items.find((i: any) => i.item_type === 'skill'); assert.ok(JSON.parse(skill.source_value).megfeleltetes)
  // a tétel sor-ellenőrzője = az offline CSV-é (online és offline döntés ugyanarra a tételre mutat)
  const row = rows.find(r => r[head.indexOf('sor_id')] === it.item_key)!
  assert.equal(row[head.indexOf('sor_ellenorzo')], it.row_checksum); assert.deepEqual(row[head.indexOf('forras_ertek')], sv)
  // nincs rangsor/pontszám kifejezés a szakértői adatokban
  assert.doesNotMatch(JSON.stringify(sv), /rangsor|pontsz|score|rank/i)
  // validációs export (reference-validation-export): fő jelölt + alternatívák külön oszlopban
  const ex = buildRows(data); const eh = ex[0]
  const er = ex.find((r: any[]) => r[1] === 'admin-strukturalt' && r[2] === 'env_noise')!
  assert.equal(er[eh.indexOf('alternativ_jeloltek')].jeloltek.length, 3); assert.equal(er[eh.indexOf('fo_jelolt')].bizonytalansag, 'közepes')
  // megfeleltetés-szakasz nélkül (régi csomag): a forrásérték és a sor-ellenőrző változatlan
  const old = structuredClone(data); delete old.job_family_occupation_mapping
  const oi = itemsFromPackage(old, VKMM_SUB_DIMENSIONS, cls).find((i: any) => i.item_key === it.item_key)
  assert.deepEqual(JSON.parse(oi.source_value), sv.forrasertek)
  assert.equal(reviewSourceValue(5, undefined), 5)
})

// ─── végső forrásfeloldás ───────────────────────────────────────────────────────────────────────────────────────
function zip(files: Record<string, string>) {
  const parts: Buffer[] = [], cd: Buffer[] = []; let off = 0
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text)), nb = Buffer.from(name)
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(text.length, 22); lh.writeUInt16LE(nb.length, 26)
    parts.push(lh, nb, data)
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(text.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42)
    cd.push(ch, nb); off += 30 + nb.length + data.length
  }
  const cdb = Buffer.concat(cd), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(cd.length / 2, 8); e.writeUInt16LE(cd.length / 2, 10); e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(off, 16)
  return Buffer.concat([...parts, cdb, e])
}
function fixtureDir(o: { baseLicense?: string, prov?: Record<string, unknown> | null, crosswalk?: unknown } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'vk-f8-res-')), on = join(d, 'onet31'); mkdirSync(on)
  writeFileSync(join(on, 'Work Context.txt'), wcText); writeFileSync(join(on, 'Abilities.txt'), abText)
  const b = base(); b.dataset.sources = [{ source_id: 'onet', name: 'O*NET', version: '31.0', license: o.baseLicense ?? 'CC BY 4.0', url: 'https://www.onetcenter.org/' }]
  b.job_family_skills[0].provenance = { kind: 'unknown', source_id: 'onet', source_occupation_codes: ['11-1111.00'], validation_status: 'unvalidated' } as any
  b.job_family_env_profile[0].entries = []
  writeFileSync(join(d, 'v1.json'), JSON.stringify(b))
  const z = zip({ 'db_31_0_text/Work Context.txt': wcText, 'db_31_0_text/Abilities.txt': abText, 'db_31_0_text/Occupation Data.txt': 'x' })
  writeFileSync(join(d, 'db_31_0_text.zip'), z)
  const sha = createHash('sha256').update(z).digest('hex').toUpperCase()
  if (o.prov !== null) writeFileSync(join(d, 'db_31_0_text.provenance.json'), JSON.stringify({ version: '31.0', license: 'CC BY 4.0', url: 'https://www.onetcenter.org/dl_files/database/db_31_0_text.zip',
    attribution: 'O*NET 31.0 Database, USDOL/ETA. Used under CC BY 4.0.', sha256: sha, ...(o.prov ?? {}) }))
  if (o.crosswalk) writeFileSync(join(d, 'cw.json'), JSON.stringify(o.crosswalk))
  return { d, on, args: { base: join(d, 'v1.json'), onetDir: on, onetZip: join(d, 'db_31_0_text.zip'), crosswalk: o.crosswalk ? join(d, 'cw.json') : 'from-base', methodology, validateSchema } }
}

test('forrásfeloldás: READY csak igazolt forrásokkal (hash, O*NET-provenance, licenc, séma)', async () => {
  const f = fixtureDir()
  try {
    const r = await resolveSources(f.args)
    assert.equal(r.status, 'READY', resolveSummary(r)); assert.equal(r.exit, 0); assert.equal(r.synthetic, false)
    assert.deepEqual(r.checks.map((c: any) => c.id).sort(), ['crosswalk', 'license', 'onet_files', 'onet_provenance', 'onet_zip', 'v05'])
    assert.ok(r.checks.every((c: any) => c.status === 'OK'))
    assert.match(resolveSummary(r), /READY – minden forrás igazolt/)
    // a jelentés nem tartalmaz útvonalat (determinisztikus kimenet a csomag mellett)
    assert.ok(!JSON.stringify(r.checks).includes(f.d))
  } finally { rmSync(f.d, { recursive: true, force: true }) }
})

test('forrásfeloldás – BLOCKED/FAIL pontos, tulajdonosnak érthető okkal (nincs hamis PASS)', async () => {
  const empty = await resolveSources({ methodology, validateSchema })
  assert.equal(empty.status, 'BLOCKED'); assert.equal(empty.exit, 3)
  assert.match(resolveSummary(empty), /Hiányzik a v0\.5 referenciacsomag.*Helyettesítő adat nem készül/)
  assert.match(resolveSummary(empty), /Hiányzik az O\*NET 31\.0 szöveges adatbázis\. Futtasd a runnert -FetchOnet/)
  const cases: [string, Parameters<typeof fixtureDir>[0], (a: any) => void, string, RegExp][] = [
    ['hash eltér', { prov: { sha256: 'AB'.repeat(32) } }, () => {}, 'FAIL', /SHA256-ja eltér a rögzített forráskövetéstől/],
    ['rossz verzió', { prov: { version: '30.0' } }, () => {}, 'BLOCKED', /verzió 30\.0 \(várt: 31\.0\)/],
    ['nem hivatalos URL', { prov: { url: 'http://mirror.example/db.zip' } }, () => {}, 'BLOCKED', /nem a hivatalos onetcenter\.org forrás/],
    ['licenc hiányzik', { baseLicense: ' ' }, () => {}, 'BLOCKED', /Licencjelölés hiányzik a v0\.5 forrás\(ok\)nál: onet/],
    ['v0.5 hiányzik', {}, a => { a.base = '/nincs/ilyen/v1.json' }, 'BLOCKED', /A v0\.5 referenciacsomag nem található/],
    ['O*NET fájl hiányzik', {}, a => { rmSync(join(a.onetDir, 'Abilities.txt')) }, 'BLOCKED', /hiányzik: Abilities\.txt/],
    ['hibás megfeleltetés', { crosswalk: { families: { x: { primary: { onet_soc: ['11-1111.00'] }, uncertainty: 'low', rationale_hu: 'teszt indoklás', alternatives: [{ system: 'onet_soc', code: '22-2222.00', rationale_hu: 'teszt indoklás', uncertainty: 'low', rank: 1 }] } } } },
      () => {}, 'BLOCKED', /megfeleltetés-fájl hibás.*rangsor/],
    ['--synthetic valódi bázissal', {}, a => { a.synthetic = true }, 'BLOCKED', /csak olyan bázissal használható, amelynek minden forrása szintetikus/],
  ]
  for (const [name, o, mut, st, re] of cases) {
    const f = fixtureDir(o)
    try { const a = { ...f.args }; mut(a); const r = await resolveSources(a); assert.equal(r.status, st, `${name}: ${resolveSummary(r)}`); assert.match(resolveSummary(r), re, name) }
    finally { rmSync(f.d, { recursive: true, force: true }) }
  }
  // kézi letöltés (nincs provenance): a hivatalos csomagnév igazolja a verziót, de rögzíti, hogy nincs forráskövetés
  const f = fixtureDir({ prov: null })
  try { const r = await resolveSources(f.args); assert.equal(r.status, 'READY'); assert.equal(r.checks.find((c: any) => c.id === 'onet_provenance').provenance_recorded, false) }
  finally { rmSync(f.d, { recursive: true, force: true }) }
})

test('forrásfeloldás CLI (a runner F8-belépési pontja): --resolve-sources forrás nélkül → kilépési kód 3 és „F8 forrásfeloldás: BLOCKED”', () => {
  const d = mkdtempSync(join(tmpdir(), 'vk-f8-cli-'))
  try {
    const r = spawnSync(process.execPath, ['scripts/vk-test-env/reference-pipeline-v06.mjs', '--resolve-sources', `--report=${join(d, 'r.json')}`], { encoding: 'utf8' })
    assert.equal(r.status, 3, r.stderr); assert.match(r.stdout, /F8 forrásfeloldás: BLOCKED – Hiányzik a v0\.5 referenciacsomag/)
    assert.equal(JSON.parse(readFileSync(join(d, 'r.json'), 'utf8')).status, 'BLOCKED')
    // a normál pipeline-futás is megáll (csomag nem készül), nem hamis PASS
    const p = spawnSync(process.execPath, ['scripts/vk-test-env/reference-pipeline-v06.mjs', '--base=/nincs.json', '--onet-dir=/nincs', '--crosswalk=from-base', '--version=0.6.0', '--date=2026-12-28', `--out=${join(d, 'out')}`], { encoding: 'utf8' })
    assert.equal(p.status, 3); assert.match(p.stdout, /F8 forrásfeloldás: BLOCKED/)
    assert.throws(() => readFileSync(join(d, 'out', 'vk-reference-data-v0.6.0.json')))
  } finally { rmSync(d, { recursive: true, force: true }) }
})

// ─── v0.5 → v0.6 lefedettség ────────────────────────────────────────────────────────────────────────────────────
test('lefedettség v0.5 → v0.6: determinisztikus, átmenetek, értékvesztés-figyelmeztetés, egyértelmű SZINTETIKUS jelölés', () => {
  const v05 = base(); v05.dataset.sources = [{ source_id: 'synthetic', name: 'S', version: '0', license: 'szintetikus', url: 'https://example.test' }]
  v05.job_family_env_profile[0].entries = [
    { sub_dimension_code: 'env_noise', status: 'unknown', provenance: { kind: 'unknown', validation_status: 'unvalidated' } },
    { sub_dimension_code: 'env_light', status: 'value', typical_ordinal: 3, provenance: { kind: 'professional_inference', source_id: 'synthetic', validation_status: 'expert_validated' } }] as any
  v05.job_family_skills[0].provenance = { kind: 'unknown', source_id: 'synthetic', validation_status: 'unvalidated' } as any
  const { data: v06 } = buildV06({ base: v05, methodology, mapping: srcMapping, subDims: VKMM_SUB_DIMENSIONS, tables: tables(), crosswalk: cw(), synthetic: true, version: '0.6.0', date: '2026-12-28', onetVersion: '31.0' })
  const c = compareCoverage(v05, v06, srcMapping, VKMM_SUB_DIMENSIONS, { files: { v05: { name: 'v1.json', sha256: 'a'.repeat(64) }, v06: { name: 'v06.json', sha256: 'b'.repeat(64) } } })
  assert.equal(c.synthetic, true); assert.equal(c.real_reference_data, false); assert.match(c.status_hu, /^SZINTETIKUS/)
  assert.equal(c.totals.v05.entries, 2); assert.equal(c.totals.v05.value, 1)
  assert.equal(c.transitions.unknown_to_value, 1); assert.equal(c.transitions.value_kept, 1); assert.equal(c.transitions.value_to_unknown, 0); assert.equal(c.transitions.removed, 0)
  assert.equal(c.occupation_mapping.alternatives_total, 3); assert.equal(c.validation_status.v06.expert_validated, 1)
  assert.equal(canonical(c), canonical(compareCoverage(v05, v06, srcMapping, VKMM_SUB_DIMENSIONS, { files: { v05: { name: 'v1.json', sha256: 'a'.repeat(64) }, v06: { name: 'v06.json', sha256: 'b'.repeat(64) } } })))
  const md = renderCompare(c, srcMapping, VKMM_SUB_DIMENSIONS)
  assert.match(md, /^# Referenciaadat-lefedettség v0\.5 → v0\.6 \(SZINTETIKUS\)/); assert.match(md, /NEM VALÓDI REFERENCIAADAT/)
  // értékvesztés és eltűnt bejegyzés: figyelmeztetés, nem csendes
  const bad = structuredClone(v06); const fam = bad.job_family_env_profile.find((f: any) => f.job_family_slug === 'admin-strukturalt')
  fam.entries = fam.entries.filter((e: any) => e.sub_dimension_code !== 'env_light')
  const w = compareCoverage(v05, bad, srcMapping, VKMM_SUB_DIMENSIONS)
  assert.equal(w.transitions.removed, 1); assert.ok(w.warnings.some((x: string) => /eltűnt bejegyzés: admin-strukturalt\|env_light/.test(x)))
  // valódi-jellegű (nyílt licencű, nem SZINTETIKUS) csomag nem kap szintetikus jelölést
  const real = structuredClone(v06); real.dataset.methodology_ref = 'VK-REF-METHOD v0.6-draft'; real.dataset.sources = [{ source_id: 'onet', name: 'O*NET', version: 'O*NET 31.0', license: 'CC BY 4.0', url: 'https://www.onetcenter.org/' }]
  assert.equal(isSynthetic(real), false); assert.equal(isSynthetic(v06), true)
})
