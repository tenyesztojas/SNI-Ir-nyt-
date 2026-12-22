// F10 – kompatibilitási motor szakmai tesztmátrixa: mind az 51 aldimenzió, mind az 5 összehasonlítási típus,
// határérték-, tulajdonság-alapú (determinisztikus álvéletlen), metamorf és regressziós tesztek.
// A profilok SZINTETIKUSAK és nem diagnózisalapúak: igényeket írnak le, nem állapotot.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeCompatibility, buildCompatibilitySummary } from '../../lib/vedett-karrier/compatibility/engine.ts'
import { explainAll, explainResult, categorize, CATEGORY_ORDER, CATEGORY_LABEL_HU } from '../../lib/vedett-karrier/compatibility/explain.ts'
import { compareFamilyEnvironment } from '../../lib/vedett-karrier/discovery/family-env.ts'
import { VKMM_SUB_DIMENSIONS as SUBS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'

type Row = Record<string, any>
const SEV: Record<string, number> = { STRONG_FIT: 0, ACCEPTABLE: 1, CLARIFY: 2, LOAD_POINT: 3 }
function rng(seed: number) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff } }
const pick = <T,>(r: () => number, a: T[]) => a[Math.floor(r() * a.length)]

function emptyPref(code: string, imp = 'medium'): Row {
  return { sub_dimension_code: code, importance_level: imp, is_unknown: false, user_note: null, preferred_max_value: null, acceptable_max_value: null,
    preferred_min_value: null, acceptable_min_value: null, preferred_categories_json: null, acceptable_categories_json: null, preferred_boolean: null,
    acceptable_boolean_json: null, preferred_min_frequency: null, preferred_max_frequency: null, acceptable_min_frequency: null, acceptable_max_frequency: null }
}
function randomPref(sub: any, r: () => number): Row {
  const p = emptyPref(sub.code, pick(r, ['low', 'medium', 'high', 'essential']))
  switch (sub.comparison_type) {
    case 'HIGHER_IS_MORE_DEMANDING': { const a = 1 + Math.floor(r() * 5); p.preferred_max_value = a; p.acceptable_max_value = Math.min(5, a + Math.floor(r() * 3)); break }
    case 'RANGE_PREFERENCE': { const v = [1, 2, 3, 4].map(() => 1 + Math.floor(r() * 5)).sort(); [p.acceptable_min_value, p.preferred_min_value, p.preferred_max_value, p.acceptable_max_value] = v; break }
    case 'SET_MEMBERSHIP': { const o = sub.categorical_options; p.preferred_categories_json = [pick(r, o)]; p.acceptable_categories_json = o.filter(() => r() < 0.5); break }
    case 'BOOLEAN_PREFERENCE': { p.preferred_boolean = pick(r, [true, false, null]); p.acceptable_boolean_json = pick(r, [[true], [false], [true, false], []]); break }
    case 'FREQUENCY_RANGE': { const o = sub.frequency_options; const i = Math.floor(r() * o.length), j = Math.min(o.length - 1, i + Math.floor(r() * 2));
      p.preferred_min_frequency = o[i]; p.preferred_max_frequency = o[j]; p.acceptable_min_frequency = o[Math.max(0, i - 1)]; p.acceptable_max_frequency = o[Math.min(o.length - 1, j + 1)]; break }
  }
  return p
}
function envRow(sub: any, v: any, src = 'SELF_REPORTED'): Row {
  return { id: `e-${sub.code}`, job_role_id: 'jr', sub_dimension_code: sub.code, data_source: src, employer_note: 'BELSŐ – nem kerülhet ki', public_context_note: null,
    last_reviewed_at: null, created_at: '', updated_at: '',
    ordinal_value: sub.value_type === 'ordinal' ? v : null, categorical_value: sub.value_type === 'categorical' ? v : null,
    boolean_value: sub.value_type === 'boolean' ? v : null, frequency_value: sub.value_type === 'frequency' ? v : null }
}
const domain = (sub: any): any[] => sub.value_type === 'ordinal' ? [1, 2, 3, 4, 5] : sub.value_type === 'categorical' ? sub.categorical_options
  : sub.value_type === 'boolean' ? [true, false] : sub.frequency_options
