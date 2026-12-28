// F10 – kombinációs invariánsteszt: 30 érdemben eltérő SZINTETIKUS felhasználói igényprofil × 20 munkakörnyezeti profil
// (600 párosítás, mind az 51 aldimenzión). A profilok igényeket és körülményeket írnak le, NEM diagnózist vagy állapotot.
// A cél a határesetek lefedése (szigorú/engedékeny, hiányos, bizonytalan, szélsőérték, injektálási szöveg, forrás szerint),
// nem a tesztszám növelése. Kötelező invariánsok: ismeretlen ≠ 0 és ≠ nehézség; hiányzó válasz ≠ alkalmatlanság;
// determinizmus; irreleváns változás nem hat; jobb feltétel nem ront; munkáltatói/referencia eredet megkülönböztethető;
// a belső munkáltatói megjegyzés nem szivárog; nincs összesített pontszám és nincs rangsor.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeCompatibility, buildCompatibilitySummary } from '../../lib/vedett-karrier/compatibility/engine.ts'
import { explainAll } from '../../lib/vedett-karrier/compatibility/explain.ts'
import { VKMM_SUB_DIMENSIONS as SUBS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'

type Row = Record<string, any>
const ACTIVE = (SUBS as any[]).filter((s) => s.is_active !== false)
const SEV: Record<string, number> = { STRONG_FIT: 0, ACCEPTABLE: 1, CLARIFY: 2, LOAD_POINT: 3 }
const SECRET = 'BELSŐ-MEGJEGYZÉS-7f3a – nem kerülhet ki'
function rng(seed: number) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff } }
const domain = (s: any): any[] => s.value_type === 'ordinal' ? [1, 2, 3, 4, 5] : s.value_type === 'categorical' ? s.categorical_options
  : s.value_type === 'boolean' ? [true, false] : s.frequency_options

