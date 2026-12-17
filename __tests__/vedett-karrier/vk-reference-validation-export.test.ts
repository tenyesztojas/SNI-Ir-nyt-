// Szakértői validációs export – SZINTETIKUS tesztfixture (nem referenciaadat, nem szakmai érték).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildRows, toCsv, APPROVAL } from '../../scripts/vk-test-env/reference-validation-export.mjs'

const fx = {
  dataset: { id: 'fixture', version: '0', sources: [{ source_id: 'S1', title: 'Teszt forrás; "idézet"', license: 'teszt' }] },
  job_family_skills: [{ job_family_slug: 'fam-a', skill_code: 'sk1', provenance: { source_id: 'S1', confidence: 'low' } }],
  job_family_env_profile: [{ job_family_slug: 'fam-a', entries: [
    { sub_dimension_code: 'zaj', status: 'value', typical_ordinal: 2, provenance: { source_id: 'S1' } },
    { sub_dimension_code: 'feny', status: 'unknown', provenance: { source_id: 'S1', note: 'nincs adat' } }] }],
}
test('export: forrás, érték, bizonytalanság és jóváhagyás külön; ismeretlen = üres; mindig NEM VALIDÁLT', () => {
  const rows = buildRows(fx)
  assert.equal(rows.length, 4)
  assert.ok(rows.slice(1).every(r => r[9] === APPROVAL))
  const unk = rows.find(r => r[2] === 'feny')!; assert.equal(unk[3], ''); assert.equal(unk[4], 'unknown')
  assert.equal(rows.find(r => r[2] === 'zaj')![3], 2)
  assert.deepEqual(rows[1][8], { confidence: 'low' })
  const c = toCsv(rows); assert.ok(c.startsWith('\uFEFF')); assert.match(c, /"Teszt forrás; ""idézet"""/)
  assert.doesNotMatch(c, /pontsz|rangsor|alkalmass/i)
})

test('akadálymentesség: a Karrier UI-ban nincs 4,5:1 alatti szürke szövegszín (text-gray-300/400 fehér háttéren)', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs')
  const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = `${d}/${n}`; return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') ? [p] : [] })
  const bad = ['app/vedett-karrier', 'app/admin/vedett-karrier', 'components/vedett-karrier'].flatMap(walk)
    .filter(f => /(?<![:\w-])text-gray-(300|400)\b/.test(readFileSync(f, 'utf8')))
  assert.deepEqual(bad, [])
})
