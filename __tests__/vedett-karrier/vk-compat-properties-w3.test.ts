// W3/F33 – kompatibilitási motor: tulajdonságalapú és metamorf tesztek saját, determinisztikus generátorral (új függőség nélkül).
// Kiegészíti az F10 mátrixot (vk-compat-matrix-f10.test.ts): itt a PREFERENCIA javítására vonatkozó monotonitás,
// a bemeneti sorrendre való invariancia, az ismeretlen/érvénytelen értékek kezelése (soha nem nehézség, soha nem egyezés)
// és a kimenet szerkezete (nincs összesített pontszám) a 10 fődimenzió / 51 aldimenzió teljes készletén.
// A profilok szintetikusak, igényeket írnak le (nem diagnózist).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeCompatibility, buildCompatibilitySummary } from '../../lib/vedett-karrier/compatibility/engine.ts'
import { VKMM_SUB_DIMENSIONS, VKMM_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'

type Row = Record<string, any>
const SUBS = VKMM_SUB_DIMENSIONS.filter(s => s.is_active) as any[]
/** jobb állapot = nagyobb szám; UNKNOWN külön kezelendő (nem rangsorolható) */
const RANK: Record<string, number> = { LOAD_POINT: 0, CLARIFY: 1, ACCEPTABLE: 2, STRONG_FIT: 3 }
const IMP = ['low', 'medium', 'high', 'essential'] as const

// ─── determinisztikus generátor (mulberry32) ────────────────────────────────────────────────────────────────────────────
function gen(seed: number) {
  let a = seed >>> 0
  const next = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1))
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(next() * arr.length)]
  const shuffle = <T,>(arr: readonly T[]) => { const c = [...arr]; for (let i = c.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [c[i], c[j]] = [c[j], c[i]] } return c }
  const subset = <T,>(arr: readonly T[]) => arr.filter(() => next() < 0.5)
  return { next, int, pick, shuffle, subset }
}
type G = ReturnType<typeof gen>

function emptyPref(code: string, imp: string = 'medium'): Row {
  return { sub_dimension_code: code, importance_level: imp, is_unknown: false, user_note: null, preferred_max_value: null, acceptable_max_value: null,
    preferred_min_value: null, acceptable_min_value: null, preferred_categories_json: null, acceptable_categories_json: null, preferred_boolean: null,
    acceptable_boolean_json: null, preferred_min_frequency: null, preferred_max_frequency: null, acceptable_min_frequency: null, acceptable_max_frequency: null }
}
const sorted4 = (g: G, lo: number, hi: number) => [g.int(lo, hi), g.int(lo, hi), g.int(lo, hi), g.int(lo, hi)].sort((x, y) => x - y)

/** Teljesen kitöltött, egymásba ágyazott (preferált ⊆ elfogadható) preferencia – a monotonitási próbák kiindulópontja. */
function nestedPref(sub: any, g: G): Row {
  const p = emptyPref(sub.code, g.pick(IMP))
  const lo = sub.ordinal_min ?? 1, hi = sub.ordinal_max ?? 5
  switch (sub.comparison_type) {
    case 'HIGHER_IS_MORE_DEMANDING': { const a = g.int(lo, hi); p.preferred_max_value = a; p.acceptable_max_value = g.int(a, hi); break }
    case 'RANGE_PREFERENCE': { const [a, b, c, d] = sorted4(g, lo, hi); Object.assign(p, { acceptable_min_value: a, preferred_min_value: b, preferred_max_value: c, acceptable_max_value: d }); break }
    case 'SET_MEMBERSHIP': { const acc = g.subset(sub.categorical_options); const pref = g.subset(acc); p.acceptable_categories_json = [...new Set([...acc, ...pref])]; p.preferred_categories_json = pref; break }
    case 'BOOLEAN_PREFERENCE': { const pb = g.pick([true, false, null]); const acc = g.subset([true, false]); p.preferred_boolean = pb; p.acceptable_boolean_json = pb === null ? acc : [...new Set([...acc, pb])]; break }
    case 'FREQUENCY_RANGE': { const o = sub.frequency_options; const [a, b, c, d] = sorted4(g, 0, o.length - 1)
      Object.assign(p, { acceptable_min_frequency: o[a], preferred_min_frequency: o[b], preferred_max_frequency: o[c], acceptable_max_frequency: o[d] }); break }
  }
  return p
}
function envRow(sub: any, v: any, src = 'SELF_REPORTED'): Row {
  return { id: `e-${sub.code}`, job_role_id: 'jr', sub_dimension_code: sub.code, data_source: src, employer_note: 'BELSŐ – nem kerülhet ki', public_context_note: null,
    last_reviewed_at: null, created_at: '', updated_at: '',
    ordinal_value: sub.value_type === 'ordinal' ? v : null, categorical_value: sub.value_type === 'categorical' ? v : null,
    boolean_value: sub.value_type === 'boolean' ? v : null, frequency_value: sub.value_type === 'frequency' ? v : null }
}
const domain = (sub: any): any[] => sub.value_type === 'ordinal' ? Array.from({ length: (sub.ordinal_max ?? 5) - (sub.ordinal_min ?? 1) + 1 }, (_, i) => (sub.ordinal_min ?? 1) + i)
  : sub.value_type === 'categorical' ? sub.categorical_options : sub.value_type === 'boolean' ? [true, false] : sub.frequency_options
