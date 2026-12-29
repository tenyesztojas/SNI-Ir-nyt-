/**
 * Védett Karrier – F9 szakértői validációs munkafelület.
 * Hozzáférés: csak szakértő (vk_validation_experts, admin adja) – szerveroldali ellenőrzés + RLS (fail-closed).
 * Admin jogosultság önmagában csak olvasásra elég; döntést kizárólag szakértő hozhat.
 * Keresés, szűrés, rendezés és lapozás: az ADATBÁZISBAN (vk_validation_search_items, RLS a munkamenettel), URL-paraméterekből;
 * a szerver csak az aktuális oldal tételeit kéri le. A csoportosítás az oldal tételein történik. Nincs kliensoldali JS-függőség: minden művelet
 * szerveroldali űrlap (CSP-barát, billentyűzettel kezelhető). A szakértő felhasználói személyes profilokhoz nem fér hozzá:
 * ez az oldal kizárólag a vk_validation_* táblákat olvassa.
 */
import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { getValidationAccess, listBatches, itemHistory, recentDecisions, batchProgress, getImport, searchItems, batchFacets, itemsByIds, myDecisionsFor } from '../../../lib/vedett-karrier/validation/data'
import { FilterInput, groupItems, bulkPreview, type CurrentDecision, type Progress } from '../../../lib/vedett-karrier/validation/model'
import { Dashboard } from '../../../components/vedett-karrier/validation/Dashboard'
import { ItemDetail } from '../../../components/vedett-karrier/validation/ItemDetail'
import { FilterForm, ItemList, BulkPreviewPanel, ImportUpload, ImportPreviewPanel } from '../../../components/vedett-karrier/validation/Panels'
import { FILTER_CTX, groupLabel, hrefWith, BASE } from '../../../components/vedett-karrier/validation/labels'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Szakértői validáció – Védett Karrier', robots: { index: false, follow: false } }