function pref(s: any, imp: string): Row {
  return { sub_dimension_code: s.code, importance_level: imp, is_unknown: false, user_note: null, preferred_max_value: null, acceptable_max_value: null,
    preferred_min_value: null, acceptable_min_value: null, preferred_categories_json: null, acceptable_categories_json: null, preferred_boolean: null,
    acceptable_boolean_json: null, preferred_min_frequency: null, preferred_max_frequency: null, acceptable_min_frequency: null, acceptable_max_frequency: null }
}
/** tolerance: 0 = legszigorúbb … 1 = legengedékenyebb */
function fill(s: any, p: Row, tol: number, r: () => number) {
  const d = domain(s)
  switch (s.comparison_type) {
    case 'HIGHER_IS_MORE_DEMANDING': { const a = Math.max(1, Math.min(5, Math.round(1 + tol * 4))); p.preferred_max_value = a; p.acceptable_max_value = Math.min(5, a + (tol > 0.2 ? 1 : 0)); break }
    case 'RANGE_PREFERENCE': { const c = 1 + Math.floor(r() * 5); const w = Math.round(tol * 2)
      p.preferred_min_value = Math.max(1, c - w); p.preferred_max_value = Math.min(5, c + w); p.acceptable_min_value = Math.max(1, c - w - 1); p.acceptable_max_value = Math.min(5, c + w + 1); break }
    case 'SET_MEMBERSHIP': { const k = Math.max(1, Math.round(tol * d.length)); const start = Math.floor(r() * d.length)
      const acc = Array.from({ length: k }, (_, i) => d[(start + i) % d.length]); p.preferred_categories_json = [acc[0]]; p.acceptable_categories_json = acc; break }
    case 'BOOLEAN_PREFERENCE': { if (tol > 0.8) { p.preferred_boolean = null; p.acceptable_boolean_json = [true, false] } else { const b = r() < 0.5; p.preferred_boolean = b; p.acceptable_boolean_json = tol > 0.4 ? [true, false] : [b] } break }
    case 'FREQUENCY_RANGE': { const i = Math.floor(r() * d.length); const w = Math.round(tol * (d.length - 1) / 2)
      p.preferred_min_frequency = d[Math.max(0, i - w)]; p.preferred_max_frequency = d[Math.min(d.length - 1, i + w)]
      p.acceptable_min_frequency = d[Math.max(0, i - w - 1)]; p.acceptable_max_frequency = d[Math.min(d.length - 1, i + w + 1)]; break }
  }
}
interface UserProfile { id: string; rows: Row[] }
function userProfile(id: string, seed: number, o: { tol: number | ((s: any, i: number) => number); coverage?: number; unknownShare?: number; imp?: string | ((i: number) => string); note?: string; types?: string[] }): UserProfile {
  const r = rng(seed); const rows: Row[] = []
  ACTIVE.forEach((s, i) => {
    if (o.types && !o.types.includes(s.comparison_type)) return
    if (r() > (o.coverage ?? 1)) return
    const imp = typeof o.imp === 'function' ? o.imp(i) : (o.imp ?? 'medium')
    const p = pref(s, imp); p.user_note = o.note ?? null
    if (r() < (o.unknownShare ?? 0)) { p.is_unknown = true } else fill(s, p, typeof o.tol === 'function' ? o.tol(s, i) : o.tol, r)
    rows.push(p)
  })
  return { id, rows }
}
const IMP = ['low', 'medium', 'high', 'essential']
const USERS: UserProfile[] = [
  userProfile('U01 legszigorúbb, minden lényeges', 1, { tol: 0, imp: 'essential' }),
  userProfile('U02 legengedékenyebb', 2, { tol: 1, imp: 'low' }),
  userProfile('U03 közepes, közepes fontosság', 3, { tol: 0.5 }),
  userProfile('U04 minden „nem tudom”', 4, { tol: 0.5, unknownShare: 1 }),
  userProfile('U05 egyetlen válasz sincs', 5, { tol: 0.5, coverage: 0 }),
  userProfile('U06 10% kitöltöttség', 6, { tol: 0.3, coverage: 0.1 }),
  userProfile('U07 50% kitöltöttség', 7, { tol: 0.6, coverage: 0.5 }),
  userProfile('U08 felerészt bizonytalan', 8, { tol: 0.4, unknownShare: 0.5 }),
  userProfile('U09 csak igénybevételi (HI) kérdések', 9, { tol: 0.2, types: ['HIGHER_IS_MORE_DEMANDING'] }),
  userProfile('U10 csak tartomány (RP) kérdések', 10, { tol: 0.3, types: ['RANGE_PREFERENCE'] }),
  userProfile('U11 csak kategória (SM) kérdések', 11, { tol: 0.2, types: ['SET_MEMBERSHIP'] }),
  userProfile('U12 csak igen/nem (BP) kérdések', 12, { tol: 0.1, types: ['BOOLEAN_PREFERENCE'] }),
  userProfile('U13 csak gyakoriság (FR) kérdések', 13, { tol: 0.2, types: ['FREQUENCY_RANGE'] }),
  userProfile('U14 váltakozó fontosság', 14, { tol: 0.4, imp: (i) => IMP[i % 4] }),
  userProfile('U15 szigorú, de alacsony fontosság', 15, { tol: 0, imp: 'low' }),
  userProfile('U16 engedékeny, de lényeges', 16, { tol: 1, imp: 'essential' }),
  userProfile('U17 HTML/CSV-injektálási jegyzet', 17, { tol: 0.5, note: '=HYPERLINK("http://x")<script>alert(1)</script>' }),
  userProfile('U18 hosszú ékezetes jegyzet', 18, { tol: 0.5, note: 'Árvíztűrő tükörfúrógép '.repeat(40) }),
  userProfile('U19 páros aldimenziókon szigorú, páratlanon engedékeny', 19, { tol: (_s, i) => (i % 2 ? 1 : 0) }),
  userProfile('U20 első fele szigorú, második engedékeny', 20, { tol: (_s, i) => (i < ACTIVE.length / 2 ? 0.1 : 0.9) }),
  ...Array.from({ length: 10 }, (_, k) => userProfile(`U${21 + k} véletlen vegyes #${k}`, 100 + k, { tol: ((k * 7) % 10) / 10, coverage: 0.6 + (k % 4) / 10, unknownShare: (k % 3) / 10, imp: (i) => IMP[(i + k) % 4] })),
]

