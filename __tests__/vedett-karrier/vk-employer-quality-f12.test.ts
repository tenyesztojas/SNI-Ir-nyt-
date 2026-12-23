import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assessQuality, isKeyCondition } from '../../lib/vedett-karrier/employer/quality.ts'
import { register } from 'node:module'
// a completion.ts kiterjesztés nélkül importál → a projekt SWC-betöltőjével töltjük be (új függőség nélkül)
register('../../scripts/vk-test-env/render/tsx-loader.mjs', import.meta.url)
const { computeProfileCompletionPct, isCompletionSufficientForActivation } = await import('../../lib/vedett-karrier/employer/completion.ts')
import { computeCompatibility } from '../../lib/vedett-karrier/compatibility/engine.ts'
import { explainAll } from '../../lib/vedett-karrier/compatibility/explain.ts'
import { VKMM_SUB_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'
import { SYNTHETIC_WORKPLACES, envRowsFor } from './fixtures/synthetic-workplaces.ts'

const SUBS = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)

test('12 szintetikus munkahely: lefedettség, kitöltöttség és aktiválhatóság összhangban', () => {
  assert.equal(SYNTHETIC_WORKPLACES.length, 12)
  for (const w of SYNTHETIC_WORKPLACES) {
    const rows = envRowsFor(w)
    const q = assessQuality(rows as never, SUBS)
    assert.equal(q.total, 51, w.key)
    assert.equal(q.filled, rows.length, w.key)
    assert.equal(q.confirmed + q.selfReported, q.filled, w.key)
    assert.equal(computeProfileCompletionPct(rows as never), Math.round(q.filled / 51 * 100), `${w.key}: a kitöltöttség ugyanazt méri`)
    assert.equal(q.byDimension.reduce((a, d) => a + d.filled, 0), q.filled, w.key)
    assert.equal(q.level, w.expectLevel, `${w.key}: pontos minőségi szint`)
    if (w.coverage === 1) assert.equal(q.level, 'detailed', w.key)
    if (w.coverage <= 0.5) assert.equal(q.level, 'thin', w.key)
    if (w.coverage < 0.8) assert.equal(isCompletionSufficientForActivation(computeProfileCompletionPct(rows as never)), false, `${w.key}: a kapu nem lazult`)
  }
})

test('javaslatok: üres területek, hiányzó kulcskörülmények, csak becsült értékek, magyarázat nélküli kulcsértékek', () => {
  const empty = assessQuality([], SUBS)
  assert.equal(empty.level, 'thin'); assert.equal(empty.filled, 0)
  assert.equal(empty.hints.filter(h => h.kind === 'missing_dimension').length, 10, 'mind a 10 terület üres')
  assert.ok(!empty.hints.some(h => h.kind === 'confirm_values'), 'üres leírásnál nincs „ellenőrizze” tanács')
  assert.deepEqual(empty.missingKey.sort(), SUBS.filter(isKeyCondition).map(s => s.code).sort())
  const garden = SYNTHETIC_WORKPLACES.find(w => w.key === 'kertészet')!
  assert.ok(assessQuality(envRowsFor(garden) as never, SUBS).hints.some(h => h.kind === 'confirm_values'), 'csak becsült értékek → ellenőrzési tanács')
  const full = assessQuality(envRowsFor(SYNTHETIC_WORKPLACES[1]) as never, SUBS)
  assert.equal(full.missingKey.length, 0); assert.ok(!full.hints.some(h => h.kind === 'missing_dimension' || h.kind === 'confirm_values'))
})

test('robosztusság: sorrend, duplikátum, inaktív/ismeretlen kód és üres érték nem torzít; false érvényes érték', () => {
  const rows = envRowsFor(SYNTHETIC_WORKPLACES[4]) as never as Parameters<typeof assessQuality>[0]
  const base = assessQuality(rows, SUBS)
  assert.deepEqual(assessQuality([...rows].reverse(), SUBS), { ...base, hints: assessQuality([...rows].reverse(), SUBS).hints })
  assert.equal(assessQuality([...rows, ...rows], SUBS).filled, base.filled)
  const junk = { ...rows[0], sub_dimension_code: 'nem_letezo_kod' }
  const blank = { ...rows[1], ordinal_value: null, categorical_value: null, boolean_value: null, frequency_value: null }
  assert.equal(assessQuality([...rows.slice(2), junk, blank], SUBS).filled, base.filled - 2)
  const boolSub = SUBS.find(s => s.value_type === 'boolean')!
  assert.equal(assessQuality([{ ...rows[0], sub_dimension_code: boolSub.code, ordinal_value: null, categorical_value: null, frequency_value: null, boolean_value: false }], SUBS).filled, 1)
})

test('12 munkahely × 12 szintetikus profil: minden eredmény kategorizált, a hiányzó adat soha nem „megfelelő”, nincs szivárgás', () => {
  const profiles = Array.from({ length: 12 }, (_, p) => SUBS.filter((_, i) => (i + p) % 4 !== 0).map(s => ({
    sub_dimension_code: s.code, importance_level: ['low', 'medium', 'high', 'essential'][(p + s.code.length) % 4], is_unknown: (p + s.code.length) % 11 === 0, user_note: null,
    preferred_max_value: s.comparison_type === 'HIGHER_IS_MORE_DEMANDING' ? 1 + p % 3 : null, acceptable_max_value: s.comparison_type === 'HIGHER_IS_MORE_DEMANDING' ? 3 + p % 3 : null,
    preferred_min_value: s.comparison_type === 'RANGE_PREFERENCE' ? 2 : null, acceptable_min_value: s.comparison_type === 'RANGE_PREFERENCE' ? 1 : null,
    preferred_categories_json: s.comparison_type === 'SET_MEMBERSHIP' ? [s.categorical_options![p % s.categorical_options!.length]] : null,
    acceptable_categories_json: s.comparison_type === 'SET_MEMBERSHIP' ? s.categorical_options!.slice(0, 2) : null,
    preferred_boolean: s.comparison_type === 'BOOLEAN_PREFERENCE' ? p % 2 === 0 : null, acceptable_boolean_json: s.comparison_type === 'BOOLEAN_PREFERENCE' ? [p % 2 === 0] : null,
    preferred_min_frequency: s.comparison_type === 'FREQUENCY_RANGE' ? s.frequency_options![0] : null, preferred_max_frequency: s.comparison_type === 'FREQUENCY_RANGE' ? s.frequency_options![1] : null,
    acceptable_min_frequency: s.comparison_type === 'FREQUENCY_RANGE' ? s.frequency_options![0] : null, acceptable_max_frequency: s.comparison_type === 'FREQUENCY_RANGE' ? s.frequency_options![2] ?? s.frequency_options![1] : null,
  })))
  let combos = 0
  for (const w of SYNTHETIC_WORKPLACES) {
    const env = envRowsFor(w); const envCodes = new Set(env.map(e => e.sub_dimension_code))
    for (const prof of profiles) {
      const res = computeCompatibility(prof as never, env as never, SUBS)
      const ov = explainAll(res, SUBS, { source: 'employer' })
      assert.equal(Object.values(ov.counts).reduce((a, b) => a + b, 0), res.length)
      for (const f of ov.findings) if (!envCodes.has(f.subDimensionCode)) assert.notEqual(f.category, 'APPEARS_SUITABLE', `${w.key}/${f.subDimensionCode}: hiányzó munkáltatói adat nem lehet „megfelelő”`)
      assert.ok(!JSON.stringify(ov).includes('BELSO-'), 'employer_note nem kerül a magyarázatba')
      combos++
    }
  }
  assert.equal(combos, 144)
})