const PER_PAGE = 50

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]?.[0] : sp[k]) as string | undefined
  const many = (k: string) => (Array.isArray(sp[k]) ? sp[k] as string[] : sp[k] ? [sp[k] as string] : [])
  const acc = await getValidationAccess()
  if (!acc.userId) redirect('/belepes')
  if (!acc.isExpert && !acc.isAdmin) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <h1 className="text-2xl font-semibold">Szakértői validáció</h1>
        <p className="mt-4">Ez a felület csak kijelölt szakértőknek érhető el. A jogosultságot adminisztrátor adhatja meg.</p>
      </div>
    )
  }
  const batches = await listBatches()
  const batch = batches.find(b => b.id === one('batch')) ?? batches[0]
  if (!batch) return <div className="mx-auto max-w-3xl p-6"><h1 className="text-2xl font-semibold">Szakértői validáció</h1><p className="mt-4">Még nincs validációs csomag.</p></div>

  const filter = FilterInput.parse({
    q: one('q'), family: one('family'), sub: one('sub'), dimension: one('dimension'), source: one('source'),
    status: one('status'), unc: one('unc'), sort: one('sort'), group: one('group'), p: one('p'),
  })
  const canDecide = acc.isExpert && batch.status === 'open'
  const importId = one('import')
  const bulkIds = one('bulk') === '1' && canDecide ? many('itemIds') : []
  const [list, pendingTop, facets, recent, prog, imp] = await Promise.all([
    searchItems(batch.id, filter, PER_PAGE, filter.p * PER_PAGE),
    searchItems(batch.id, { status: 'pending', sort: 'uncertainty' }, 5, 0),
    batchFacets(batch.id), recentDecisions(batch.id, 10), batchProgress(batches.map(b => b.id)), importId ? getImport(importId) : Promise.resolve(null),
  ])
  const p: Progress = prog.get(batch.id) ?? { total: 0, decided: 0, pending: 0, accepted: 0, modified: 0, rejected: 0, unknown_kept: 0, review: 0 }
  const overview = batches.map(b => ({ batch: b, total: prog.get(b.id)?.total ?? 0, decided: prog.get(b.id)?.decided ?? 0 }))
  const selectedId = one('next') === '1' ? pendingTop.items[0]?.id : one('item')
  const impItemIds = imp && imp.batch_id === batch.id ? imp.rows.map(r => r.item_id) : []
  const extraIds = [...new Set([...(selectedId ? [selectedId] : []), ...bulkIds, ...impItemIds])]
  const extraItems = extraIds.length ? await itemsByIds(batch.id, extraIds) : []
  const extraMine = extraItems.length ? await myDecisionsFor(extraItems.map(i => i.id), acc.userId) : new Map<string, CurrentDecision>()
  const mine = new Map<string, CurrentDecision>([...extraMine, ...list.mine])
  const selected = selectedId ? extraItems.find(i => i.id === selectedId) : undefined
  const history = selected ? await itemHistory(selected.id) : []
  const pg = { items: list.items, page: Math.floor(list.offset / PER_PAGE), pages: Math.max(1, Math.ceil(list.total / PER_PAGE)), total: list.total,
    from: list.total ? list.offset + 1 : 0, to: list.offset + list.items.length }
  const groups = groupItems(pg.items, filter.group, groupLabel, FILTER_CTX)
  const bulk = one('bulk') === '1' && canDecide ? bulkPreview(extraItems, bulkIds, one('bdecision')) : null
  const listHref = hrefWith(batch.id, filter)
  const exportHref = hrefWith(batch.id, { ...filter, p: 0, sort: undefined, group: undefined }, {}, `${BASE}/export`)

  // F9 #418-javítás: tartalék nélküli Suspense-határ. A szerver a tartalmat teljesen kirendereli (a HTML-ben csak <!--$--> jelölő),
  // a React viszont a határ tartalmát a váz után, külön (offscreen) menetben hidratálja – ekkorra az RSC-folyam (a nagy
  // elemeket a Flight külön, később érkező sorokba szervezi ki) már feldolgozott. Határ nélkül a még fel nem dolgozott sor miatt
  // a React felfüggeszt, majd a host-elemet a hidratálási kurzor visszaállítása nélkül újrajátssza → #418 (W2-F12-F9.md).
  return (
    <Suspense>
    <div className="mx-auto max-w-6xl p-4 sm:p-6 space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">Szakértői validáció</h1>
        <p className="text-sm text-gray-700 break-words">Csomag: <strong>{batch.title_hu}</strong> · {batch.dataset_id} {batch.dataset_version} · {batch.status === 'open' ? 'nyitott' : 'lezárt'}</p>
        {!acc.isExpert && <p role="note" className="rounded border border-amber-300 bg-amber-50 p-2 text-sm">Adminisztrátorként csak olvasási hozzáférésed van; döntést kijelölt szakértő hozhat.</p>}
        {one('err') && <p role="alert" className="rounded border border-red-300 bg-red-50 p-2 text-sm break-words">{one('err')}</p>}
        {one('ok') && <p role="status" className="rounded border border-green-300 bg-green-50 p-2 text-sm break-words">{one('ok')}</p>}
      </header>

      <Dashboard batchId={batch.id} p={p} overview={overview} pending={pendingTop.items} recent={recent} userId={acc.userId} filter={filter} exportHref={exportHref} />

      {imp && imp.batch_id === batch.id && <ImportPreviewPanel batchId={batch.id} imp={imp} items={new Map(extraItems.map(i => [i.id, i]))} canDecide={canDecide} backHref={listHref} />}
      {bulk && <BulkPreviewPanel batchId={batch.id} preview={bulk} decision={one('bdecision')} mine={mine} cancelHref={listHref} />}
      {selected && <ItemDetail item={selected} batchId={batch.id} history={history} mine={mine.get(selected.id)} userId={acc.userId} canDecide={canDecide} />}

      <section aria-labelledby="h-list" className="space-y-3">
        <h2 id="h-list" className="text-lg font-semibold">Tételek ({list.total})</h2>
        <FilterForm batchId={batch.id} filter={filter} families={facets.families} subs={facets.subs} sources={facets.sources} />
        <ItemList batchId={batch.id} filter={filter} groups={groups} mine={mine} canDecide={canDecide} page={pg} />
      </section>

      {canDecide && <ImportUpload batchId={batch.id} />}

      {/* F16: nincs zsákutca. Sima <a> (nem next/link): a munkafelületen a #418 javítás része (W2) */}
      <nav aria-label="Továbblépés" className="flex flex-wrap gap-4 border-t border-gray-200 pt-4 text-sm">
        <a className="underline text-teal-800" href="/vedett-karrier">Védett Karrier főoldal</a>
        {!acc.isExpert && <a className="underline text-teal-800" href="/admin/vedett-karrier">Vissza az admin áttekintéshez</a>}
      </nav>
    </div>
    </Suspense>
  )
}