interface EnvProfile { id: string; rows: Row[]; source: 'employer' | 'reference'; employerUnknown?: Map<string, 'dont_know' | 'varies'> }
function envRow(s: any, v: any, src: string): Row {
  return { id: `e-${s.code}`, job_role_id: 'jr', sub_dimension_code: s.code, data_source: src, employer_note: SECRET, public_context_note: null,
    last_reviewed_at: null, created_at: '', updated_at: '',
    ordinal_value: s.value_type === 'ordinal' ? v : null, categorical_value: s.value_type === 'categorical' ? v : null,
    boolean_value: s.value_type === 'boolean' ? v : null, frequency_value: s.value_type === 'frequency' ? v : null }
}
function envProfile(id: string, seed: number, o: { pick: (s: any, d: any[], r: () => number, i: number) => any; coverage?: number; src?: string; source?: 'employer' | 'reference'; unknown?: 'dont_know' | 'varies' }): EnvProfile {
  const r = rng(seed); const rows: Row[] = []; const unk = new Map<string, 'dont_know' | 'varies'>()
  ACTIVE.forEach((s, i) => {
    if (r() > (o.coverage ?? 1)) { if (o.unknown) unk.set(s.code, o.unknown); return }
    rows.push(envRow(s, o.pick(s, domain(s), r, i), o.src ?? 'SELF_REPORTED'))
  })
  return { id, rows, source: o.source ?? 'employer', employerUnknown: unk.size ? unk : undefined }
}
const first = (_s: any, d: any[]) => d[0]
const last = (_s: any, d: any[]) => d[d.length - 1]
const mid = (_s: any, d: any[]) => d[Math.floor(d.length / 2)]
const rand = (_s: any, d: any[], r: () => number) => d[Math.floor(r() * d.length)]
const ENVS: EnvProfile[] = [
  envProfile('W01 irodai munka – minden alacsony igénybevétel', 1, { pick: first }),
  envProfile('W02 raktár – minden magas igénybevétel', 2, { pick: last }),
  envProfile('W03 gyártás – közepes', 3, { pick: mid }),
  envProfile('W04 kereskedelem – véletlen', 4, { pick: rand }),
  envProfile('W05 ügyfélszolgálat – 50% kitöltve', 5, { pick: rand, coverage: 0.5 }),
  envProfile('W06 informatika – „nem tudom” a hiányzóknál', 6, { pick: rand, coverage: 0.6, unknown: 'dont_know' }),
  envProfile('W07 otthoni munka – „helyzettől függ” a hiányzóknál', 7, { pick: first, coverage: 0.7, unknown: 'varies' }),
  envProfile('W08 kertészet – nincs kitöltve', 8, { pick: rand, coverage: 0 }),
  envProfile('W09 állatgondozás – csak referencia (nem validált)', 9, { pick: rand, src: 'REFERENCE_PRELIMINARY', source: 'reference' }),
  envProfile('W10 adminisztráció – referencia, 30% lefedettség', 10, { pick: mid, coverage: 0.3, src: 'REFERENCE_PRELIMINARY', source: 'reference' }),
  envProfile('W11 kreatív – váltakozó szélsőértékek', 11, { pick: (s, d, r, i) => (i % 2 ? d[0] : d[d.length - 1]) }),
  envProfile('W12 változó helyszín – véletlen, 80%', 12, { pick: rand, coverage: 0.8 }),
  ...Array.from({ length: 8 }, (_, k) => envProfile(`W${13 + k} véletlen vegyes #${k}`, 200 + k, { pick: rand, coverage: 0.5 + k / 16 })),
]

const run = (u: UserProfile, w: EnvProfile) => computeCompatibility(u.rows as any, w.rows as any, ACTIVE as any)
const ctx = (w: EnvProfile) => ({ source: w.source, employerUnknown: w.employerUnknown })

