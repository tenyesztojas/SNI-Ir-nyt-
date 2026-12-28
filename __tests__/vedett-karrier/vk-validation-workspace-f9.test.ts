// F9 – szakértői munkafelület: szűrés/keresés/csoportosítás/lapozás, állapotok, tömeges előnézet, CSV-injekció elleni védelem,
// import-ellenőrzés (séma, hibás sorok, duplikáció). Tiszta logika, DB nélkül.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FilterInput, applyFilter, groupItems, paginate, progress, ratio, itemState, bulkPreview, exportCsv, parseCsv, checkReimport,
  neutralizeCell, unneutralizeCell, sameAsCurrent, toImportRows, DecisionInput, STATE_LABEL_HU, NO_SOURCE, DECISION_LABEL_HU,
  type ValidationItem, type CurrentDecision,
} from '../../lib/vedett-karrier/validation/model.ts'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const mk = (n: number, o: Partial<ValidationItem> = {}): ValidationItem => ({
  id: uuid(n), item_key: n.toString(16).padStart(12, '0'), item_type: 'environment', job_family_slug: ['irodai', 'raktar', 'kert'][n % 3],
  sub_dimension_code: ['env_noise', 'env_light'][n % 2], skill_code: null, proposed_value: 3, data_status: 'value', provenance_kind: 'source_transformed',
  source_id: n % 4 === 0 ? null : 'onet', source_element: '4.C.2.a.1.a', source_value: { mean: 3.2 }, transformation: 'onet_cx_band_v1',
  uncertainty: (['low', 'medium', 'high', null] as const)[n % 4], method_category: 2, notes: null, row_checksum: n.toString(16).padStart(16, 'a'), ...o,
})
const cur = (item: ValidationItem, decision: CurrentDecision['decision'], extra: Partial<CurrentDecision> = {}): [string, CurrentDecision] =>
  [item.id, { item_id: item.id, expert_user_id: uuid(999), decision, version: 1, created_at: '2026-12-28T00:00:00Z', proposed_value: null, rationale: null, source_note: null, ...extra }]
const ITEMS = Array.from({ length: 24 }, (_, k) => mk(k + 1))
const NAMES: Record<string, string> = { env_noise: 'Zajszint', env_light: 'Fényviszonyok' }
const CTX = { dimOf: () => 'env', nameOf: (i: ValidationItem) => NAMES[i.sub_dimension_code ?? ''] ?? '' }

test('állapotok: hat kategória (feldolgozatlan, elfogadva, módosítva, elutasítva, ismeretlenként hagyva, további vizsgálat)', () => {
  assert.equal(itemState(undefined), 'pending')
  assert.equal(itemState({ decision: 'JOVAHAGY' }), 'accepted')
  assert.equal(itemState({ decision: 'MODOSIT' }), 'modified')
  assert.equal(itemState({ decision: 'ELUTASIT' }), 'rejected')
  assert.equal(itemState({ decision: 'NEM_MEGHATAROZHATO' }), 'unknown_kept')
  assert.equal(itemState({ decision: 'TOVABBI_INFO' }), 'review')
  assert.equal(itemState({ decision: 'MAS_KOMPETENCIA' }), 'review')
  assert.deepEqual(Object.values(STATE_LABEL_HU), ['Feldolgozatlan', 'Elfogadva', 'Módosítva', 'Elutasítva', 'Ismeretlenként hagyva', 'További vizsgálat'])
  assert.match(DECISION_LABEL_HU.NEM_MEGHATAROZHATO, /ismeretlenként/)
  assert.match(DECISION_LABEL_HU.TOVABBI_INFO, /További vizsgálat/)
})