function randomEnv(r: () => number) { return SUBS.map(s => envRow(s, pick(r, domain(s)), pick(r, ['SELF_REPORTED', 'CONFIRMED']))) }
function randomProfile(r: () => number) { return SUBS.map(s => randomPref(s, r)) }

test('lefedettség: 51 aktív aldimenzió, mind az 5 összehasonlítási típus és 4 értéktípus szerepel', () => {
  assert.equal(SUBS.length, 51)
  assert.deepEqual([...new Set(SUBS.map(s => s.comparison_type))].sort(), ['BOOLEAN_PREFERENCE', 'FREQUENCY_RANGE', 'HIGHER_IS_MORE_DEMANDING', 'RANGE_PREFERENCE', 'SET_MEMBERSHIP'])
  assert.deepEqual([...new Set(SUBS.map(s => s.value_type))].sort(), ['boolean', 'categorical', 'frequency', 'ordinal'])
})

test('tulajdonság (300 véletlen profil × munkahely): érvényes státusz, típushoz illő magyarázat, nincs pontszám, nincs belső megjegyzés', () => {
  const r = rng(20261223)
  const prefix: Record<string, string> = { HIGHER_IS_MORE_DEMANDING: 'hi.', RANGE_PREFERENCE: 'rp.', SET_MEMBERSHIP: 'sm.', BOOLEAN_PREFERENCE: 'bp.', FREQUENCY_RANGE: 'fr.' }
  const byCode = new Map(SUBS.map(s => [s.code, s]))
  for (let i = 0; i < 300; i++) {
    const res = computeCompatibility(randomProfile(r) as any, randomEnv(r) as any, SUBS)
    assert.equal(res.length, 51)
    for (const x of res) {
      assert.ok(['STRONG_FIT', 'ACCEPTABLE', 'CLARIFY', 'LOAD_POINT', 'UNKNOWN'].includes(x.status))
      if (x.status !== 'UNKNOWN') assert.ok(x.explanationKey.startsWith(prefix[byCode.get(x.subDimensionCode)!.comparison_type]), x.explanationKey)
      assert.ok(!JSON.stringify(x).includes('BELSŐ'), 'employer_note kiszivárgott')
    }
    const sum = buildCompatibilitySummary(res) as any
    assert.equal(sum.total, 51); for (const k of ['score', 'percentage', 'rank', 'suitability', 'overall']) assert.equal(sum[k], undefined)
  }
})

test('metamorf: egy aldimenzió munkahelyi adatának eltávolítása csak azt az egyet érinti, és ott UNKNOWN (ismeretlen ≠ nehézség)', () => {
  const r = rng(7)
  for (let i = 0; i < 60; i++) {
    const prof = randomProfile(r), env = randomEnv(r), k = Math.floor(r() * 51)
    const a = computeCompatibility(prof as any, env as any, SUBS)
    const b = computeCompatibility(prof as any, env.filter((_, j) => j !== k) as any, SUBS)
    for (let j = 0; j < 51; j++) {
      if (j === k) { assert.equal(b[j].status, 'UNKNOWN'); assert.equal(categorize(b[j]), 'UNKNOWN_CONDITION') }
      else assert.deepEqual(b[j], a[j])
    }
  }
})

test('metamorf: ugyanazon munkahelyi adat kétszeri megadása nem okoz kettős hatást', () => {
  const r = rng(11)
  for (let i = 0; i < 40; i++) {
    const prof = randomProfile(r), env = randomEnv(r)
    assert.deepEqual(computeCompatibility(prof as any, [...env, ...env] as any, SUBS), computeCompatibility(prof as any, env as any, SUBS))
  }
})

