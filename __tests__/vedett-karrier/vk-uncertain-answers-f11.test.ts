/**
 * F11/F10 – bizonytalan válaszok („Nem tudom”, „Helyzettől függ”, „Nem szeretnék válaszolni”; munkáltató: „Nem tudjuk”,
 * „Helyzettől függ”). Mind az 51 aktív aldimenzión és minden okkal:
 *  • soha nem lesz belőle negatív megállapítás (LOAD_POINT/CLARIFY), nulla vagy implicit hozzájárulás
 *  • a munkáltatói jelzés csak konkrét munkahelyi adatnál jelenik meg; referenciaadattal nem keveredik
 *  • a magyarázat megmondja, mi hiányzik, és mire érdemes rákérdezni
 *  • az adatminőség nem javul a jelzéstől; a meglévő profilok verzióhash-e változatlan
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
register('../../scripts/vk-test-env/render/tsx-loader.mjs', import.meta.url)
const { computeCompatibility } = await import('../../lib/vedett-karrier/compatibility/engine.ts')
const { explainAll, missingInfo, UNKNOWN_MARK_HU } = await import('../../lib/vedett-karrier/compatibility/explain.ts')
const { assessQuality, isKeyCondition } = await import('../../lib/vedett-karrier/employer/quality.ts')
const { unknownSentence } = await import('../../lib/vedett-karrier/profile/summary.ts')
const { computeProfileVersionHash } = await import('../../lib/vedett-karrier/profile/hash.server.ts')
const { SaveDimensionSchema } = await import('../../lib/vedett-karrier/profile/validation.ts')
import { VKMM_SUB_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'
import { SYNTHETIC_WORKPLACES, envRowsFor } from './fixtures/synthetic-workplaces.ts'

const SUBS = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)
const FULL = envRowsFor(SYNTHETIC_WORKPLACES[1]) as never[]   // 100% lefedettség
const REASONS = [null, 'dont_know', 'depends', 'prefer_not'] as const
const unknownRow = (code: string, reason: (typeof REASONS)[number]) => ({
  sub_dimension_code: code, importance_level: 'essential', is_unknown: true, unknown_reason: reason, user_note: null,
  preferred_max_value: null, acceptable_max_value: null, preferred_min_value: null, acceptable_min_value: null,
  preferred_categories_json: null, acceptable_categories_json: null, preferred_boolean: null, acceptable_boolean_json: null,
  preferred_min_frequency: null, preferred_max_frequency: null, acceptable_min_frequency: null, acceptable_max_frequency: null,
}) as never

test('felhasználói bizonytalan válasz: 51 aldimenzió × 4 ok → soha nem negatív, nem pontszám, „nincs következtetés”', () => {
  assert.equal(SUBS.length, 51)
  for (const reason of REASONS) {
    const rows = SUBS.map(s => unknownRow(s.code, reason))
    const res = computeCompatibility(rows, FULL, SUBS)
    assert.equal(res.length, 51)
    for (const r of res) {
      assert.ok(!['LOAD_POINT', 'CLARIFY', 'STRONG_FIT', 'ACCEPTABLE'].includes(r.status), `${r.subDimensionCode}/${reason}: ${r.status}`)
      assert.equal(r.status, 'UNKNOWN')
    }
    const ov = explainAll(res, SUBS, { source: 'employer', userUnknownReason: new Map(reason ? SUBS.map(s => [s.code, reason]) : []) })
    assert.equal(ov.counts.POSSIBLE_DIFFICULTY + ov.counts.NEEDS_DISCUSSION, 0)
    assert.equal(ov.counts.INSUFFICIENT_INFO, 51)
    for (const f of ov.findings) {
      assert.equal(f.basis.preference, 'user_unknown')
      if (reason) assert.deepEqual(f.unknownMark, { side: 'user', reason })
      else assert.equal(f.unknownMark, undefined, 'a régi jelentés (ok nélkül) változatlan')
    }
    assert.equal(missingInfo(ov).userUnanswered.length, 51)
    assert.ok(!('score' in ov) && !('total' in ov), 'nincs összesített pontszám')
  }
})

test('munkáltatói „nem tudjuk / helyzettől függ”: semleges, kérdezhető, és csak konkrét munkahelyi adatnál jelenik meg', () => {
  const user = SUBS.map(s => ({ ...unknownRow(s.code, null), is_unknown: false, importance_level: 'high', preferred_max_value: 3, acceptable_max_value: 4,
    preferred_min_value: 1, acceptable_min_value: 1, preferred_categories_json: s.categorical_options?.slice(0, 1) ?? null, acceptable_categories_json: s.categorical_options ?? null,
    preferred_boolean: true, acceptable_boolean_json: [true, false], preferred_min_frequency: s.frequency_options?.[0] ?? null, preferred_max_frequency: s.frequency_options?.at(-1) ?? null,
    acceptable_min_frequency: s.frequency_options?.[0] ?? null, acceptable_max_frequency: s.frequency_options?.at(-1) ?? null })) as never[]
  for (const reason of ['dont_know', 'varies'] as const) {
    const marked = new Map(SUBS.map(s => [s.code, reason]))
    const res = computeCompatibility(user, [], SUBS)     // jelzett aldimenzióhoz nincs értéksor
    const ov = explainAll(res, SUBS, { source: 'employer', employerUnknown: marked })
    assert.equal(ov.counts.UNKNOWN_CONDITION, 51)
    for (const f of ov.findings) {
      assert.deepEqual(f.unknownMark, { side: 'employer', reason })
      const sub = SUBS.find(s => s.code === f.subDimensionCode)!
      assert.equal(f.questionKey, sub.clarification_key ?? undefined, `${f.subDimensionCode}: a seed kérdés-kulcsa (ha van) megjelenik`)
    }
    const mi = missingInfo(ov); assert.equal(mi.employerMarked.length, 51); assert.equal(mi.employerNoData.length, 0)
    assert.ok(UNKNOWN_MARK_HU.employer[reason].length > 20)
    // referencia-forrásnál a munkáltatói jelzés NEM jelenik meg (nem mosódik össze a munkakörcsalád-referenciával)
    const ref = explainAll(res, SUBS, { source: 'reference', employerUnknown: marked })
    assert.ok(ref.findings.every(f => f.unknownMark === undefined))
  }
  // ha van érték, a régi jelzés nem írja felül
  const withVal = explainAll(computeCompatibility(user, FULL, SUBS), SUBS, { source: 'employer', employerUnknown: new Map(SUBS.map(s => [s.code, 'varies' as const])) })
  assert.ok(withVal.findings.every(f => f.unknownMark === undefined))
})

test('adatminőség: a jelzés nem számít kitöltöttnek, és a szintet nem javítja', () => {
  // A seedben jelenleg EGYIK aldimenzió sem kulcskörülmény (mind low/medium) – szakmai döntésig ez így marad.
  // A logikát csak a teszten belül, SZINTETIKUSAN kijelölt kulcskörülményekkel ellenőrizzük.
  assert.equal(SUBS.filter(isKeyCondition).length, 0)
  const SUBS_K = SUBS.map((s, i) => i % 10 === 0 ? { ...s, sensitive_risk: 'high' as const } : s)
  const keys = SUBS_K.filter(isKeyCondition).map(s => s.code)
  assert.ok(keys.length >= 5)
  const rows = (FULL as { sub_dimension_code: string }[]).filter(r => !keys.includes(r.sub_dimension_code)) as never[]
  const without = assessQuality(rows, SUBS_K)
  const withMarks = assessQuality(rows, SUBS_K, keys)
  assert.equal(withMarks.filled, without.filled)
  assert.equal(withMarks.level, without.level, 'a „nem tudjuk” jelzés nem emeli a minőségi szintet')
  assert.deepEqual(withMarks.markedUnknown, [...keys].sort())
  assert.equal(withMarks.missingKey.length, 0, 'tudatosan jelölt körülmény nem „elfelejtett”')
  assert.ok(withMarks.hints.some(h => h.kind === 'marked_unknown'))
  // értékkel rendelkező aldimenzió jelzése figyelmen kívül marad
  assert.deepEqual(assessQuality(FULL, SUBS, [SUBS[0].code]).markedUnknown, [])
})

test('szövegek: ok szerinti mondat; a „nem szeretnék válaszolni” nem tartalmaz következtetést', () => {
  const sub = SUBS[0]
  assert.match(unknownSentence({ unknown_reason: null }, sub), /még nincs tapasztalatod/)
  assert.match(unknownSentence({ unknown_reason: 'dont_know' }, sub), /még nincs tapasztalatod/)
  assert.match(unknownSentence({ unknown_reason: 'depends' }, sub), /helyzettől függ/)
  const pn = unknownSentence({ unknown_reason: 'prefer_not' }, sub)
  assert.match(pn, /nem kívántál válaszolni/); assert.doesNotMatch(pn, /nehéz|probléma|nem bírod|kerül/i)
})

test('verzióhash: ok nélküli (régi) sorok hash-e változatlan; az ok megváltoztatja', () => {
  const old = [{ ...(unknownRow(SUBS[0].code, null) as object) }] as never[]
  const legacy = [{ ...(old[0] as object) }] as Record<string, unknown>[]; delete legacy[0].unknown_reason
  assert.equal(computeProfileVersionHash(old), computeProfileVersionHash(legacy as never[]), 'a meglévő profilok hash-e nem változik')
  assert.notEqual(computeProfileVersionHash([unknownRow(SUBS[0].code, 'depends')]), computeProfileVersionHash(old))
})

test('validáció: csak az engedett okok; ok nem adható meg érték mellett hatással', () => {
  const hi = SUBS.find(s => s.comparison_type === 'HIGHER_IS_MORE_DEMANDING')!
  const base = { careerProfileId: '00000000-0000-4000-8000-000000000001', subDimensionCode: hi.code, importanceLevel: 'medium', unknown: true, userNote: null, comparisonType: hi.comparison_type, preferred_max_value: null, acceptable_max_value: null }
  for (const r of ['dont_know', 'depends', 'prefer_not', null]) assert.ok(SaveDimensionSchema.safeParse({ ...base, unknownReason: r }).success, String(r))
  assert.ok(!SaveDimensionSchema.safeParse({ ...base, unknownReason: 'no' }).success)
})