test('többfeltételes szűrés: állapot × bizonytalanság × család × aldimenzió × forrás × szöveg (ékezet- és kisbetű-független)', () => {
  const mine = new Map([cur(ITEMS[0], 'JOVAHAGY'), cur(ITEMS[1], 'MODOSIT'), cur(ITEMS[2], 'TOVABBI_INFO')])
  const all = FilterInput.parse({ status: 'all' })
  assert.equal(applyFilter(ITEMS, mine, all, CTX).length, 24)
  assert.equal(applyFilter(ITEMS, mine, FilterInput.parse({}), CTX).length, 21, 'alapértelmezés: feldolgozatlan')
  assert.deepEqual(applyFilter(ITEMS, mine, FilterInput.parse({ status: 'modified' }), CTX).map(i => i.id), [ITEMS[1].id])
  assert.deepEqual(applyFilter(ITEMS, mine, FilterInput.parse({ status: 'review' }), CTX).map(i => i.id), [ITEMS[2].id])
  const fam = applyFilter(ITEMS, mine, FilterInput.parse({ status: 'all', family: 'kert', sub: 'env_noise' }), CTX)
  assert.ok(fam.length > 0 && fam.every(i => i.job_family_slug === 'kert' && i.sub_dimension_code === 'env_noise'))
  const none = applyFilter(ITEMS, mine, FilterInput.parse({ status: 'all', unc: 'none' }), CTX)
  assert.ok(none.length === 6 && none.every(i => i.uncertainty === null))
  const nosrc = applyFilter(ITEMS, mine, FilterInput.parse({ status: 'all', source: NO_SOURCE }), CTX)
  assert.ok(nosrc.length === 6 && nosrc.every(i => i.source_id === null))
  assert.equal(applyFilter(ITEMS, mine, FilterInput.parse({ status: 'all', q: 'FENYVISZONY' }), CTX).length, 12, 'aldimenzió neve szerint, ékezet nélkül is')
  assert.equal(applyFilter(ITEMS, mine, FilterInput.parse({ status: 'all', q: 'raktar' }), CTX).length, 8)
  assert.equal(applyFilter(ITEMS, mine, FilterInput.parse({ status: 'all', q: ITEMS[5].item_key }), CTX).length, 1, 'tételazonosító szerint')
  // kombinált: csak a magas bizonytalanságú, forrással rendelkező, feldolgozatlan irodai tételek
  const combo = applyFilter(ITEMS, mine, FilterInput.parse({ status: 'pending', unc: 'high', family: 'irodai', source: 'onet' }), CTX)
  assert.ok(combo.every(i => i.uncertainty === 'high' && i.job_family_slug === 'irodai' && i.source_id === 'onet' && !mine.has(i.id)))
})

test('ékezetes keresés: „raktár” a „raktar” slugot is megtalálja (NFD-normalizálás)', () => {
  assert.equal(applyFilter(ITEMS, new Map(), FilterInput.parse({ status: 'all', q: 'raktár' }), CTX).length, 8)
})

test('URL-paraméterek: mezőnként hibatűrő; túl hosszú / érvénytelen érték csak a saját mezőjét állítja vissza', () => {
  const f = FilterInput.parse({ status: 'rejected', unc: 'nagyon', family: 'x'.repeat(200), group: 'source', p: '-4', q: '  zaj  ' })
  assert.deepEqual({ status: f.status, unc: f.unc, family: f.family, group: f.group, p: f.p, q: f.q }, { status: 'rejected', unc: 'all', family: undefined, group: 'source', p: 0, q: 'zaj' })
  assert.equal(FilterInput.parse({ p: '7' }).p, 7)
})

test('csoportosítás munkakörcsalád / aldimenzió / forrás szerint; a csoportok összege = a lista', () => {
  for (const by of ['family', 'subdimension', 'source', 'dimension'] as const) {
    const g = groupItems(ITEMS, by, (k, key) => `${k}:${key}`, CTX)
    assert.equal(g.reduce((n, x) => n + x.items.length, 0), ITEMS.length, by)
    assert.equal(new Set(g.map(x => x.key)).size, g.length)
  }
  assert.deepEqual(groupItems(ITEMS, 'family').map(g => g.key), ['irodai', 'kert', 'raktar'])
  assert.deepEqual(groupItems(ITEMS, 'source').map(g => g.key).sort(), [NO_SOURCE, 'onet'].sort())
  assert.deepEqual(groupItems(ITEMS, 'none')[0].items.length, 24)
})

test('lapozás: határok, túlindexelt oldal a legutolsóra, üres lista', () => {
  const p0 = paginate(ITEMS, 0, 10), p2 = paginate(ITEMS, 2, 10), p9 = paginate(ITEMS, 99, 10)
  assert.deepEqual([p0.items.length, p0.pages, p0.from, p0.to], [10, 3, 1, 10])
  assert.deepEqual([p2.items.length, p2.from, p2.to], [4, 21, 24])
  assert.equal(p9.page, 2)
  assert.deepEqual(paginate([], 3), { items: [], page: 0, pages: 1, total: 0, from: 0, to: 0 })
})