test('metamorf: egy munkahelyi érték pontosítása csak az érintett megállapítást módosíthatja', () => {
  const r = rng(13)
  for (let i = 0; i < 60; i++) {
    const prof = randomProfile(r), env = randomEnv(r), k = Math.floor(r() * 51)
    const env2 = env.map((e, j) => j === k ? envRow(SUBS[k], pick(r, domain(SUBS[k])), e.data_source) : e)
    const a = computeCompatibility(prof as any, env as any, SUBS), b = computeCompatibility(prof as any, env2 as any, SUBS)
    for (let j = 0; j < 51; j++) if (j !== k) assert.deepEqual(b[j], a[j])
  }
})

test('monotonitás (HIGHER_IS_MORE_DEMANDING): nagyobb igénybevétel soha nem javít a megállapításon', () => {
  const r = rng(17)
  for (const s of SUBS.filter(x => x.comparison_type === 'HIGHER_IS_MORE_DEMANDING')) for (let i = 0; i < 20; i++) {
    const p = randomPref(s, r); let prev = -1
    for (let v = 1; v <= 5; v++) { const x = computeCompatibility([p] as any, [envRow(s, v)] as any, [s])[0]; assert.ok(SEV[x.status] >= prev, `${s.code} v=${v}`); prev = SEV[x.status] }
  }
})

test('fontosság: soha nem enyhíti a nehézséget és nem javít; csak ACCEPTABLE → CLARIFY eszkaláció', () => {
  const r = rng(19)
  for (let i = 0; i < 200; i++) {
    const s = pick(r, SUBS), p = randomPref(s, r), e = envRow(s, pick(r, domain(s)))
    const st = (imp: string) => computeCompatibility([{ ...p, importance_level: imp }] as any, [e] as any, [s])[0].status
    const low = st('low'), ess = st('essential')
    if (low === 'LOAD_POINT' || low === 'STRONG_FIT' || low === 'UNKNOWN') assert.equal(ess, low)
    if (low === 'ACCEPTABLE') assert.equal(ess, 'CLARIFY')
  }
})

test('„nem tudom” felhasználói válasz: soha nem nehézség és nem egyezés → elégtelen információ', () => {
  const r = rng(23)
  for (const s of SUBS) {
    const p = { ...randomPref(s, r), is_unknown: true }
    for (const v of domain(s)) { const x = computeCompatibility([p] as any, [envRow(s, v)] as any, [s])[0]; assert.equal(x.status, 'UNKNOWN'); assert.equal(categorize(x), 'INSUFFICIENT_INFO') }
  }
})

test('határértékek: boolean false érvényes adat; HI pontosan a határon; RP alsó/felső határ', () => {
  const b = SUBS.find(s => s.value_type === 'boolean')!
  const pb = { ...emptyPref(b.code), preferred_boolean: false, acceptable_boolean_json: [false] }
  assert.equal(computeCompatibility([pb] as any, [envRow(b, false)] as any, [b])[0].status, 'STRONG_FIT')
  const hi = SUBS.find(s => s.comparison_type === 'HIGHER_IS_MORE_DEMANDING')!
  const ph = { ...emptyPref(hi.code, 'low'), preferred_max_value: 2, acceptable_max_value: 3 }
  assert.deepEqual([1, 2, 3, 4].map(v => computeCompatibility([ph] as any, [envRow(hi, v)] as any, [hi])[0].status), ['STRONG_FIT', 'STRONG_FIT', 'ACCEPTABLE', 'LOAD_POINT'])
  const rp = SUBS.find(s => s.comparison_type === 'RANGE_PREFERENCE')!
  const pr = { ...emptyPref(rp.code, 'low'), acceptable_min_value: 2, preferred_min_value: 3, preferred_max_value: 3, acceptable_max_value: 4 }
  assert.deepEqual([1, 2, 3, 4, 5].map(v => computeCompatibility([pr] as any, [envRow(rp, v)] as any, [rp])[0].status), ['LOAD_POINT', 'ACCEPTABLE', 'STRONG_FIT', 'ACCEPTABLE', 'LOAD_POINT'])
})

