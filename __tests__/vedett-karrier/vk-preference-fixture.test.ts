// Tesztfixture-preferenciák: minden aktív VKMM-aldimenzióra a trigger (validate_career_profile_dimension_type) szabályai
// szerint érvényesek. Regresszió: acf415d Windows – RANGE_PREFERENCE aldimenzióra hiányzó min mezők → P0001.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preferenceColumns } from '../../scripts/e2e/_vkmm-preference-fixture.mjs'
import { VKMM_SUB_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'

type Sub = { comparison_type: string, ordinal_min?: number, ordinal_max?: number, categorical_labels?: Record<string, string>, frequency_options?: string[] }
const P = (c: Record<string, unknown>, k: string) => (c[k] === undefined ? null : c[k])
const arr = (v: unknown) => JSON.parse(String(v)) as unknown[]
const ORD = ['preferred_max_value', 'acceptable_max_value', 'preferred_min_value', 'acceptable_min_value']
// a trigger szabályainak tükre (a valódi triggerrel: scripts/vk-test-env/preference-fixture-db-test.mjs)
function triggerOk(s: Sub, c: Record<string, unknown>): string | null {
  switch (s.comparison_type) {
    case 'HIGHER_IS_MORE_DEMANDING':
      if (P(c, 'preferred_min_value') !== null || P(c, 'acceptable_min_value') !== null) return 'HI: min tilos'
      if (P(c, 'preferred_max_value') === null || P(c, 'acceptable_max_value') === null) return 'HI: max kell'
      return (c.preferred_max_value as number) <= (c.acceptable_max_value as number) ? null : 'HI: preferred > acceptable'
    case 'RANGE_PREFERENCE':
      for (const k of ORD) if (P(c, k) === null) return `RP: ${k} kell`
      if ((c.preferred_min_value as number) < (c.acceptable_min_value as number) || (c.preferred_max_value as number) > (c.acceptable_max_value as number)) return 'RP: preferred nincs az acceptable-ben'
      for (const k of ORD) { const v = c[k] as number; if (v < (s.ordinal_min ?? 1) || v > (s.ordinal_max ?? 5)) return `RP: ${k} tartományon kívül` }
      return null
    case 'SET_MEMBERSHIP': {
      const p = arr(c.preferred_categories_json), a = arr(c.acceptable_categories_json), keys = Object.keys(s.categorical_labels ?? {})
      if (!p.every(x => a.includes(x))) return 'SM: preferred nincs az acceptable-ben'
      return [...p, ...a].every(x => keys.includes(String(x))) ? null : 'SM: nem definiált kategória'
    }
    case 'BOOLEAN_PREFERENCE':
      if (P(c, 'acceptable_boolean_json') === null) return 'BP: acceptable kell'
      return c.preferred_boolean === null || arr(c.acceptable_boolean_json).includes(c.preferred_boolean) ? null : 'BP: preferred nincs az acceptable-ben'
    case 'FREQUENCY_RANGE': {
      const o = s.frequency_options ?? [], i = (k: string) => o.indexOf(String(c[k]))
      if (['preferred_min_frequency', 'preferred_max_frequency', 'acceptable_min_frequency', 'acceptable_max_frequency'].some(k => i(k) < 0)) return 'FR: nem definiált opció'
      return i('acceptable_min_frequency') <= i('preferred_min_frequency') && i('preferred_min_frequency') <= i('preferred_max_frequency') && i('preferred_max_frequency') <= i('acceptable_max_frequency') ? null : 'FR: sorrend'
    }
  }
  return 'ismeretlen típus'
}

test('preferencia-fixture: mind az 51 aldimenzió és mind az 5 összehasonlítási típus érvényes a trigger szabályai szerint', () => {
  const types = new Set<string>()
  for (const s of VKMM_SUB_DIMENSIONS) {
    types.add(s.comparison_type)
    assert.equal(triggerOk(s as Sub, preferenceColumns(s)), null, s.code)
  }
  assert.deepEqual([...types].sort(), ['BOOLEAN_PREFERENCE', 'FREQUENCY_RANGE', 'HIGHER_IS_MORE_DEMANDING', 'RANGE_PREFERENCE', 'SET_MEMBERSHIP'])
})
test('preferencia-fixture: a korábbi (értéktípus-alapú) fixture RANGE_PREFERENCE-re érvénytelen – a gyökérok reprodukálva', () => {
  const rp = VKMM_SUB_DIMENSIONS.find(s => s.code === 'autonomy_decision')!
  assert.equal(rp.value_type, 'ordinal'); assert.equal(rp.comparison_type, 'RANGE_PREFERENCE')
  assert.match(String(triggerOk(rp as Sub, { preferred_max_value: 2, acceptable_max_value: 3 })), /RP: .* kell/)
  assert.equal(triggerOk(rp as Sub, preferenceColumns(rp)), null)
})
test('preferencia-fixture: ismeretlen típus vagy hiányos definíció hibát dob (nincs csendes kihagyás)', () => {
  assert.throws(() => preferenceColumns({ code: 'x', comparison_type: 'UJ' }), /ismeretlen összehasonlítási típus/)
  assert.throws(() => preferenceColumns({ code: 'x', comparison_type: 'SET_MEMBERSHIP' }), /kategóriák nélkül/)
  assert.throws(() => preferenceColumns({ code: 'x', comparison_type: 'FREQUENCY_RANGE', frequency_options: ['a'] }), /opciók nélkül/)
})
test('a referencia-E2E a definíció-alapú fixture-t használja (nem értéktípus szerint tölt)', async () => {
  const { readFileSync } = await import('node:fs')
  const s = readFileSync('scripts/e2e/vedett-karrier-reference-e2e.mjs', 'utf8')
  assert.match(s, /const cols = preferenceColumns\(SUB\.get\(code\)\)/)
  assert.doesNotMatch(s, /s\.value_type === 'ordinal' \? \{ preferred_max_value/)
})
test('futtatók: a preferencia-fixture DB-teszt a referencia-E2E előtt fut (Windows és Linux)', async () => {
  const { readFileSync } = await import('node:fs')
  for (const f of ['scripts/vk-test-env/run-e2e-windows.ps1', 'scripts/vk-test-env/run-local-docker.sh']) {
    const s = readFileSync(f, 'utf8'), i = s.indexOf('preference-fixture-db-test.mjs'), j = s.indexOf('vedett-karrier-reference-e2e.mjs')
    assert.ok(i > 0 && j > i, f)
  }
})
test('frissítő: a SHA256-fájl <bundle>.sha256, .sha256.txt és .bundle nélküli .sha256.txt néven is elfogadott, soronként a bundle nevére', async () => {
  const { readFileSync } = await import('node:fs')
  const s = readFileSync('scripts/vk-release/vk-update.ps1', 'utf8')
  assert.match(s, /"\$Bundle\.sha256", "\$Bundle\.sha256\.txt", \(\$Bundle -replace '\\\.bundle\$', '\.sha256\.txt'\)/)
  assert.match(s, /nincs sor ehhez: \$bn/)
  assert.match(s, /\^\[0-9a-fA-F\]\{64\}\$/)
})