const one = (sub: any, pref: Row | null, env: Row | null) => computeCompatibility(pref ? [pref as any] : [], env ? [env as any] : [], [sub])[0]

/** A preferencia egy lépéses „javítása” (enyhítése): tágabb elfogadható/preferált tartomány, több elfogadott érték, kisebb fontosság. */
function improve(sub: any, p: Row, g: G): Row {
  const q = { ...p, preferred_categories_json: p.preferred_categories_json && [...p.preferred_categories_json], acceptable_categories_json: p.acceptable_categories_json && [...p.acceptable_categories_json], acceptable_boolean_json: p.acceptable_boolean_json && [...p.acceptable_boolean_json] }
  const lo = sub.ordinal_min ?? 1, hi = sub.ordinal_max ?? 5
  const op = g.int(0, 4)
  if (op === 0) { const i = IMP.indexOf(q.importance_level); if (i > 0) q.importance_level = IMP[g.int(0, i - 1)]; return q }
  switch (sub.comparison_type) {
    case 'HIGHER_IS_MORE_DEMANDING':
      if (op % 2) q.acceptable_max_value = Math.min(hi, q.acceptable_max_value + 1)
      else q.preferred_max_value = Math.min(q.acceptable_max_value, q.preferred_max_value + 1)
      return q
    case 'RANGE_PREFERENCE':
      if (op === 1) q.acceptable_min_value = Math.max(lo, q.acceptable_min_value - 1)
      else if (op === 2) q.acceptable_max_value = Math.min(hi, q.acceptable_max_value + 1)
      else if (op === 3) q.preferred_min_value = Math.max(q.acceptable_min_value, q.preferred_min_value - 1)
      else q.preferred_max_value = Math.min(q.acceptable_max_value, q.preferred_max_value + 1)
      return q
    case 'SET_MEMBERSHIP': {
      const missingAcc = sub.categorical_options.filter((c: string) => !q.acceptable_categories_json.includes(c))
      const accNotPref = q.acceptable_categories_json.filter((c: string) => !q.preferred_categories_json.includes(c))
      if (op % 2 && missingAcc.length) q.acceptable_categories_json.push(g.pick(missingAcc))
      else if (accNotPref.length) q.preferred_categories_json.push(g.pick(accNotPref))
      return q
    }
    case 'BOOLEAN_PREFERENCE': {
      const missing = [true, false].filter(b => !q.acceptable_boolean_json.includes(b))
      if (missing.length) q.acceptable_boolean_json.push(g.pick(missing))
      return q
    }
    case 'FREQUENCY_RANGE': {
      const o = sub.frequency_options, ix = (k: string) => o.indexOf(q[k])
      if (op === 1) q.acceptable_min_frequency = o[Math.max(0, ix('acceptable_min_frequency') - 1)]
      else if (op === 2) q.acceptable_max_frequency = o[Math.min(o.length - 1, ix('acceptable_max_frequency') + 1)]
      else if (op === 3) q.preferred_min_frequency = o[Math.max(ix('acceptable_min_frequency'), ix('preferred_min_frequency') - 1)]
      else q.preferred_max_frequency = o[Math.min(ix('acceptable_max_frequency'), ix('preferred_max_frequency') + 1)]
      return q
    }
  }
  return q
}

test('készlet: 10 aktív fődimenzió és 51 aktív aldimenzió, mindegyik a saját fődimenziójához tartozik', () => {
  const dims = VKMM_DIMENSIONS.filter(d => d.is_active)
  assert.equal(dims.length, 10)
  assert.equal(SUBS.length, 51)
  const dimCodes = new Set(dims.map(d => d.code))
  for (const s of SUBS) assert.ok(dimCodes.has(s.dimension_code), `${s.code}: ismeretlen fődimenzió ${s.dimension_code}`)
  for (const d of dims) assert.ok(SUBS.some(s => s.dimension_code === d.code), `${d.code}: nincs aktív aldimenziója`)
})

