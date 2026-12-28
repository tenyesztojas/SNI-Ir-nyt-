// F17 Karrieriránytű 2.0 + F18 lehetőségfeltárás – unit és forrásszintű invariánsok.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildCompassFamilyView, parseCompareSlugs, summarizePreferences, resultForFamily, describePreference, groupByDiscoveryBasis } from '../../lib/vedett-karrier/discovery/compass.ts'
import { runCareerDiscovery } from '../../lib/vedett-karrier/discovery/engine.ts'
import {
  parseOpportunityFilters, searchOpportunities, filtersToSearch, freshnessOf, missingInfoOf, clarifyingQuestionsOf,
  parseCompareIds, comparisonRows, normalizeHu, hasActiveFilters, type OpportunityCatalogItem, type PublicEnvValue,
} from '../../lib/vedett-karrier/discovery/opportunity-search.ts'
import { parsePlanStep, swapTarget, suggestPlanSteps, PLAN_STATUSES } from '../../lib/vedett-karrier/discovery/plan.ts'
import { VKMM_SUB_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'
import type { JobFamilyRow, SkillRow, UserSkillRow, CareerInterestRow } from '../../lib/vedett-karrier/types/discovery.ts'
import type { SavedDimensionRow } from '../../lib/vedett-karrier/profile/types.ts'

const read = (p: string) => readFileSync(p, 'utf8')
/** kód és UI-szöveg megjegyzések nélkül (a megjegyzések a tiltott fogalmakat tagadó formában említik) */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')

const fam = (slug: string, order: number, core: string[], trainable: string[], extra: Partial<JobFamilyRow> = {}): JobFamilyRow => ({
  id: `id-${slug}`, slug, name_hu: `Család ${slug}`, description_hu: 'Leírás', task_pattern_summary: `Minta ${slug} egyedi feladatmintázat`,
  typical_tasks_json: ['Feladat 1', 'Feladat 2'], core_skills_json: core, trainable_skills_json: trainable,
  example_roles_json: ['Példa munkakör'], entry_threshold_description: 'Belépő szint', growth_paths_json: ['Továbblépés'],
  display_order: order, is_active: true, ...extra,
})
const skill = (code: string, trainable = true): SkillRow => ({ id: code, code, name_hu: `Képesség ${code}`, category: 'digital', is_trainable: trainable, display_order: 1, is_active: true })
const us = (code: string, enjoys = false): UserSkillRow => ({ id: code, user_id: 'u', skill_id: code, skill_code: code, skill_name_hu: `Képesség ${code}`, skill_category: 'digital', proficiency: 'basic', is_confident: true, enjoys_it: enjoys, experience_years: null, acquisition_note: null })
const dim = (code: string, extra: Partial<SavedDimensionRow> = {}): SavedDimensionRow => ({
  sub_dimension_code: code, importance_level: 'medium', is_unknown: false, unknown_reason: null, user_note: null,
  preferred_max_value: null, acceptable_max_value: null, preferred_min_value: null, acceptable_min_value: null,
  preferred_categories_json: null, acceptable_categories_json: null, preferred_boolean: null, acceptable_boolean_json: null,
  preferred_min_frequency: null, preferred_max_frequency: null, acceptable_min_frequency: null, acceptable_max_frequency: null, ...extra,
})

const families = [fam('a', 1, ['s1', 's2', 's3'], ['t1', 't2']), fam('b', 2, ['s1', 's4'], ['t1']), fam('c', 3, ['s2', 's3'], []), fam('d', 4, ['x'], [])]
const skills = ['s1', 's2', 's3', 's4', 't1', 'x'].map(c => skill(c)).concat([skill('t2', false)])
const userSkills = [us('s1', true), us('s2'), us('s3')]
const interests: CareerInterestRow[] = [{ id: 'i', user_id: 'u', job_family_id: 'id-d', job_family_slug: 'd', interest_level: 'interested', has_experience: false }]
const savedRows = [dim('env_noise', { preferred_max_value: 2, importance_level: 'high' }), dim('social_public_contact', { is_unknown: true, unknown_reason: 'depends' })]
const ctx = { families, skills, userSkills, savedRows, subDimensions: VKMM_SUB_DIMENSIONS }

describe('F17 – Karrieriránytű nézetmodell', () => {
  const out = runCareerDiscovery({ families, userSkills, careerInterests: interests })
  test('a felfedezés eredménye van; nézetmodell nem tartalmaz pontszám/rang mezőt', () => {
    assert.equal(out.hasEnoughData, true)
    const v = buildCompassFamilyView(out.results.find(r => r.jobFamily.slug === 'a')!, ctx)
    assert.doesNotMatch(JSON.stringify(v), /"(score|rank|percent|percentage|suitability|match_score|fit)"\s*:/i)
  })
  test('erősségek = saját válasz; fejleszthető = tanulható és még nem jelölt (a nem tanulható kimarad); kapcsolódó ≠ hiány', () => {
    const v = buildCompassFamilyView(out.results.find(r => r.jobFamily.slug === 'a')!, ctx)
    assert.deepEqual(v.strengths.map(s => s.code).sort(), ['s1', 's2', 's3'])
    assert.ok(v.strengths.every(s => s.provenance === 'own'))
    assert.equal(v.strengths.find(s => s.code === 's1')?.enjoys, true)
    assert.deepEqual(v.developable.map(s => s.code), ['t1'])
    assert.equal(v.skillProvenance, 'preliminary', 'átmeneti (nem validált) képességforrás → előzetes')
    assert.ok(!v.related.some(r => v.developable.some(d => d.code === r.code)))
  })
  test('validált job_family_skills → dokumentált (reference) eredet', () => {
    const r = resultForFamily(families[0], { userSkills, careerInterests: [], familySkillSets: { a: { core: ['s1'], trainable: ['t1'], source: 'job_family_skills' } } })
    assert.equal(buildCompassFamilyView(r, { ...ctx, familySkillSets: { a: { core: ['s1'], trainable: ['t1'], source: 'job_family_skills' } } }).skillProvenance, 'reference')
  })
  test('környezet: nem validált referencia → előzetes; az ismeretlen nem kerül a „nehéz” közé; kérdések a nehézségekből és a saját bizonytalan válaszokból', () => {
    const r = { ...out.results.find(x => x.jobFamily.slug === 'a')!, envComparison: { fits: ['env_noise'], mayBeHard: ['time_shift_work'], unknown: ['env_light', 'env_crowding'], unvalidated: ['env_noise'], referenceCoverage: { withReference: 2, total: 50 } } }
    const v = buildCompassFamilyView(r, ctx)
    assert.equal(v.environment?.provenance, 'preliminary')
    assert.equal(v.environment?.unknownCount, 2)
    assert.ok(!v.environment!.mayBeHard.includes('Megvilágítás'))
    assert.ok(v.uncertain.some(u => /nem jelent nehézséget/.test(u)))
    assert.ok(v.uncertain.some(u => /nem számoljuk nehézségnek/.test(u)))
    const shift = VKMM_SUB_DIMENSIONS.find(s => s.code === 'time_shift_work')!.employer_question_hu
    const pub = VKMM_SUB_DIMENSIONS.find(s => s.code === 'social_public_contact')!.employer_question_hu
    assert.deepEqual(v.questions.slice(0, 2), [shift, pub])
  })
  test('alternatívák: példamunkakör (előzetes) + legalább 2 közös saját képességű család (következtetés), rögzített sorrend', () => {
    const v = buildCompassFamilyView(out.results.find(r => r.jobFamily.slug === 'a')!, ctx)
    assert.ok(v.alternatives.some(a => a.kind === 'role' && a.provenance === 'preliminary'))
    const fams = v.alternatives.filter(a => a.kind === 'family')
    assert.deepEqual(fams.map(f => f.slug), ['c'])
    assert.equal(fams[0].provenance, 'inference')
  })
  test('nincs elhelyezkedési ígéret, minősítés vagy diagnózis a szövegekben', () => {
    const src = ['lib/vedett-karrier/discovery/compass.ts', 'lib/vedett-karrier/discovery/plan.ts', 'components/vedett-karrier/discovery/CompassFamilyCard.tsx', 'app/vedett-karrier/karrieriranytu/page.tsx',
      'app/vedett-karrier/karrieriranytu/osszehasonlitas/page.tsx', 'app/vedett-karrier/karrieriranytu/fejlodesi-terv/page.tsx'].map(code).join('\n')
    assert.doesNotMatch(src, /garantál|biztosan elhelyezked|alkalmatlan vagy|hiányosságod|diagnózis|legjobb találat|pontszám/i)
    assert.doesNotMatch(src, /\d+\s*%/)
  })
  test('összehasonlítás: 2–3 ismert, ismétlés nélküli slug', () => {
    const known = new Set(['a', 'b', 'c', 'd'])
    assert.deepEqual(parseCompareSlugs(['a', 'a', 'zz', 'b'], known), ['a', 'b'])
    assert.deepEqual(parseCompareSlugs('a,b,c,d', known), ['a', 'b', 'c'])
    assert.deepEqual(parseCompareSlugs(undefined, known), [])
  })
  test('preferencia-összefoglaló: fontos elöl, bizonytalan a végén, emberi nyelven', () => {
    const p = summarizePreferences(savedRows, VKMM_SUB_DIMENSIONS)
    assert.equal(p[0].code, 'env_noise'); assert.equal(p[0].important, true); assert.match(p[0].text, /legfeljebb/)
    assert.equal(p.at(-1)!.text, 'helyzettől függ')
    const loc = VKMM_SUB_DIMENSIONS.find(s => s.code === 'location_type')!
    assert.equal(describePreference(loc, dim('location_type', { preferred_categories_json: ['remote'] })), 'Teljes távmunka')
  })
  test('felfedezési nézetek: érdeklődés és képesség alapján külön szűrhető', () => {
    const g = groupByDiscoveryBasis(out.results)
    assert.ok(g.byInterest.every(r => r.reason_codes.includes('interest_match')))
    assert.ok(g.bySkills.every(r => r.reason_codes.includes('has_skills')))
  })
})

const env = (code: string, v: Partial<PublicEnvValue>): PublicEnvValue => ({ sub_dimension_code: code, ordinal_value: null, categorical_value: null, boolean_value: null, frequency_value: null, data_source: 'SELF_REPORTED', public_context_note: null, last_reviewed_at: null, updated_at: '2026-12-01T00:00:00Z', ...v })
const opp = (id: string, extra: Partial<OpportunityCatalogItem> = {}): OpportunityCatalogItem => ({
  id, title: `Lehetőség ${id}`, description: 'Leírás', requirements: null, applicationMethod: 'EXTERNAL_URL', validFrom: null, validUntil: null,
  createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  role: { id: `r${id}`, title: 'Munkakör', familySlug: 'a', familyName: 'Adatrögzítés', employmentType: 'part_time', summary: null, updatedAt: '2026-12-01T00:00:00Z', publishedAt: null },
  env: {}, unknowns: {}, ...extra,
})

describe('F18 – keresés és szűrés', () => {
  const A = opp('11111111-1111-4111-8111-111111111111', { title: 'Csendes adatrögzítő', createdAt: '2026-12-03T00:00:00Z', env: { location_type: env('location_type', { categorical_value: 'remote' }), env_noise: env('env_noise', { ordinal_value: 1 }), time_schedule_type: env('time_schedule_type', { categorical_value: 'flex' }) } })
  const B = opp('22222222-2222-4222-8222-222222222222', { title: 'Raktári összekészítő', createdAt: '2026-12-02T00:00:00Z', role: { ...opp('x').role!, employmentType: 'full_time', familySlug: 'b' }, env: { location_type: env('location_type', { categorical_value: 'on_site' }), env_noise: env('env_noise', { ordinal_value: 4 }) } })
  const C = opp('33333333-3333-4333-8333-333333333333', { title: 'Irodai asszisztens', createdAt: '2026-12-01T00:00:00Z', role: { ...opp('x').role!, employmentType: null }, env: {}, unknowns: { env_noise: 'dont_know' } })
  const all = [C, B, A]

  test('ismeretlen ≠ nem felel meg: a hiányzó adatú lehetőség külön csoportban marad, a hiányzó szempont megnevezésével', () => {
    const r = searchOpportunities(all, parseOpportunityFilters({ kornyezet: 'csendes' }))
    assert.deepEqual(r.matching.map(i => i.title), ['Csendes adatrögzítő'])
    assert.deepEqual(r.partlyUnknown.map(p => p.item.title), ['Irodai asszisztens'])
    assert.deepEqual(r.partlyUnknown[0].missing, ['Többnyire csendes munkahely'])
    assert.equal(r.excludedCount, 1)
  })
  test('összetett szűrés: hely + távmunka + részmunkaidő + munkarend', () => {
    const r = searchOpportunities(all, parseOpportunityFilters({ tavmunka: '1', reszmunkaido: '1', munkarend: 'flex' }))
    assert.deepEqual(r.matching.map(i => i.title), ['Csendes adatrögzítő'])
    assert.deepEqual(r.partlyUnknown.map(p => p.item.title), ['Irodai asszisztens'])
    const h = searchOpportunities(all, parseOpportunityFilters({ hely: ['on_site', 'office'] }))
    assert.deepEqual(h.matching.map(i => i.title), ['Raktári összekészítő'])
  })
  test('szöveges keresés ékezet- és kisbetű-független', () => {
    assert.equal(normalizeHu('ÖSSZEKÉSZÍTŐ'), 'osszekeszito')
    assert.deepEqual(searchOpportunities(all, parseOpportunityFilters({ q: 'osszekeszito' })).matching.map(i => i.title), ['Raktári összekészítő'])
  })
  test('sorrend: a felhasználó választja (feltöltés / cím / határidő), nincs pontszám-alapú rangsor', () => {
    assert.deepEqual(searchOpportunities(all, parseOpportunityFilters({})).matching.map(i => i.title), ['Csendes adatrögzítő', 'Raktári összekészítő', 'Irodai asszisztens'])
    assert.deepEqual(searchOpportunities(all, parseOpportunityFilters({ rendezes: 'cim' })).matching.map(i => i.title), ['Csendes adatrögzítő', 'Irodai asszisztens', 'Raktári összekészítő'])
    const src = read('lib/vedett-karrier/discovery/opportunity-search.ts')
    assert.doesNotMatch(src, /\bscore\s*[:=]|\brank(ing)?\s*[:=]/i)
  })
  test('ismeretlen paraméterek kiesnek; a szűrők visszaalakíthatók URL-lé', () => {
    const f = parseOpportunityFilters({ hely: ['remote', '<script>'], kornyezet: 'nincs-ilyen', rendezes: 'pontszam', tavmunka: '1', q: 'x'.repeat(300) })
    assert.deepEqual(f.locations, ['remote']); assert.deepEqual(f.conditions, []); assert.equal(f.sort, 'uj'); assert.equal(f.q.length, 100)
    assert.deepEqual(parseOpportunityFilters(Object.fromEntries(new URLSearchParams(filtersToSearch(f).slice(1)).entries())).locations, ['remote'])
    assert.equal(hasActiveFilters(parseOpportunityFilters({})), false)
  })
  test('adat aktualitása: a legutóbbi módosítás a lehetőség, munkakör és környezeti értékek közül; régi adat jelölése', () => {
    const f = freshnessOf({ ...A, env: { ...A.env, env_noise: env('env_noise', { ordinal_value: 1, updated_at: '2026-12-20T00:00:00Z', last_reviewed_at: '2026-12-21T00:00:00Z' }) } }, new Date('2026-12-28T00:00:00Z'))
    assert.equal(f.lastUpdated, '2026-12-20T00:00:00Z'); assert.equal(f.lastReviewed, '2026-12-21T00:00:00Z'); assert.equal(f.stale, false)
    assert.equal(freshnessOf(A, new Date('2027-12-28T00:00:00Z')).stale, true)
  })
  test('hiányzó információ: munkáltatói jelölés és „nincs adat” külön; kérdések a hiányzó kulcskörülményekről', () => {
    const m = missingInfoOf(C, VKMM_SUB_DIMENSIONS)
    assert.deepEqual(m.employerMarked.map(x => x.code), ['env_noise'])
    assert.equal(m.withValue, 0); assert.equal(m.noData.length + m.employerMarked.length, m.total)
    const q = clarifyingQuestionsOf(C, VKMM_SUB_DIMENSIONS)
    assert.ok(q.length > 0 && q.length <= 6)
    assert.ok(q.includes(VKMM_SUB_DIMENSIONS.find(s => s.code === 'location_type')!.employer_question_hu))
  })
  test('lehetőség-összehasonlítás: 2–3 UUID; cellák: érték / munkáltatói jelölés / nincs adat', () => {
    assert.deepEqual(parseCompareIds([A.id, A.id, 'nem-uuid', B.id, C.id, '44444444-4444-4444-8444-444444444444']), [A.id, B.id, C.id])
    const rows = comparisonRows([A, C], VKMM_SUB_DIMENSIONS)
    const noise = rows.find(r => r.code === 'env_noise')!
    assert.equal(noise.cells[0].kind, 'value'); assert.equal(noise.cells[1].kind, 'employer_unknown')
    assert.ok(rows.some(r => r.cells.some(c => c.kind === 'none' && c.text === 'Nincs adat')))
  })
})

describe('F17 – fejlődési terv validáció', () => {
  const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }
  test('kötelező rövid cím, opcionális megjegyzés/munkatípus, érvényes állapot', () => {
    assert.equal(parsePlanStep(fd({ title: '   ' })).ok, false)
    assert.equal(parsePlanStep(fd({ title: 'x'.repeat(201) })).ok, false)
    const ok = parsePlanStep(fd({ title: ' Megnézek egy videót ', note: '', family: '', status: 'paused' }))
    assert.ok(ok.ok && ok.data.title === 'Megnézek egy videót' && ok.data.note === null && ok.data.family === null && ok.data.status === 'paused')
    assert.equal(parsePlanStep(fd({ title: 'a', status: 'kesz-100%' })).ok, false)
    assert.equal(parsePlanStep(fd({ title: 'a', family: "x'; drop table" })).ok, false)
    assert.deepEqual([...PLAN_STATUSES], ['planned', 'in_progress', 'done', 'paused'])
  })
  test('sorrendcsere a szomszéddal; szélen nincs csere', () => {
    const s = [{ id: 'a', position: 0 }, { id: 'b', position: 1 }, { id: 'c', position: 2 }]
    assert.deepEqual(swapTarget(s, 'b', 'up')!.map(x => x.id), ['b', 'a'])
    assert.equal(swapTarget(s, 'a', 'up'), null); assert.equal(swapTarget(s, 'c', 'down'), null)
  })
  test('javaslatok: kis, semleges lépések (legfeljebb 5)', () => {
    const s = suggestPlanSteps({ familyName: 'Adatrögzítés', developableSkillNames: ['Táblázatkezelés'], questions: ['?'] })
    assert.ok(s.length <= 5 && s.every(x => x.length < 120))
  })
})