test('magyarázat: visszavezethető preferenciára, környezeti adatra, szabályra és bizonyítékra; nem validált referencia „előzetes”', () => {
  const s = SUBS.find(x => x.code === 'env_noise')!
  const p = { ...emptyPref('env_noise', 'high'), preferred_max_value: 2, acceptable_max_value: 3 }
  const emp = computeCompatibility([p] as any, [envRow(s, 3, 'CONFIRMED')] as any, [s])[0]
  const f = explainResult(emp, s, { source: 'employer' })
  assert.deepEqual(f.basis, { preference: 'user_preference', environment: 'employer_confirmed', rule: 'HIGHER_IS_MORE_DEMANDING', evidence: 'stronger' })
  assert.equal(f.category, 'NEEDS_DISCUSSION'); assert.equal(f.questionKey, s.clarification_key); assert.equal(f.preliminary, false)
  const ref = explainResult(emp, s, { source: 'reference', validatedReference: new Set() })
  assert.equal(ref.basis.environment, 'reference_unvalidated'); assert.equal(ref.basis.evidence, 'preliminary'); assert.equal(ref.preliminary, true)
  assert.equal(explainResult(emp, s, { source: 'reference', validatedReference: new Set(['env_noise']) }).preliminary, false)
})

test('áttekintés: darabszám kategóriánként (összeg = 51), nincs pontszám, kérdések ismétlés nélkül; profilok nem szivárognak át', () => {
  const r = rng(29)
  const envA = randomEnv(r), pA = randomProfile(r), pB = randomProfile(r)
  const a1 = explainAll(computeCompatibility(pA as any, envA as any, SUBS), SUBS, { source: 'employer' })
  explainAll(computeCompatibility(pB as any, envA as any, SUBS), SUBS, { source: 'employer' })
  const a2 = explainAll(computeCompatibility(pA as any, envA as any, SUBS), SUBS, { source: 'employer' })
  assert.deepEqual(a2, a1)
  assert.equal(Object.values(a1.counts).reduce((x, y) => x + y, 0), 51)
  assert.equal(new Set(a1.questionKeys).size, a1.questionKeys.length)
  assert.deepEqual(Object.keys(a1).sort(), ['counts', 'findings', 'hasPreliminary', 'questionKeys'])
  for (const c of CATEGORY_ORDER) assert.ok(CATEGORY_LABEL_HU[c].title && !/alkalmatlan|diagn|autiz|ADHD/i.test(CATEGORY_LABEL_HU[c].simple))
})

// ─── szintetikus, nem diagnózisalapú igényprofilok (12) ───────────────────────────────────────────────────────
const PROFILES: Record<string, (code: string) => Row | null> = {
  csendes_kornyezet: c => c === 'env_noise' ? { ...emptyPref(c, 'essential'), preferred_max_value: 1, acceptable_max_value: 2 } : null,
  kevesebb_vizualis_inger: c => c === 'env_visual_busyness' ? { ...emptyPref(c, 'high'), preferred_max_value: 2, acceptable_max_value: 3 } : null,
  kiszamithatosag: c => c === 'time_schedule_variability' ? { ...emptyPref(c, 'high'), preferred_max_value: 1, acceptable_max_value: 2 } : null,
  rugalmas_munkarend: c => c === 'time_schedule_type' ? { ...emptyPref(c, 'medium'), preferred_categories_json: ['flex'], acceptable_categories_json: ['fixed'] } : null,
  strukturalt_feladatok: c => c === 'task_instruction_clarity' ? { ...emptyPref(c, 'high'), preferred_max_value: 1, acceptable_max_value: 2 } : null,
  onallo_munka: c => c === 'social_collaboration' ? { ...emptyPref(c, 'medium'), acceptable_min_value: 1, preferred_min_value: 1, preferred_max_value: 2, acceptable_max_value: 3 } : null,
  tarsas_munka: c => c === 'social_collaboration' ? { ...emptyPref(c, 'medium'), acceptable_min_value: 3, preferred_min_value: 4, preferred_max_value: 5, acceptable_max_value: 5 } : null,
  sajat_tempo: c => c === 'autonomy_pace' ? { ...emptyPref(c, 'high'), acceptable_min_value: 3, preferred_min_value: 4, preferred_max_value: 5, acceptable_max_value: 5 } : null,
  kevés_megszakitas: c => c === 'task_interruptions' ? { ...emptyPref(c, 'high'), preferred_max_value: 1, acceptable_max_value: 2 } : null,
  fizikai_kimeles: c => c === 'physical_posture' ? { ...emptyPref(c, 'medium'), preferred_categories_json: ['seated'], acceptable_categories_json: ['mixed'] } : null,
  meg_nem_kialakult: c => ({ ...emptyPref(c, 'low'), is_unknown: true }),
  hatarido_nyomas_kerulese: c => c === 'time_deadline_pressure' ? { ...emptyPref(c, 'high'), preferred_max_value: 2, acceptable_max_value: 3 } : null,
}

