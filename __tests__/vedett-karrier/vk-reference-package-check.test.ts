// A v0.5 referenciacsomag offline ellenőrzője – szintetikus, sémaérvényes adattal (valódi referenciaadat nélkül).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkPackage } from '../../scripts/vk-test-env/reference-package-check.mjs'

const P = (o: object = {}) => ({ kind: 'source_transformed', source_id: 's1', validation_status: 'unvalidated', ...o })
const base = () => ({
  dataset: { id: 'synthetic', version: '0.5.0', created_at: '2026-12-01', methodology_ref: 'm', sources: [{ source_id: 's1', name: 'Szintetikus', version: '1', license: 'teszt-licenc', url: 'https://example.invalid' }] },
  job_family_skills: [{ job_family_slug: 'a', skill_code: 'k1', relevance: 'core', provenance: P() }],
  job_family_env_profile: [{ job_family_slug: 'a', notes_hu: null, entries: [
    { sub_dimension_code: 'env_noise', status: 'value', typical_ordinal: 1, provenance: P() },
    { sub_dimension_code: 'env_light', status: 'unknown', provenance: P({ kind: 'unknown', source_id: null }) }] }],
})
const desc = [{ skill_code: 'k1', description_hu: 'leírás' }]

test('érvényes szintetikus csomag: PASS, a validációs státusz csak összesítve (nincs automatikus jóváhagyás)', () => {
  const r = checkPackage(base(), desc)
  assert.deepEqual(r.errors, [])
  assert.ok(r.info.some(l => /szakértői jóváhagyás NEM automatikus.*unvalidated/.test(l)))
})
test('negatív: verzió, duplikáció, unknown értékkel, value érték nélkül, ismeretlen forrás, licenc hiánya, leírás', () => {
  const e = (mut: (d: any) => void, d2: any = desc, ev?: string) => { const d = base(); mut(d); return checkPackage(d, d2, ev).errors.join('\n') }
  assert.match(e(() => {}, desc, '0.5.1'), /verzió/)
  assert.match(e(d => d.job_family_skills.push(structuredClone(d.job_family_skills[0]))), /duplikált pár/)
  assert.match(e(d => d.job_family_env_profile.push(structuredClone(d.job_family_env_profile[0]))), /duplikált család/)
  assert.match(e(d => d.job_family_env_profile[0].entries.push(structuredClone(d.job_family_env_profile[0].entries[0]))), /duplikált aldimenzió/)
  assert.match(e(d => { d.job_family_env_profile[0].entries[1].typical_ordinal = 2 }), /"unknown" bejegyzés nem tartalmazhat értéket/)
  assert.match(e(d => { delete d.job_family_env_profile[0].entries[0].typical_ordinal }), /hiányzik az érték/)
  assert.match(e(d => { d.job_family_skills[0].provenance.source_id = 's9' }), /ismeretlen forrás s9/)
  assert.match(e(d => { d.dataset.sources[0].license = ' ' }), /licenc és URL kötelező/)
  assert.match(e(() => {}, [desc[0], desc[0]]), /duplikált kód/)
  assert.match(e(d => { d.dataset.version = 'v0.5' }), /séma/)
})
test('referencia-import: UTF-8 BOM-os (Windows-szerkesztővel mentett) JSON nem „érvénytelen JSON”, a séma-ellenőrzés fut', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path')
  const { runImport } = await import('../../scripts/vk-test-env/import-reference-data.mjs')
  const f = join(mkdtempSync(join(tmpdir(), 'vkbom-')), 'vk-reference-data-v1.json'); writeFileSync(f, '\uFEFF{}')
  const r = await runImport({ file: f, apply: false, client: null })
  assert.equal(r.ok, false); assert.ok(!r.errors.some((e: string) => e.startsWith('Érvénytelen JSON')), r.errors.join('; '))
})