test('előrehaladás: darab és arány státuszonként; az arány lefelé kerekít (100% csak teljes készültségnél)', () => {
  const mine = new Map([cur(ITEMS[0], 'JOVAHAGY'), cur(ITEMS[1], 'MODOSIT'), cur(ITEMS[2], 'ELUTASIT'), cur(ITEMS[3], 'NEM_MEGHATAROZHATO'), cur(ITEMS[4], 'TOVABBI_INFO')])
  const p = progress(ITEMS, mine)
  assert.deepEqual(p, { total: 24, pending: 19, accepted: 1, modified: 1, rejected: 1, unknown_kept: 1, review: 1, decided: 5 })
  assert.equal(ratio(5, 24), 20)
  assert.equal(ratio(199, 200), 99)
  assert.equal(ratio(0, 0), 0)
})

test('tömeges előnézet: érintett tételek, homogenitás, tiltott döntés, ismeretlen tétel elfogadása, idegen azonosító', () => {
  const a = mk(100, { sub_dimension_code: 'env_noise', uncertainty: 'medium' }), b = mk(102, { sub_dimension_code: 'env_noise', uncertainty: 'low' })
  const c = mk(104, { sub_dimension_code: 'env_light' })
  const u1 = mk(106, { data_status: 'unknown', proposed_value: null }), u2 = mk(108, { data_status: 'unknown', proposed_value: null })
  const all = [a, b, c, u1, u2]
  const ok = bulkPreview(all, [a.id, b.id, a.id], 'JOVAHAGY')
  assert.deepEqual([ok.items.length, ok.homogeneous, ok.blockers.length], [2, true, 0], 'duplikált azonosító egyszer számít')
  assert.ok(bulkPreview(all, [a.id, c.id], 'ELUTASIT').blockers.some(x => /nem homogének/.test(x)))
  assert.ok(bulkPreview(all, [a.id, b.id], 'MODOSIT').blockers.some(x => /soronként/.test(x)))
  assert.ok(bulkPreview(all, [a.id], 'ELUTASIT').blockers.some(x => /2–200/.test(x)))
  assert.ok(bulkPreview(all, [u1.id, u2.id], 'JOVAHAGY').blockers.some(x => /ismeretlen/.test(x)))
  assert.equal(bulkPreview(all, [u1.id, u2.id], 'NEM_MEGHATAROZHATO').blockers.length, 0, 'ismeretlenként hagyás tömegesen megengedett')
  assert.ok(bulkPreview(all, [a.id, uuid(77777)], 'ELUTASIT').blockers.some(x => /nem ebből a csomagból/.test(x)))
  assert.ok(bulkPreview(all, [a.id, b.id], undefined).blockers.length > 0, 'döntés nélkül nem menthető')
  const hi1 = mk(110, { uncertainty: 'high', sub_dimension_code: 'env_noise' }), hi2 = mk(112, { uncertainty: 'high', sub_dimension_code: 'env_noise' })
  assert.ok(bulkPreview([hi1, hi2], [hi1.id, hi2.id], 'JOVAHAGY').blockers.some(x => /forrásmegjegyzés/.test(x)))
})

test('CSV-injekció: =, +, -, @, tab, CR kezdetű cellák semlegesítve; visszaimportnál a jel eltávolítva', () => {
  for (const s of ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\tx', '\rx']) {
    assert.equal(neutralizeCell(s), `'${s}`); assert.equal(unneutralizeCell(neutralizeCell(s)), s)
  }
  assert.equal(neutralizeCell('normál'), 'normál'); assert.equal(unneutralizeCell("'normál"), "'normál", 'csak a betett jelet veszi le')
  const evil = mk(1, { notes: '=cmd|"/c calc"!A0', source_element: '@SUM(1+1)', job_family_slug: '-raktar', transformation: '+x' })
  const csv = exportCsv([evil], new Map())
  const rows = parseCsv(csv)
  const cells = rows[1]
  for (const c of cells) assert.ok(!/^[=+\-@\t\r]/.test(c), `veszélyes cella maradt: ${c}`)
  assert.ok(cells.includes(`'=cmd|"/c calc"!A0`) && cells.includes("'@SUM(1+1)") && cells.includes("'-raktar"))
})

test('export: a szűrt nézet sorai, sor_id szerint rendezve, állapot oszloppal; minden sor visszaimportálható', () => {
  const mine = new Map([cur(ITEMS[3], 'ELUTASIT')])
  const shown = applyFilter(ITEMS, mine, FilterInput.parse({ status: 'all', family: 'raktar' }), CTX)
  const rows = parseCsv(exportCsv(shown, mine))
  assert.equal(rows.length - 1, shown.length)
  const ix = rows[0].indexOf('sor_id'), st = rows[0].indexOf('allapot')
  assert.deepEqual(rows.slice(1).map(r => r[ix]), [...shown].map(i => i.item_key).sort())
  assert.ok(rows.slice(1).some(r => r[st] === 'Elutasítva'))
  const back = checkReimport(exportCsv(shown, mine), ITEMS)
  assert.deepEqual([back.errors.length, back.valid.length, back.skipped, back.total], [0, 0, shown.length, shown.length])
})