describe('F17/F18 – forrásszintű biztonsági invariánsok', () => {
  const MIG = read('supabase/migrations/20261229000300_vedett_karrier_discovery_plan_saved.sql')
  test('migráció: RLS, tulajdonosi policyk, RESTRICTIVE hozzájárulási kapu, fióktörlés-kaszkád, visszavonási trigger', () => {
    for (const t of ['vk_development_steps', 'vk_saved_opportunities']) {
      assert.match(MIG, new RegExp(`ALTER TABLE public\\.${t} ENABLE ROW LEVEL SECURITY`))
      assert.match(MIG, new RegExp(`'${t}'`))
    }
    assert.match(MIG, /AS RESTRICTIVE FOR ALL/)
    assert.equal((MIG.match(/REFERENCES auth\.users\(id\) ON DELETE CASCADE/g) ?? []).length, 2)
    assert.match(MIG, /AFTER INSERT ON public\.vk_legal_events[\s\S]*personalization_consent_withdrawn/)
    assert.doesNotMatch(MIG, /FUNCTION public\.vk_withdraw_personalization/)
    assert.doesNotMatch(MIG, /TO\s+anon[^;]*(INSERT|UPDATE|DELETE)|GRANT[^;]*(INSERT|UPDATE|DELETE)[^;]*TO[^;]*anon/i)
  })
  test('a személyes oldalak szerveroldali kaput használnak', () => {
    for (const f of ['app/vedett-karrier/karrieriranytu/page.tsx', 'app/vedett-karrier/karrieriranytu/osszehasonlitas/page.tsx', 'app/vedett-karrier/karrieriranytu/fejlodesi-terv/page.tsx', 'app/vedett-karrier/karrieriranytu/mentett-lehetosegek/page.tsx']) {
      const s = read(f)
      assert.match(s, /redirect\('\/belepes\?next=/, f)
      assert.match(s, /await requireKarrierPersonalization\(user\.id/, f)
    }
    const actions = read('lib/vedett-karrier/discovery/actions.ts')
    assert.match(actions, /isKarrierPersonalizationActive\(user\.id\)/)
    assert.doesNotMatch(actions, /service_role|SERVICE_ROLE|createAdminClient/)
  })
  test('a nyilvános lista publikus marad, nem kér belső munkáltatói megjegyzést, nincs ATS', () => {
    const list = read('app/vedett-karrier/lehetosegek/page.tsx')
    assert.ok(!list.includes('redirect('))
    for (const f of ['lib/vedett-karrier/discovery/opportunity-data.ts', 'app/vedett-karrier/lehetosegek/page.tsx', 'app/vedett-karrier/lehetosegek/[id]/page.tsx', 'app/vedett-karrier/lehetosegek/osszehasonlitas/page.tsx']) {
      assert.doesNotMatch(code(f), /employer_note|vk_get_own_job_role_env_notes/, f)
    }
    assert.match(read('lib/vedett-karrier/discovery/opportunity-data.ts'), /ENV_VALUE_PUBLIC_COLUMNS/)
    assert.doesNotMatch(code('app/vedett-karrier/lehetosegek/page.tsx') + code('app/vedett-karrier/lehetosegek/[id]/page.tsx'), /jelölt(pipeline|ek kezelése)|applicant|candidate/i)
  })
  test('a hozzájárulási kapu egyetlen RPC-vel dönt (a belépési feltételeket is magában foglalja), kérésen belül cache-elve', () => {
    const c = read('lib/vedett-karrier/legal/consent.ts')
    assert.match(c, /export const isKarrierPersonalizationActive = cache\(/)
    assert.match(c, /rpc\('vk_personalization_active'/)
  })
})
