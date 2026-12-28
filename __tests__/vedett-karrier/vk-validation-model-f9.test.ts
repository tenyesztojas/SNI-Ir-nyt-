import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DecisionInput, BulkInput, precheckDecision, isHomogeneous, applyFilter, progress, nextItem, exportCsv, parseCsv, checkReimport, FilterInput,
  type ValidationItem, type CurrentDecision,
} from '../../lib/vedett-karrier/validation/model.ts'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const mk = (n: number, o: Partial<ValidationItem> = {}): ValidationItem => ({
  id: uuid(n), item_key: n.toString(16).padStart(12, '0'), item_type: 'environment', job_family_slug: n % 2 ? 'irodai' : 'raktar',
  sub_dimension_code: 'env_noise', skill_code: null, proposed_value: 3, data_status: 'value', provenance_kind: 'source_transformed',
  source_id: 'onet-31.0', source_element: '4.C.2.a.1.a', source_value: { mean: 3.2 }, transformation: 'onet_cx_band_v1',
  uncertainty: 'medium', method_category: 2, notes: null, row_checksum: n.toString(16).padStart(16, 'a'), ...o,
})
const dec = (item: ValidationItem, decision: CurrentDecision['decision']): [string, CurrentDecision] =>
  [item.id, { item_id: item.id, expert_user_id: uuid(999), decision, version: 1, created_at: '2026-12-23T00:00:00Z' }]

test('döntés-séma: MODOSIT érték nélkül, érték nem-MODOSIT mellett, indoklás hiánya → elutasítva', () => {
  assert.equal(DecisionInput.safeParse({ itemId: uuid(1), decision: 'MODOSIT', rationale: 'xyz' }).success, false)
  assert.equal(DecisionInput.safeParse({ itemId: uuid(1), decision: 'JOVAHAGY', proposedValue: 2 }).success, false)
  assert.equal(DecisionInput.safeParse({ itemId: uuid(1), decision: 'ELUTASIT' }).success, false)
  assert.equal(DecisionInput.safeParse({ itemId: uuid(1), decision: 'JOVAHAGY' }).success, true)
  assert.equal(DecisionInput.safeParse({ itemId: uuid(1), decision: 'MODOSIT', proposedValue: 2, rationale: 'csendesebb' }).success, true)
  assert.equal(DecisionInput.safeParse({ itemId: 'nem-uuid', decision: 'JOVAHAGY' }).success, false)
  assert.equal(DecisionInput.safeParse({ itemId: uuid(1), decision: 'AUTO_PASS' }).success, false, 'nincs automatikus jóváhagyási érték')
  assert.equal(DecisionInput.safeParse({ itemId: uuid(1), decision: 'JOVAHAGY', extra: 1 }).success, false, 'strict séma')
})

test('előellenőrzés: ismeretlen tétel nem fogadható el; magas bizonytalanság → forrásmegjegyzés kell', () => {
  const ok = DecisionInput.parse({ itemId: uuid(1), decision: 'JOVAHAGY' })
  assert.match(precheckDecision(mk(1, { data_status: 'unknown', proposed_value: null }), ok) ?? '', /Érték nélküli/)
  assert.match(precheckDecision(mk(1, { uncertainty: 'high' }), ok) ?? '', /forrásmegjegyzés/)
  assert.match(precheckDecision(mk(1, { provenance_kind: 'professional_inference' }), ok) ?? '', /forrásmegjegyzés/)
  assert.equal(precheckDecision(mk(1, { uncertainty: 'high' }), DecisionInput.parse({ itemId: uuid(1), decision: 'JOVAHAGY', sourceNote: 'mérés' })), null)
  assert.equal(precheckDecision(mk(1), ok), null)
})

test('tömeges döntés: homogenitás, explicit megerősítés, MODOSIT tiltva, 2–200 tétel', () => {
  assert.equal(isHomogeneous([mk(1), mk(2)]), true)
  assert.equal(isHomogeneous([mk(1), mk(2, { sub_dimension_code: 'env_light' })]), false)
  assert.equal(isHomogeneous([mk(1), mk(2, { transformation: 'mas' })]), false)
  assert.equal(isHomogeneous([mk(1), mk(2, { data_status: 'unknown', proposed_value: null })]), false)
  assert.equal(isHomogeneous([mk(1)]), false)
  const base = { itemIds: [uuid(1), uuid(2)], decision: 'JOVAHAGY', rationale: 'azonos forrás' }
  assert.equal(BulkInput.safeParse(base).success, false, 'megerősítés nélkül elutasítva')
  assert.equal(BulkInput.safeParse({ ...base, confirmHomogeneous: true }).success, true)
  assert.equal(BulkInput.safeParse({ ...base, decision: 'MODOSIT', confirmHomogeneous: true }).success, false)
  assert.equal(BulkInput.safeParse({ ...base, itemIds: Array.from({ length: 201 }, (_, i) => uuid(i)), confirmHomogeneous: true }).success, false)
})