test('monotonitás (preferencia): a preferencia enyhítése egyetlen aldimenzió állapotát sem rontja (51 aldim. × 120 eset × láncolt lépések)', () => {
  const g = gen(20261231)
  let checked = 0, improvedStrictly = 0
  for (const sub of SUBS) for (let i = 0; i < 120; i++) {
    let pref = nestedPref(sub, g)
    const env = envRow(sub, g.pick(domain(sub)), g.pick(['CONFIRMED', 'SELF_REPORTED']))
    let before = one(sub, pref, env)
    for (let step = 0; step < 4; step++) {
      const next = improve(sub, pref, g)
      const after = one(sub, next, env)
      if (before.status !== 'UNKNOWN') {
        assert.notEqual(after.status, 'UNKNOWN', `${sub.code}: ismert állapotból ismeretlen lett (${JSON.stringify(next)})`)
        assert.ok(RANK[after.status] >= RANK[before.status], `${sub.code}: ${before.status} → ${after.status} a preferencia enyhítése után (${JSON.stringify(pref)} → ${JSON.stringify(next)}, munkahely: ${JSON.stringify(env)})`)
        if (RANK[after.status] > RANK[before.status]) improvedStrictly++
      }
      checked++
      pref = next; before = after
    }
  }
  assert.ok(checked >= 51 * 120 * 4)
  assert.ok(improvedStrictly > 100, `a generátor valódi javulásokat is előállít (${improvedStrictly})`)
})

test('monotonitás (fontosság): kisebb fontosság soha nem ront, nagyobb soha nem javít; LOAD_POINT fontosságtól független', () => {
  const g = gen(7)
  for (const sub of SUBS) for (let i = 0; i < 40; i++) {
    const base = nestedPref(sub, g)
    const env = envRow(sub, g.pick(domain(sub)))
    const st = IMP.map(imp => one(sub, { ...base, importance_level: imp }, env).status)
    for (let k = 1; k < st.length; k++) {
      if (st[k] === 'UNKNOWN' || st[k - 1] === 'UNKNOWN') { assert.equal(st[k], st[k - 1]); continue }
      assert.ok(RANK[st[k]] <= RANK[st[k - 1]], `${sub.code}: ${IMP[k - 1]}=${st[k - 1]} → ${IMP[k]}=${st[k]}`)
    }
    if (st.includes('LOAD_POINT')) assert.ok(st.every(x => x === 'LOAD_POINT'), `${sub.code}: a fontosság enyhítette a nehézséget: ${st}`)
  }
})

test('invariancia: a bemeneti sorok sorrendje nem számít; az aldimenziók sorrendje csak a kimenet sorrendjét permutálja', () => {
  const g = gen(42)
  for (let round = 0; round < 60; round++) {
    const prefs = SUBS.filter(() => g.next() < 0.8).map(s => nestedPref(s, g))
    const envs = SUBS.filter(() => g.next() < 0.8).map(s => envRow(s, g.pick(domain(s))))
    const ref = computeCompatibility(prefs as any, envs as any, SUBS)
    const shuffled = computeCompatibility(g.shuffle(prefs) as any, g.shuffle(envs) as any, SUBS)
    assert.deepEqual(shuffled, ref)
    const order = g.shuffle(SUBS)
    const perm = computeCompatibility(prefs as any, envs as any, order)
    assert.deepEqual(perm.map(r => r.subDimensionCode), order.map(s => s.code))
    const byCode = new Map(ref.map(r => [r.subDimensionCode, r]))
    for (const r of perm) assert.deepEqual(r, byCode.get(r.subDimensionCode))
    // az összegzés (darabszám) is sorrendfüggetlen
    assert.deepEqual(buildCompatibilitySummary(perm), buildCompatibilitySummary(ref))
  }
})

test('függetlenség: egy aldimenzió adatának változása más aldimenzió eredményét nem érinti (nincs kereszthatás, nincs összesítés)', () => {
  const g = gen(99)
  for (let round = 0; round < 40; round++) {
    const prefs = SUBS.map(s => nestedPref(s, g)), envs = SUBS.map(s => envRow(s, g.pick(domain(s))))
    const ref = computeCompatibility(prefs as any, envs as any, SUBS)
    const k = g.int(0, SUBS.length - 1)
    const envs2 = envs.map((e, i) => (i === k ? envRow(SUBS[i], g.pick(domain(SUBS[i]))) : e))
    const prefs2 = prefs.map((p, i) => (i === k ? improve(SUBS[i], p, g) : p))
    const out = computeCompatibility(prefs2 as any, envs2 as any, SUBS)
    out.forEach((r, i) => { if (i !== k) assert.deepEqual(r, ref[i]) })
  }
})