const enc = (rs: string[][]) => '\uFEFF' + rs.map(r => r.map(c => /[";\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(';')).join('\r\n')
function edited(items: ValidationItem[], edits: Record<number, Record<string, string>>) {
  const rows = parseCsv(exportCsv(items, new Map())); const head = rows[0]
  for (const [k, e] of Object.entries(edits)) for (const [c, v] of Object.entries(e)) rows[Number(k)][head.indexOf(c)] = v
  return rows
}

test('import-ellenőrzés: séma (hiányzó / ismétlődő oszlop, eltérő oszlopszám), minden hibás sor listázva, a jók érintetlenek', () => {
  const items = ITEMS.slice(0, 5).map(i => ({ ...i, uncertainty: 'low' as const, source_id: 'onet' }))
  const rows = edited(items, { 1: { dontes: 'ELUTASIT' }, 2: { dontes: 'JOVAHAGY' }, 3: { dontes: 'MODOSIT', javasolt_ertek: '2', indoklas: 'csendesebb' } })
  const okRes = checkReimport(enc(rows), items)
  assert.deepEqual([okRes.errors.length, okRes.valid.length, okRes.skipped], [1, 2, 2], 'az indoklás nélküli elutasítás hibás')
  assert.equal(okRes.errors[0].line, 2)
  const dupHead = rows.map(r => [...r]); dupHead[0][1] = 'sor_id'
  assert.match(checkReimport(enc(dupHead), items).errors[0].message, /Ismétlődő oszlop/)
  const shortRow = rows.map(r => [...r]); shortRow[4] = shortRow[4].slice(0, 5)
  assert.ok(checkReimport(enc(shortRow), items).errors.some(e => e.line === 5 && /oszlopok száma/.test(e.message)))
  const many = rows.map(r => [...r]); many[1][many[0].indexOf('sor_ellenorzo')] = '0000000000000000'; many[5][many[0].indexOf('sor_id')] = 'ffffffffffff'
  const mres = checkReimport(enc(many), items)
  assert.deepEqual(mres.errors.map(e => e.line), [2, 6], 'minden hibás sor listázva, nem csak az első')
  assert.equal(checkReimport(enc(rows), items, 3).errors[0].message, 'Legfeljebb 3 sor tölthető vissza egyszerre.')
})

test('import duplikációkezelés: a jelenlegi döntéssel azonos sor „változatlan”, nem keletkezik új verzió; eltérő → érvényes', () => {
  const items = ITEMS.slice(0, 3).map(i => ({ ...i, uncertainty: 'low' as const, source_id: 'onet' }))
  const mine = new Map([cur(items[0], 'ELUTASIT', { rationale: 'nem igazolt' }), cur(items[1], 'MODOSIT', { proposed_value: 2, rationale: 'csendesebb' })])
  const rows = edited(items, {
    1: { dontes: 'ELUTASIT', indoklas: 'nem igazolt' },                       // azonos → változatlan
    2: { dontes: 'MODOSIT', javasolt_ertek: '4', indoklas: 'csendesebb' },    // más érték → új verzió
    3: { dontes: 'JOVAHAGY' },
  })
  const res = checkReimport(enc(rows), items, 2000, mine)
  assert.deepEqual([res.errors.length, res.unchanged, res.valid.length], [0, 1, 2])
  assert.equal(sameAsCurrent(DecisionInput.parse({ itemId: items[1].id, decision: 'MODOSIT', proposedValue: 2, rationale: 'csendesebb' }), mine.get(items[1].id)), true)
  const json = toImportRows(res.valid)
  assert.deepEqual(json[0], { item_id: items[1].id, item_key: items[1].item_key, decision: 'MODOSIT', proposed_value: 4, rationale: 'csendesebb', source_note: null })
  assert.equal(json[1].proposed_value, null)
})

test('import: az export semlegesítő aposztrófja visszaolvasáskor eltávolítva (az indoklás nem kap idegen jelet)', () => {
  const items = [mk(1, { uncertainty: 'low', source_id: 'onet' })]
  const rows = edited(items, { 1: { dontes: 'ELUTASIT', indoklas: "'-nem igazolt forrás" } })
  const res = checkReimport(enc(rows), items)
  assert.equal(res.valid[0].input.rationale, '-nem igazolt forrás')
})