test('szűrés, rendezés (bizonytalanság szerint), előrehaladás és következő tétel', () => {
  const items = [mk(1, { uncertainty: 'low' }), mk(2, { uncertainty: 'high' }), mk(3, { uncertainty: null }), mk(4, { uncertainty: 'medium', job_family_slug: 'kert' })]
  const mine = new Map([dec(items[1], 'JOVAHAGY'), dec(items[2], 'ELUTASIT')])
  const f = FilterInput.parse({ status: 'all' })
  assert.deepEqual(applyFilter(items, mine, f).map(i => i.uncertainty), ['high', 'medium', 'low', null])
  assert.deepEqual(applyFilter(items, mine, FilterInput.parse({})).map(i => i.id), [items[3].id, items[0].id], 'alapból a függők')
  assert.deepEqual(applyFilter(items, mine, FilterInput.parse({ status: 'all', family: 'kert' })).map(i => i.id), [items[3].id])
  assert.deepEqual(applyFilter(items, mine, FilterInput.parse({ status: 'all', q: 'RAKTAR' })).map(i => i.id), [items[1].id], 'kis-nagybetű független keresés')
  assert.deepEqual(progress(items, mine), { total: 4, pending: 2, accepted: 1, modified: 0, rejected: 1, unknown_kept: 0, review: 0, decided: 2 })
  assert.equal(nextItem(items, mine)?.id, items[3].id, 'a legbizonytalanabb függő tétel')
  assert.equal(nextItem([items[1]], mine), null)
  assert.deepEqual(FilterInput.parse({ status: 'hekk' }), { status: 'pending', unc: 'all', sort: 'uncertainty', group: 'none', p: 0 }, 'érvénytelen szűrő → biztonságos alapérték')
})

test('CSV export → visszaimport kerek út; módosított sor, ismeretlen sor, duplikátum → hiba; üres döntés → kihagyva', () => {
  const items = [mk(1), mk(2, { uncertainty: 'high' }), mk(3, { data_status: 'unknown', proposed_value: null, notes: 'idézőjel "és" pontosvessző;' })]
  const csv = exportCsv(items, new Map())
  assert.ok(csv.startsWith('\uFEFF') && csv.includes('\r\n'))
  const rows = parseCsv(csv)
  assert.equal(rows.length, 4)
  const head = rows[0], ix = (c: string) => head.indexOf(c)
  const set = (r: string[], c: string, v: string) => { r[ix(c)] = v }
  set(rows[1], 'dontes', 'MODOSIT'); set(rows[1], 'javasolt_ertek', '2'); set(rows[1], 'indoklas', 'csendesebb')
  set(rows[2], 'dontes', 'JOVAHAGY'); set(rows[2], 'forras_megjegyzes', 'helyszíni mérés')
  const enc = (rs: string[][]) => rs.map(r => r.map(c => /[";\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(';')).join('\r\n')
  const ok = checkReimport(enc(rows), items)
  assert.equal(ok.errors.length, 0, JSON.stringify(ok.errors))
  assert.equal(ok.valid.length, 2); assert.equal(ok.skipped, 1)
  assert.equal(ok.valid[0].input.proposedValue, 2)

  const tampered = rows.map(r => [...r]); set(tampered[1], 'sor_ellenorzo', 'ffffffffffffffff')
  assert.match(checkReimport(enc(tampered), items).errors[0].message, /ellenőrzőösszege/)
  const foreign = rows.map(r => [...r]); set(foreign[1], 'sor_id', 'deadbeef0000')
  assert.match(checkReimport(enc(foreign), items).errors[0].message, /Ismeretlen/)
  assert.match(checkReimport(enc([...rows, rows[1]]), items).errors[0].message, /többször/)
  const bad = rows.map(r => [...r]); set(bad[3], 'dontes', 'JOVAHAGY')
  assert.match(checkReimport(enc(bad), items).errors[0].message, /Érték nélküli/, 'ismeretlen tétel elfogadása visszaimportnál is tiltott')
  const noHigh = rows.map(r => [...r]); set(noHigh[2], 'forras_megjegyzes', '')
  assert.match(checkReimport(enc(noHigh), items).errors[0].message, /forrásmegjegyzés/)
  assert.match(checkReimport('a;b\r\n1;2', items).errors[0].message, /Hiányzó oszlop/)
  assert.match(checkReimport('', items).errors[0].message, /Üres/)
})

test('F9 CSRF: azonos eredetű űrlapküldés ellenőrzése (fail-closed)', async () => {
  const { isSameOriginRequest } = await import('../../lib/vedett-karrier/validation/same-origin.ts')
  const h = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null })
  assert.equal(isSameOriginRequest(h({ 'sec-fetch-site': 'same-origin', origin: 'null' })), true, 'no-referrer mellett az Origin „null”')
  assert.equal(isSameOriginRequest(h({ 'sec-fetch-site': 'cross-site', origin: 'http://a.test', host: 'a.test' })), false)
  assert.equal(isSameOriginRequest(h({ 'sec-fetch-site': 'same-site', host: 'a.test' })), false)
  assert.equal(isSameOriginRequest(h({ origin: 'http://a.test:3000', host: 'a.test:3000' })), true)
  assert.equal(isSameOriginRequest(h({ origin: 'null', host: 'a.test' })), false)
  assert.equal(isSameOriginRequest(h({ referer: 'https://evil.test/x', host: 'a.test' })), false)
  assert.equal(isSameOriginRequest(h({ host: 'a.test' })), false)
})