test('ismeretlen soha nem nehézség és nem egyezés: hiányzó / üres / „nem tudom” / érvénytelen érték → UNKNOWN minden aldimenzión', () => {
  const g = gen(5)
  for (const sub of SUBS) for (let i = 0; i < 30; i++) {
    const pref = nestedPref(sub, g), v = g.pick(domain(sub))
    const cases: [string, any][] = [
      ['nincs munkahelyi sor', one(sub, pref, null)],
      ['munkahelyi sor érték nélkül', one(sub, pref, envRow(sub, null))],
      ['nincs felhasználói sor', one(sub, null, envRow(sub, v))],
      ['„nem tudom” válasz', one(sub, { ...pref, is_unknown: true }, envRow(sub, v))],
      ['üres preferencia', one(sub, emptyPref(sub.code, g.pick(IMP)), envRow(sub, v))],
    ]
    // érvénytelen (a modell tartományán kívüli) munkahelyi érték – soha nem „0 = legjobb” és nem nehézség
    if (sub.value_type === 'ordinal') for (const bad of [0, -1, (sub.ordinal_max ?? 5) + 1, 99]) cases.push([`ordinális ${bad}`, one(sub, pref, envRow(sub, bad))])
    if (sub.value_type === 'categorical') cases.push(['ismeretlen kategóriakód', one(sub, pref, envRow(sub, 'nincs_ilyen_kod'))])
    if (sub.value_type === 'frequency') cases.push(['ismeretlen gyakoriságkód', one(sub, pref, envRow(sub, 'nincs_ilyen_kod'))])
    for (const [name, r] of cases) assert.equal(r.status, 'UNKNOWN', `${sub.code} / ${name}: ${r.status}`)
  }
})

test('adatforrás-invariancia: CONFIRMED ↔ SELF_REPORTED csak a dataConfidence mezőt változtatja, az állapotot nem (INV-8)', () => {
  const g = gen(11)
  for (const sub of SUBS) for (let i = 0; i < 20; i++) {
    const pref = nestedPref(sub, g), v = g.pick(domain(sub))
    const a = one(sub, pref, envRow(sub, v, 'CONFIRMED')), b = one(sub, pref, envRow(sub, v, 'SELF_REPORTED'))
    assert.equal(a.status, b.status); assert.equal(a.explanationKey, b.explanationKey)
  }
})

test('kimenet szerkezete: aldimenziónként egy eredmény, kizárólag engedélyezett mezőkkel – nincs pontszám, százalék, rangsor, megjegyzés', () => {
  const g = gen(3)
  const ALLOWED = new Set(['subDimensionCode', 'status', 'dataConfidence', 'explanationKey', 'employerValue', 'clarificationKey'])
  for (let round = 0; round < 50; round++) {
    const prefs = SUBS.map(s => ({ ...nestedPref(s, g), user_note: 'SAJÁT – nem kerülhet ki' }))
    const envs = SUBS.filter(() => g.next() < 0.7).map(s => envRow(s, g.pick(domain(s))))
    const out = computeCompatibility(prefs as any, envs as any, SUBS)
    assert.equal(out.length, 51)
    assert.equal(new Set(out.map(r => r.subDimensionCode)).size, 51)
    for (const r of out) {
      for (const k of Object.keys(r)) assert.ok(ALLOWED.has(k), `tiltott mező: ${k}`)
      assert.ok(['STRONG_FIT', 'ACCEPTABLE', 'CLARIFY', 'LOAD_POINT', 'UNKNOWN'].includes(r.status))
      if (r.employerValue) assert.deepEqual(Object.keys(r.employerValue).sort(), ['dataConfidence', 'type', 'value'])
    }
    const json = JSON.stringify(out)
    assert.doesNotMatch(json, /score|percent|rank|suitab|overall|pontsz|BELSŐ|SAJÁT/i)
    const sum = buildCompatibilitySummary(out)
    assert.deepEqual(Object.keys(sum).sort(), ['acceptable', 'clarify', 'load_point', 'strong_fit', 'total', 'unknown'])
    assert.equal(sum.strong_fit + sum.acceptable + sum.clarify + sum.load_point + sum.unknown, sum.total)
  }
})

test('determinizmus: ugyanarra a bemenetre bájtazonos kimenet (nincs véletlen, nincs időfüggés)', () => {
  const g = gen(123)
  const prefs = SUBS.map(s => nestedPref(s, g)), envs = SUBS.map(s => envRow(s, g.pick(domain(s))))
  const a = JSON.stringify(computeCompatibility(prefs as any, envs as any, SUBS))
  const b = JSON.stringify(computeCompatibility(structuredClone(prefs) as any, structuredClone(envs) as any, SUBS))
  assert.equal(a, b)
})