test('profilkészlet: legalább 30 felhasználói és 20 munkahelyi profil, érdemben eltérő (különböző eredményeloszlás)', () => {
  assert.ok(USERS.length >= 30 && ENVS.length >= 20)
  const sig = new Set(USERS.map((u) => JSON.stringify(buildCompatibilitySummary(run(u, ENVS[3])))))
  assert.ok(sig.size >= 15, `túl kevés eltérő felhasználói eloszlás: ${sig.size}`)
  const sigW = new Set(ENVS.map((w) => JSON.stringify(buildCompatibilitySummary(run(USERS[2], w)))))
  assert.ok(sigW.size >= 12, `túl kevés eltérő munkahelyi eloszlás: ${sigW.size}`)
  for (const t of ['HIGHER_IS_MORE_DEMANDING', 'RANGE_PREFERENCE', 'SET_MEMBERSHIP', 'BOOLEAN_PREFERENCE', 'FREQUENCY_RANGE'])
    assert.ok(ACTIVE.some((s: any) => s.comparison_type === t), t)
})

test('600 párosítás: determinizmus, 51 eredmény, nincs pontszám, a belső megjegyzés sehol nem jelenik meg', () => {
  for (const u of USERS) for (const w of ENVS) {
    const a = run(u, w), b = run(u, w)
    assert.deepEqual(a, b, `nem determinisztikus: ${u.id} × ${w.id}`)
    assert.equal(a.length, ACTIVE.length)
    const sum = buildCompatibilitySummary(a)
    assert.deepEqual(Object.keys(sum).sort(), ['acceptable', 'clarify', 'load_point', 'strong_fit', 'total', 'unknown'])
    assert.equal(sum.strong_fit + sum.acceptable + sum.clarify + sum.load_point + sum.unknown, sum.total)
    const out = JSON.stringify(a) + JSON.stringify(explainAll(a, ACTIVE as any, ctx(w) as any))
    assert.ok(!out.includes(SECRET), `belső megjegyzés kiszivárgott: ${u.id} × ${w.id}`)
    assert.ok(!/"(score|pontszam|rank|percent)"/i.test(out), 'pontszám/rangsor mező az eredményben')
  }
})

test('ismeretlen adat: hiányzó munkahelyi adat, hiányzó vagy „nem tudom” felhasználói válasz → UNKNOWN, soha nem nehézség', () => {
  for (const u of USERS) for (const w of ENVS) {
    const res = run(u, w); const envCodes = new Set(w.rows.map((x) => x.sub_dimension_code))
    const userBy = new Map(u.rows.map((x) => [x.sub_dimension_code, x]))
    for (const r of res) {
      const ur = userBy.get(r.subDimensionCode)
      if (!envCodes.has(r.subDimensionCode) || !ur) assert.equal(r.status, 'UNKNOWN', `${u.id} × ${w.id} ${r.subDimensionCode}`)
      if (ur?.is_unknown) assert.notEqual(r.status, 'LOAD_POINT', `„nem tudom” nehézséggé vált: ${r.subDimensionCode}`)
    }
  }
  // teljesen üres felhasználó vagy üres munkahely: minden UNKNOWN, nehézség 0
  for (const w of ENVS) assert.equal(buildCompatibilitySummary(run(USERS[4], w)).unknown, ACTIVE.length)
  for (const u of USERS) assert.equal(buildCompatibilitySummary(run(u, ENVS[7])).load_point, 0)
})

test('irreleváns változás: egy aldimenzió munkahelyi értékének módosítása legfeljebb azt az egy megállapítást változtatja', () => {
  const r = rng(77)
  for (let k = 0; k < 200; k++) {
    const u = USERS[k % USERS.length], w = ENVS[k % ENVS.length]
    if (!w.rows.length) continue
    const idx = Math.floor(r() * w.rows.length); const row = w.rows[idx]; const s = ACTIVE.find((x: any) => x.code === row.sub_dimension_code)
    const d = domain(s); const alt = d[(d.indexOf(row.ordinal_value ?? row.categorical_value ?? row.boolean_value ?? row.frequency_value) + 1) % d.length]
    const w2 = { ...w, rows: w.rows.map((x, i) => (i === idx ? envRow(s, alt, x.data_source) : x)) }
    const a = run(u, w), b = run(u, w2)
    a.forEach((x, i) => { if (x.subDimensionCode !== row.sub_dimension_code) assert.deepEqual(b[i], x, `irreleváns változás hatott: ${x.subDimensionCode}`) })
  }
})

