// Referenciaadat-lefedettségi audit – szintetikus bemenettel (a valódi csomag nincs a repóban). Értéket nem állít elő.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { auditPackage, renderReport, KIND_CAT } from '../../scripts/vk-test-env/reference-coverage-audit.mjs'
import { VKMM_SUB_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'

const mapping = JSON.parse(readFileSync('docs/vedett-karrier/reference/v06-source-mapping.json', 'utf8'))
const fixture = JSON.parse(readFileSync('supabase/tests/fixtures/vk-reference-synthetic.json', 'utf8'))

test('v0.6 forrás-leképezés: mind az 51 aktív aldimenzió, érvényes kategória, kitalált O*NET-azonosító nélkül', () => {
  const codes = VKMM_SUB_DIMENSIONS.map(s => s.code).sort()
  assert.deepEqual(Object.keys(mapping.sub_dimensions).sort(), codes)
  for (const [k, m] of Object.entries(mapping.sub_dimensions) as [string, { cat: number, onet: string[], why: string }][]) {
    assert.ok([1, 2, 3, 4].includes(m.cat), k); assert.ok(m.why, k)
    for (const e of m.onet) assert.doesNotMatch(e, /\d\.[A-Z]\.\d/, `${k}: elemazonosító nem kerülhet be ellenőrzés nélkül`)
    if (m.cat === 4) assert.equal(m.onet.length, 0, `${k}: 4. kategóriához nincs forráselem`)
    if (m.cat === 2) assert.ok(m.onet.length > 0, `${k}: 2. kategóriához forráselem kell`)
  }
  assert.match(mapping.status, /nem validált/)
})
test('audit: darabszámok, ismeretlen ≠ érték, eredet → kategória, v0.6-lehetőség', () => {
  const a = auditPackage(fixture, mapping, VKMM_SUB_DIMENSIONS)
  assert.deepEqual(a.totals, { entries: 3, value: 2, unknown: 1 })
  assert.equal(a.families.get('admin-strukturalt').value, 2)
  assert.equal(a.subDimensions.get('env_light').unknown, 1)
  assert.equal(a.potential[mapping.sub_dimensions.env_light.cat], 1)   // az egyetlen ismeretlen bejegyzés kategóriája
  assert.equal(a.byCurrentCat[KIND_CAT.source_transformed], 1)
  assert.equal(a.sources.get('synthetic').value, 2)
  const md = renderReport(a, mapping, VKMM_SUB_DIMENSIONS)
  assert.match(md, /Értéket, súlyt, szakmai jóváhagyást nem állít elő/)
  assert.match(md, /\| env_noise \| Zajszint \| 1\/1 \| 2 – dokumentált transzformáció/)
})
test('audit: státusz „value” érték nélkül ismeretlennek számít, ismeretlen aldimenziókód jelzett', () => {
  const d = structuredClone(fixture)
  d.job_family_env_profile[0].entries.push({ sub_dimension_code: 'env_noise_x', status: 'value', typical_ordinal: 1, provenance: { kind: 'unknown', validation_status: 'unvalidated' } })
  d.job_family_env_profile[0].entries.push({ sub_dimension_code: 'env_crowding', status: 'value', provenance: { kind: 'unknown', validation_status: 'unvalidated' } })
  const a = auditPackage(d, mapping, VKMM_SUB_DIMENSIONS)
  assert.equal(a.totals.value, 2); assert.deepEqual(a.unknownSubs, ['env_noise_x'])
  assert.match(renderReport(a, mapping, VKMM_SUB_DIMENSIONS), /ismeretlen aldimenziókód: env_noise_x/)
})
