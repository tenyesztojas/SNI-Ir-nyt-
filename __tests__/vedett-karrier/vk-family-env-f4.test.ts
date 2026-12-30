/**
 * F3/F4 – Karrieriránytű: tényleges VKMM környezeti összevetés, egyetlen képességforrás,
 * referenciaadat-validátor. Hálózat és adatbázis nélkül.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compareFamilyEnvironment } from '../../lib/vedett-karrier/discovery/family-env.ts'
import { runCareerDiscovery, resolveFamilySkills } from '../../lib/vedett-karrier/discovery/engine.ts'
import { buildFamilySkillSets } from '../../lib/vedett-karrier/discovery/engine.ts'
import { computeCompatibility } from '../../lib/vedett-karrier/compatibility/engine.ts'
import { VKMM_SUB_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'
// @ts-ignore – .mjs
import { validateSchema, validateContent } from '../../scripts/vk-test-env/import-reference-data.mjs'

const SUBS = VKMM_SUB_DIMENSIONS
const row = (code: string, o: Record<string, unknown> = {}) => ({
  sub_dimension_code: code, importance_level: 'medium', is_unknown: false, user_note: null,
  preferred_max_value: null, acceptable_max_value: null, preferred_min_value: null, acceptable_min_value: null,
  preferred_categories_json: null, acceptable_categories_json: null, preferred_boolean: null, acceptable_boolean_json: null,
  preferred_min_frequency: null, preferred_max_frequency: null, acceptable_min_frequency: null, acceptable_max_frequency: null, ...o,
}) as any
const QUIET = row('env_noise', { preferred_max_value: 2, acceptable_max_value: 3 })
const val = (code: string, o: Record<string, unknown>, vs = 'internally_reviewed') =>
  ({ sub_dimension_code: code, status: 'value', ...o, provenance: { kind: 'source_transformed', validation_status: vs } })

describe('Környezeti összevetés (munkakörcsalád)', () => {
  it('több referenciaadat önmagában nem javítja az egyezést', () => {
    const one = compareFamilyEnvironment([QUIET], [val('env_noise', { typical_ordinal: 2 })], SUBS)
    const many = compareFamilyEnvironment([QUIET], [val('env_noise', { typical_ordinal: 2 }),
      ...SUBS.filter(s => s.value_type === 'ordinal' && s.code !== 'env_noise').slice(0, 15).map(s => val(s.code, { typical_ordinal: 3 }))], SUBS)
    assert.deepEqual(one.fits, ['env_noise'])
    assert.deepEqual(many.fits, ['env_noise'])          // preferencia nélküli aldimenzió nem lesz egyezés
    assert.ok(many.referenceCoverage.withReference > one.referenceCoverage.withReference) // a lefedettség külön nő
  })
  it('hiányzó környezeti érték (nincs bejegyzés vagy "unknown") → ismeretlen, nem egyezés és nem 0', () => {
    const r = compareFamilyEnvironment([QUIET], [{ sub_dimension_code: 'env_noise', status: 'unknown' }], SUBS)
    assert.ok(r.unknown.includes('env_noise')); assert.equal(r.fits.length, 0); assert.equal(r.referenceCoverage.withReference, 0)
    const z = compareFamilyEnvironment([QUIET], [val('env_noise', { typical_ordinal: 0 as any, status: 'unknown' })], SUBS)
    assert.ok(z.unknown.includes('env_noise'))
  })
  it('hiányzó felhasználói preferencia → ismeretlen', () => {
    const r = compareFamilyEnvironment([], [val('env_noise', { typical_ordinal: 1 })], SUBS)
    assert.ok(r.unknown.includes('env_noise')); assert.equal(r.fits.length, 0)
  })
  it('eltérő összehasonlítási típusok a meglévő VKMM-kezelőkkel (HI, SM, BP, FR)', () => {
    const saved = [QUIET,
      row('env_temperature', { preferred_categories_json: ['comfortable'], acceptable_categories_json: ['comfortable'] }),
      row('time_shift_work', { preferred_boolean: false, acceptable_boolean_json: [false] }),
      row('comm_phone', { preferred_min_frequency: 'none', preferred_max_frequency: 'rare', acceptable_min_frequency: 'none', acceptable_max_frequency: 'rare' })]
    const hard = compareFamilyEnvironment(saved, [val('env_noise', { typical_ordinal: 5 }), val('env_temperature', { typical_category: 'cold' }),
      val('time_shift_work', { typical_boolean: true }), val('comm_phone', { typical_frequency: 'central' })], SUBS)
    for (const c of ['env_noise', 'env_temperature', 'time_shift_work', 'comm_phone']) assert.ok(hard.mayBeHard.includes(c), c)
    const fit = compareFamilyEnvironment(saved, [val('env_noise', { typical_ordinal: 1 }), val('env_temperature', { typical_category: 'comfortable' }),
      val('time_shift_work', { typical_boolean: false }), val('comm_phone', { typical_frequency: 'none' })], SUBS)
    for (const c of ['env_noise', 'env_temperature', 'time_shift_work', 'comm_phone']) assert.ok(fit.fits.includes(c), c)
  })
  it('nem validált referencia előzetes jelölést kap', () => {
    const r = compareFamilyEnvironment([QUIET], [val('env_noise', { typical_ordinal: 2 }, 'unvalidated')], SUBS)
    assert.deepEqual(r.unvalidated, ['env_noise'])
    assert.deepEqual(compareFamilyEnvironment([QUIET], [val('env_noise', { typical_ordinal: 2 })], SUBS).unvalidated, [])
  })
  it('konkrét munkakörnél a munkáltató adata számít, nem a családprofil', () => {
    const family = compareFamilyEnvironment([QUIET], [val('env_noise', { typical_ordinal: 1 })], SUBS)
    const employer = computeCompatibility([QUIET], [{ sub_dimension_code: 'env_noise', ordinal_value: 5, categorical_value: null, boolean_value: null,
      frequency_value: null, data_source: 'CONFIRMED' } as any], SUBS).find(r => r.subDimensionCode === 'env_noise')!
    assert.ok(family.fits.includes('env_noise'))
    assert.equal(employer.status, 'LOAD_POINT')
    assert.doesNotMatch(readFileSync('app/vedett-karrier/kompatibilitas/[jobRoleId]/page.tsx', 'utf8'), /job_family_env_profile|compareFamilyEnvironment/)
  })
  it('nincs összesített pontszám, a környezeti adat nem rangsorol', () => {
    const src = readFileSync('lib/vedett-karrier/discovery/engine.ts', 'utf8')
    assert.match(src, /0, \/\/ a környezeti adat mennyisége nem rangsorol/)
    assert.doesNotMatch(readFileSync('lib/vedett-karrier/discovery/family-env.ts', 'utf8'), /score|percent|weight/i)
  })
})

describe('Képességforrás (kettős beszámítás nélkül)', () => {
  const fam = (slug: string, core: string[], tr: string[] = []) => ({ id: slug, slug, name_hu: slug, description_hu: '', task_pattern_summary: slug.padEnd(25, '-'),
    typical_tasks_json: [], core_skills_json: core, trainable_skills_json: tr, example_roles_json: [], entry_threshold_description: '', growth_paths_json: [], display_order: 0, is_active: true }) as any
  it('jóváhagyott job_family_skills esetén kizárólag az a forrás', () => {
    const sets = buildFamilySkillSets([{ relevance: 'core', job_families: { slug: 'a' }, skills: { code: 'x' } },
      { relevance: 'core', job_families: { slug: 'a' }, skills: { code: 'x' } }, { relevance: 'trainable', job_families: { slug: 'a' }, skills: { code: 't' } }])
    const r = resolveFamilySkills(fam('a', ['json1', 'json2']), sets)
    assert.deepEqual(r, { core: ['x'], trainable: ['t'], source: 'job_family_skills' })
    assert.equal(resolveFamilySkills(fam('b', ['j']), sets).source, 'family_json_interim')
  })
  it('a felhasználó képességei családonként egyszer számítanak', () => {
    const families = [fam('a', ['x', 'y']), fam('b', ['x', 'y']), fam('c', ['x', 'y'])]
    const out = runCareerDiscovery({ families, userSkills: [{ skill_code: 'x' }, { skill_code: 'y' }] as any, careerInterests: [],
      familySkillSets: { a: { core: ['x', 'y'], trainable: [], source: 'job_family_skills' } } })
    const a = out.results.find(r => r.jobFamily.slug === 'a')!
    assert.deepEqual(a.matchedSkillCodes.sort(), ['x', 'y']); assert.equal(a.skillSource, 'job_family_skills')
  })
})

describe('Referenciaadat-validátor (séma + tartalom)', () => {
  const data = () => JSON.parse(readFileSync('supabase/tests/fixtures/vk-reference-synthetic.json', 'utf8'))
  const ref = { families: new Map([['admin-strukturalt', '1']]), skills: new Map([['data-entry', '1'], ['spreadsheet-basic', '2']]),
    subs: new Map([['env_noise', { code: 'env_noise', value_type: 'ordinal', ordinal_min: 1, ordinal_max: 5 }],
      ['env_temperature', { code: 'env_temperature', value_type: 'categorical', categorical_options: ['cold', 'comfortable', 'warm', 'variable'] }],
      ['env_light', { code: 'env_light', value_type: 'ordinal', ordinal_min: 1, ordinal_max: 5 }]]) }
  it('a szintetikus minta érvényes', () => { assert.deepEqual(validateSchema(data()), []); assert.deepEqual(validateContent(data(), ref), []) })
  it('sémahibák: hiányzó provenance, ismeretlen mező, rossz enum', () => {
    const d = data(); delete d.job_family_skills[0].provenance; d.job_family_skills[1].extra = 1; d.job_family_skills[1].relevance = 'must'
    const e = validateSchema(d).join('\n')
    assert.match(e, /hiányzó mező: provenance/); assert.match(e, /ismeretlen mező: extra/); assert.match(e, /nem megengedett érték/)
  })
  it('tartalmi hibák: idegen kulcs, duplikáció, tartomány, unknown értékkel, rossz típusmező', () => {
    const d = data()
    d.job_family_skills.push({ ...d.job_family_skills[0] }); d.job_family_skills[1].skill_code = 'nincs-ilyen'
    const en = d.job_family_env_profile[0].entries
    en[0].typical_ordinal = 7; en[1].typical_category = 'forro'; en[2].typical_ordinal = 3
    en.push({ sub_dimension_code: 'env_temperature', status: 'value', typical_ordinal: 2, provenance: { kind: 'unknown', validation_status: 'unvalidated' } })
    const e = validateContent(d, ref).join('\n')
    for (const p of [/duplikált kapcsolat/, /ismeretlen képesség/, /kívül esik/, /ismeretlen kategória/, /nem tartalmazhat értéket/, /duplikált aldimenzió/]) assert.match(e, p)
  })
})

describe('F4 lezárás – besorolás és megjelenítés', () => {
  const fam = (slug: string) => ({ id: slug, slug, name_hu: slug, description_hu: '', task_pattern_summary: slug.padEnd(25, '-'),
    typical_tasks_json: [], core_skills_json: [], trainable_skills_json: [], example_roles_json: [], entry_threshold_description: '', growth_paths_json: [], display_order: 0, is_active: true }) as any
  const env = (fits: string[], unvalidated: string[], extra: Partial<Record<'mayBeHard' | 'unknown', string[]>> = {}) =>
    ({ fits, mayBeHard: extra.mayBeHard ?? [], unknown: extra.unknown ?? [], unvalidated, referenceCoverage: { withReference: fits.length, total: 51 } })
  const run = (e: Record<string, any>) => runCareerDiscovery({ families: ['a', 'b', 'c'].map(fam), userSkills: [], careerInterests: [{ job_family_slug: 'x', interest_level: 'interested' }] as any, familyEnvComparisons: e })
  it('a hiány és a „nehézséget jelenthet” nem zár ki (érdeklődés alapján megjelenik)', () => {
    const fams = ['a', 'b', 'c'].map(fam)
    const out = runCareerDiscovery({ families: fams, userSkills: [], careerInterests: fams.map(f => ({ job_family_slug: f.slug, interest_level: 'strong' })) as any,
      familyEnvComparisons: { a: env([], [], { mayBeHard: ['env_noise', 'env_light', 'env_crowding'], unknown: ['x'] }) } })
    assert.ok(out.results.some(r => r.jobFamily.slug === 'a'))
  })
  it('az adatlap mind a négy értéktípust közérthetően mutatja, a hiányt és az előzetes adatot jelölve', async () => {
    // W3/F31: az értékformázó tiszta modulba került (unit-tesztelhető) – a komponens és a modul együtt vizsgálandó
    const src = readFileSync('components/vedett-karrier/discovery/FamilyEnvProfileSection.tsx', 'utf8') + readFileSync('lib/vedett-karrier/discovery/family-env-summary.ts', 'utf8')
    for (const t of ["case 'ordinal'", "case 'categorical'", "case 'boolean'", "case 'frequency'", 'Jellemzően igen', 'még nincs adat', 'Előzetes', 'nem egy konkrét munkahelyé']) assert.ok(src.includes(t), t)
    assert.match(readFileSync('app/vedett-karrier/munkakorcsaladok/[slug]/page.tsx', 'utf8'), /<FamilyEnvProfileSection entries=/)
  })
})

describe('F4 végleges – a környezet tájékoztató, nem besorolási feltétel', () => {
  const fam = (slug: string, core: string[] = []) => ({ id: slug, slug, name_hu: slug, description_hu: '', task_pattern_summary: slug.padEnd(25, '-'),
    typical_tasks_json: [], core_skills_json: core, trainable_skills_json: [], example_roles_json: [], entry_threshold_description: '', growth_paths_json: [], display_order: 0, is_active: true }) as any
  const prefs = [QUIET, row('env_temperature', { preferred_categories_json: ['comfortable'], acceptable_categories_json: ['comfortable'] }),
    row('time_shift_work', { preferred_boolean: false, acceptable_boolean_json: [false] })]
  const ord = SUBS.filter(s => s.value_type === 'ordinal' && s.code !== 'env_noise')
  const known = (fits: number, extra: number, vs = 'internally_reviewed') => [
    val('env_noise', { typical_ordinal: 1 }, vs), val('env_temperature', { typical_category: 'comfortable' }, vs), val('time_shift_work', { typical_boolean: false }, vs),
  ].slice(0, fits).concat(ord.slice(0, extra).map(s => val(s.code, { typical_ordinal: 3 }, vs)))
  const families = ['a', 'b', 'c', 'd'].map(s => fam(s))
  const interests = families.map(f => ({ job_family_slug: f.slug, interest_level: 'interested' })) as any
  const discover = (envByFam: Record<string, any>, userSkills: any[] = [], ints = interests) => runCareerDiscovery({ families, userSkills, careerInterests: ints,
    familyEnvComparisons: Object.fromEntries(Object.entries(envByFam).map(([k, e]) => { const { results: _r, ...x } = compareFamilyEnvironment(prefs, e, SUBS); return [k, x] })) })
  const order = (o: ReturnType<typeof runCareerDiscovery>) => o.results.map(r => r.jobFamily.slug)

  it('2 ismert / 2 illeszkedő és 10 ismert / 3 illeszkedő: külön megjelenik, a besorolás azonos', () => {
    const two = compareFamilyEnvironment(prefs, known(2, 0), SUBS), ten = compareFamilyEnvironment(prefs, known(3, 7), SUBS)
    assert.deepEqual([two.fits.length, two.referenceCoverage.withReference, two.validatedReferences], [2, 2, 2])
    assert.deepEqual([ten.fits.length, ten.referenceCoverage.withReference, ten.validatedReferences], [3, 10, 10])
    const base = order(discover({}))
    assert.deepEqual(order(discover({ a: known(2, 0), b: known(3, 7) })), base)
    assert.deepEqual(order(discover({ b: known(2, 0), a: known(3, 7) })), base)
    assert.ok(discover({ a: known(3, 7) }).results.every(r => !r.reason_codes.includes('env_overlap')))
  })
  it('teljesen hiányzó környezeti profil: nem zár ki és nem ad előnyt', () => {
    const out = discover({ a: known(3, 7) })
    assert.deepEqual(order(out), order(discover({})))
    assert.equal(out.results.find(r => r.jobFamily.slug === 'b')!.envComparison, null)
  })
  it('kizárólag előzetes referencia: megjelenik, de nem validált lefedettség, és nem ajánl önmagában', () => {
    const pre = compareFamilyEnvironment(prefs, known(3, 2, 'unvalidated'), SUBS)
    assert.equal(pre.validatedReferences, 0); assert.equal(pre.unvalidated.length, 5)
    assert.equal(discover({ a: known(3, 2, 'unvalidated'), b: known(3, 2, 'unvalidated'), c: known(3, 2, 'unvalidated') }, [], []).hasEnoughData, false)
  })
  it('vegyes illeszkedés és nehézség külön csoportokban, a besorolás változatlan', () => {
    const mixed = [val('env_noise', { typical_ordinal: 5 }), val('env_temperature', { typical_category: 'comfortable' }), val('time_shift_work', { typical_boolean: true })]
    const r = compareFamilyEnvironment(prefs, mixed, SUBS)
    assert.deepEqual(r.fits, ['env_temperature']); assert.deepEqual(r.mayBeHard.sort(), ['env_noise', 'time_shift_work'])
    assert.deepEqual(order(discover({ a: mixed })), order(discover({})))
  })
  it('a képesség- és érdeklődésalapú működés változatlan', () => {
    const fams = [fam('s1', ['x', 'y']), fam('s2', ['x', 'y']), fam('s3', ['x', 'y']), fam('n', ['z'])]
    const out = runCareerDiscovery({ families: fams, userSkills: [{ skill_code: 'x' }, { skill_code: 'y' }] as any, careerInterests: [] })
    assert.deepEqual(out.results.map(r => r.jobFamily.slug).sort(), ['s1', 's2', 's3'])
    assert.ok(out.results.every(r => r.reason_codes.includes('has_skills')))
    const withEnv = runCareerDiscovery({ families: fams, userSkills: [{ skill_code: 'x' }, { skill_code: 'y' }] as any, careerInterests: [],
      familyEnvComparisons: { n: { fits: ['a', 'b', 'c', 'd'], mayBeHard: [], unknown: [], unvalidated: [], referenceCoverage: { withReference: 4, total: 51 }, validatedReferences: 4 } } })
    assert.deepEqual(withEnv.results.map(r => r.jobFamily.slug).sort(), ['s1', 's2', 's3'])
  })
})

describe('Képességleírás-import (validáció, adatbázis nélkül)', () => {
  it('ismeretlen kód, duplikáció, üres leírás és extra mező esetén biztonságosan leáll', async () => {
    // @ts-ignore – .mjs
    const { runSkillDescriptionImport } = await import('../../scripts/vk-test-env/import-reference-data.mjs')
    const { writeFileSync, mkdtempSync } = await import('node:fs'); const { join } = await import('node:path'); const { tmpdir } = await import('node:os')
    const f = join(mkdtempSync(join(tmpdir(), 'vkd-')), 'd.json')
    writeFileSync(f, JSON.stringify([{ skill_code: 'a', description_hu: 'ok' }, { skill_code: 'a', description_hu: '' }, { skill_code: 'x', description_hu: 'y', extra: 1 }]))
    const writes: string[] = []
    const client = { query: async (q: string) => { if (!/^select/i.test(q)) writes.push(q); return { rows: [{ code: 'a' }] } } }
    const r = await runSkillDescriptionImport({ file: f, apply: true, client })
    assert.equal(r.ok, false); assert.equal(writes.length, 0)
    const e = r.errors.join('\n')
    for (const p of [/duplikált képességkód/, /1–500 karakteres/, /ismeretlen képességkód: x/, /csak skill_code és description_hu/]) assert.match(e, p)
  })
})