test('jobb feltétel nem ront: HI-aldimenziónál alacsonyabb igénybevétel soha nem rosszabb; RP-nél a preferált tartomány nem rosszabb a tartományon kívülinél', () => {
  for (const u of USERS) {
    const userBy = new Map(u.rows.map((x) => [x.sub_dimension_code, x]))
    for (const s of ACTIVE.filter((x: any) => x.comparison_type === 'HIGHER_IS_MORE_DEMANDING' && userBy.has(x.code) && !userBy.get(x.code)!.is_unknown)) {
      const st = [1, 2, 3, 4, 5].map((v) => computeCompatibility([userBy.get(s.code)] as any, [envRow(s, v, 'SELF_REPORTED')] as any, [s] as any)[0].status)
      for (let v = 1; v < 5; v++) assert.ok(SEV[st[v - 1]] <= SEV[st[v]], `${u.id} ${s.code}: ${v}→${v + 1} ${st[v - 1]} vs ${st[v]}`)
    }
    for (const s of ACTIVE.filter((x: any) => x.comparison_type === 'RANGE_PREFERENCE' && userBy.has(x.code) && !userBy.get(x.code)!.is_unknown)) {
      const p = userBy.get(s.code)!
      const st = (v: number) => computeCompatibility([p] as any, [envRow(s, v, 'SELF_REPORTED')] as any, [s] as any)[0].status
      const inside = [1, 2, 3, 4, 5].filter((v) => v >= p.preferred_min_value && v <= p.preferred_max_value)
      const outside = [1, 2, 3, 4, 5].filter((v) => v < p.acceptable_min_value || v > p.acceptable_max_value)
      for (const i of inside) for (const o of outside) assert.ok(SEV[st(i)] <= SEV[st(o)], `${u.id} ${s.code}: ${i} (bent) rosszabb, mint ${o} (kint)`)
    }
  }
})

test('eredet: munkáltatói és referenciaadat megkülönböztethető; nem validált referencia „előzetes”, nem tény', () => {
  const u = USERS[2]
  const emp = explainAll(run(u, ENVS[3]), ACTIVE as any, ctx(ENVS[3]) as any)
  const ref = explainAll(run(u, ENVS[8]), ACTIVE as any, ctx(ENVS[8]) as any)
  const known = (o: any) => o.findings.filter((f: any) => f.basis.environment !== 'none')
  assert.ok(known(emp).length > 0 && known(ref).length > 0)
  for (const f of known(emp)) { assert.match(f.basis.environment, /^employer_/); assert.equal(f.preliminary, false) }
  for (const f of known(ref)) { assert.equal(f.basis.environment, 'reference_unvalidated'); assert.equal(f.preliminary, true); assert.equal(f.basis.evidence, 'preliminary') }
  assert.equal(ref.hasPreliminary, true); assert.equal(emp.hasPreliminary, false)
  for (const x of run(u, ENVS[8])) if (x.status !== 'UNKNOWN') assert.equal(x.dataConfidence, 'REFERENCE_PRELIMINARY')
})

test('munkáltatói bizonytalanság („nem tudom” / „helyzettől függ”): tisztázandó kérdés, nem nehézség és nem egyezés', () => {
  for (const w of [ENVS[5], ENVS[6]]) for (const u of USERS) {
    const res = run(u, w)
    for (const code of w.employerUnknown!.keys()) assert.equal(res.find((x) => x.subDimensionCode === code)!.status, 'UNKNOWN')
  }
})

test('nincs rangsor: egy felhasználó eredménye független attól, hány és milyen más profil szerepel ugyanabban a futásban', () => {
  const w = ENVS[11]
  const alone = run(USERS[13], w)
  for (const u of USERS) run(u, w)
  assert.deepEqual(run(USERS[13], w), alone)
})