test('12 szintetikus igényprofil: a profil csak a saját aldimenzióit érinti; a többi „elégtelen információ”, nem nehézség', () => {
  const codes = new Set(SUBS.map(s => s.code))
  const env = SUBS.map(s => envRow(s, s.value_type === 'ordinal' ? 5 : domain(s)[domain(s).length - 1]))
  for (const [name, gen] of Object.entries(PROFILES)) {
    const rows = SUBS.map(s => gen(s.code)).filter(Boolean) as Row[]
    assert.ok(rows.length >= 1, `${name}: a profil egyetlen létező aldimenzióra sem ad igényt (érvénytelen tesztprofil)`)
    for (const row of rows) assert.ok(codes.has(row.sub_dimension_code), `${name}: ismeretlen aldimenzió ${row.sub_dimension_code}`)
    const ov = explainAll(computeCompatibility(rows as any, env as any, SUBS), SUBS, { source: 'employer' })
    const touched = new Set(rows.filter(r => !r.is_unknown).map(r => r.sub_dimension_code))
    for (const f of ov.findings) if (!touched.has(f.subDimensionCode)) assert.equal(f.category, 'INSUFFICIENT_INFO', `${name}/${f.subDimensionCode}`)
    if (name === 'meg_nem_kialakult') assert.equal(ov.counts.INSUFFICIENT_INFO, 51)
    else for (const c of touched) assert.notEqual(ov.findings.find(f => f.subDimensionCode === c)!.category, 'INSUFFICIENT_INFO', `${name}/${c}: a megadott igény nem értékelődött`)
  }
  // csendes környezet + tartósan zajos munkahely → lehetséges nehézség, kérdéssel; csendes munkahely → megfelelőnek tűnik
  const n = SUBS.find(s => s.code === 'env_noise')!
  const loud = explainResult(computeCompatibility([PROFILES.csendes_kornyezet('env_noise')] as any, [envRow(n, 5)] as any, [n])[0], n, { source: 'employer' })
  assert.equal(loud.category, 'POSSIBLE_DIFFICULTY'); assert.ok(loud.questionKey)
  const quiet = explainResult(computeCompatibility([PROFILES.csendes_kornyezet('env_noise')] as any, [envRow(n, 1)] as any, [n])[0], n, { source: 'employer' })
  assert.equal(quiet.category, 'APPEARS_SUITABLE')
})

test('családszintű összevetés: nem validált referenciával előzetes; ismeretlen referencia nem jelenik meg nehézségként', () => {
  const n = SUBS.find(s => s.code === 'env_noise')!
  const pref = [{ ...emptyPref('env_noise', 'high'), preferred_max_value: 1, acceptable_max_value: 2 }]
  const c = compareFamilyEnvironment(pref as any, [{ sub_dimension_code: 'env_noise', status: 'value', typical_ordinal: 4, provenance: { kind: 'source_transformed', validation_status: 'unvalidated' } }] as any, SUBS)
  assert.deepEqual(c.unvalidated, ['env_noise']); assert.ok(c.mayBeHard.includes('env_noise'))
  const u = compareFamilyEnvironment(pref as any, [{ sub_dimension_code: 'env_noise', status: 'unknown', provenance: { kind: 'unknown', validation_status: 'unvalidated' } }] as any, SUBS)
  assert.ok(u.unknown.includes('env_noise')); assert.ok(!u.mayBeHard.includes('env_noise'))
  void n
})
