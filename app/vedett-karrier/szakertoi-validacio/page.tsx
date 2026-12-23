/**
 * Védett Karrier – F9 szakértői validációs munkafelület.
 * Hozzáférés: csak szakértő (vk_validation_experts, admin adja) – szerveroldali ellenőrzés + RLS (fail-closed).
 * Admin jogosultság önmagában csak olvasásra elég; döntést kizárólag szakértő hozhat.
 * Nincs kliensoldali JS-függőség: minden művelet szerveroldali űrlap (CSP-barát, billentyűzettel kezelhető).
 */
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getValidationAccess, listBatches, listItems, myCurrentDecisions, itemHistory } from '../../../lib/vedett-karrier/validation/data'
import { FilterInput, applyFilter, progress, nextItem, itemState, isHomogeneous, homogeneityKey, DECISIONS, DECISION_LABEL_HU, type ValidationItem } from '../../../lib/vedett-karrier/validation/model'
import { VKMM_SUB_DIMENSIONS, VKMM_DIMENSIONS } from '../../../lib/vedett-karrier/seed/vkmm-seed'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Szakértői validáció – Védett Karrier', robots: { index: false, follow: false } }

const SUB = new Map(VKMM_SUB_DIMENSIONS.map(s => [s.code, s]))
const DIM = new Map(VKMM_DIMENSIONS.map(d => [d.code, d]))
const UNC_HU: Record<string, string> = { low: 'alacsony', medium: 'közepes', high: 'magas' }
const STATE_HU = { pending: 'Függő', accepted: 'Elfogadott / módosított', rejected: 'Elutasított', other: 'Egyéb döntés' } as const
const KIND_HU: Record<string, string> = { source_direct: 'forrásból közvetlen', source_transformed: 'forrásból transzformált', professional_inference: 'szakmai következtetés', expert_validation_required: 'szakértői validációt igényel', unknown: 'ismeretlen' }

function valueLabel(i: ValidationItem): string {
  if (i.data_status === 'unknown' || i.proposed_value === null || i.proposed_value === undefined) return 'nincs érték (ismeretlen)'
  const s = i.sub_dimension_code ? SUB.get(i.sub_dimension_code) : undefined
  const v = i.proposed_value as string | number | boolean
  const label = s?.ordinal_labels?.find(l => l.v === v)?.label ?? s?.frequency_labels?.[String(v)] ?? s?.categorical_labels?.[String(v)]
  return label ? `${String(v)} – ${label}` : String(v)
}
const itemName = (i: ValidationItem) => i.sub_dimension_code ? (SUB.get(i.sub_dimension_code)?.name_user_hu ?? i.sub_dimension_code) : `Képesség: ${i.skill_code}`
const dimOf = (code: string | null) => (code ? SUB.get(code)?.dimension_code : undefined) ?? ''

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]?.[0] : sp[k]) as string | undefined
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
  const filter = FilterInput.parse({ q: one('q'), family: one('family'), dimension: one('dimension'), status: one('status'), sort: one('sort'), group: one('group') })
  const items = await listItems(batch.id)
  const mine = await myCurrentDecisions(batch.id, acc.userId)
  const p = progress(items, mine)
  const nxt = nextItem(items, mine)
  const selectedId = one('next') === '1' ? nxt?.id : one('item')
  const selected = items.find(i => i.id === selectedId)
  const history = selected ? await itemHistory(selected.id) : []
  const shown = applyFilter(items, mine, filter, dimOf)
  const page = Math.max(0, Number(one('p') ?? 0) || 0), PER = 50
  const pageItems = shown.slice(page * PER, page * PER + PER)
  const families = [...new Set(items.map(i => i.job_family_slug))].sort()
  const canDecide = acc.isExpert && batch.status === 'open'
  const groups = filter.group === 'none' ? [['', pageItems] as const]
    : [...Map.groupBy(pageItems, i => filter.group === 'family' ? i.job_family_slug : (DIM.get(dimOf(i.sub_dimension_code))?.name_hu ?? 'Képességkapcsolatok')).entries()]
  const qs = (extra: Record<string, string | undefined>) => {
    const u = new URLSearchParams(); const base = { batch: batch.id, q: filter.q, family: filter.family, dimension: filter.dimension, status: filter.status, sort: filter.sort, group: filter.group, ...extra }
    for (const [k, v] of Object.entries(base)) if (v) u.set(k, v)
    return `?${u.toString()}`
  }

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6 space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">Szakértői validáció</h1>
        <p className="text-sm text-gray-700">Csomag: <strong>{batch.title_hu}</strong> · {batch.dataset_id} {batch.dataset_version} · {batch.status === 'open' ? 'nyitott' : 'lezárt'}</p>
        {!acc.isExpert && <p role="note" className="rounded border border-amber-300 bg-amber-50 p-2 text-sm">Adminisztrátorként csak olvasási hozzáférésed van; döntést kijelölt szakértő hozhat.</p>}
        {one('err') && <p role="alert" className="rounded border border-red-300 bg-red-50 p-2 text-sm">{one('err')}</p>}
        {one('ok') && <p role="status" className="rounded border border-green-300 bg-green-50 p-2 text-sm">{one('ok')}</p>}
      </header>

      <section aria-labelledby="h-progress" className="rounded-xl border p-4">
        <h2 id="h-progress" className="font-semibold">Saját előrehaladás</h2>
        <progress className="mt-2 w-full" max={p.total} value={p.decided} aria-label={`${p.decided} / ${p.total} tétel eldöntve`} />
        <p className="mt-1 text-sm">{p.decided} / {p.total} eldöntve · függő: {p.pending} · elfogadott/módosított: {p.accepted} · elutasított: {p.rejected} · egyéb: {p.other}</p>
        {nxt && <p className="mt-2"><Link className="underline font-medium" href={qs({ next: '1' })}>Következő ellenőrizendő tétel →</Link></p>}
        <p className="mt-2 text-sm"><a className="underline" href={`/vedett-karrier/szakertoi-validacio/export?batch=${batch.id}`}>CSV-export (offline átnézéshez)</a></p>
      </section>

      {selected && (
        <section aria-labelledby="h-item" className="rounded-xl border-2 border-blue-300 p-4 space-y-3">
          <h2 id="h-item" className="text-lg font-semibold">{itemName(selected)} <span className="text-sm font-normal">· {selected.job_family_slug}</span></h2>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <div><dt className="font-medium inline">Fődimenzió: </dt><dd className="inline">{DIM.get(dimOf(selected.sub_dimension_code))?.name_hu ?? '–'}</dd></div>
            <div><dt className="font-medium inline">Javasolt érték: </dt><dd className="inline">{valueLabel(selected)}</dd></div>
            <div><dt className="font-medium inline">Eredet: </dt><dd className="inline">{KIND_HU[selected.provenance_kind] ?? selected.provenance_kind}</dd></div>
            <div><dt className="font-medium inline">Bizonytalanság: </dt><dd className="inline">{selected.uncertainty ? UNC_HU[selected.uncertainty] : '–'}</dd></div>
            <div className="sm:col-span-2"><dt className="font-medium inline">Forrás: </dt><dd className="inline break-words">{selected.source_id ?? '–'} · {selected.source_element ?? '–'}</dd></div>
            <div className="sm:col-span-2"><dt className="font-medium inline">Eredeti forrásérték: </dt><dd className="inline break-words font-mono text-xs">{selected.source_value ? JSON.stringify(selected.source_value) : '–'}</dd></div>
            <div><dt className="font-medium inline">Transzformáció: </dt><dd className="inline">{selected.transformation ?? 'nincs'}</dd></div>
            <div><dt className="font-medium inline">Módszertani kategória: </dt><dd className="inline">{selected.method_category ?? '–'}</dd></div>
            <div className="sm:col-span-2"><dt className="font-medium inline">Megjegyzés / korlát: </dt><dd className="inline">{selected.notes ?? '–'}</dd></div>
          </dl>
          {history.length > 0 && (
            <details><summary className="cursor-pointer text-sm font-medium">Korábbi döntések ({history.length})</summary>
              <ul className="mt-2 space-y-1 text-sm">{history.map(h => <li key={`${h.expert_user_id}-${h.version}`}>{h.expert_user_id === acc.userId ? 'Saját' : 'Másik szakértő'} · v{h.version} · {DECISION_LABEL_HU[h.decision as keyof typeof DECISION_LABEL_HU] ?? h.decision}{h.via_bulk ? ' (tömeges)' : ''}{h.rationale ? ` – ${h.rationale}` : ''}</li>)}</ul>
            </details>
          )}
          {canDecide ? (
            <form method="post" action="/vedett-karrier/szakertoi-validacio/muvelet" className="space-y-3">
              <input type="hidden" name="op" value="decide" />
              <input type="hidden" name="batch" value={batch.id} /><input type="hidden" name="itemId" value={selected.id} />
              <fieldset className="space-y-1"><legend className="font-medium">Döntés</legend>
                {DECISIONS.map(d => <label key={d} className="flex min-h-11 items-center gap-2"><input type="radio" name="decision" value={d} required /> {DECISION_LABEL_HU[d]}</label>)}
              </fieldset>
              <label className="block text-sm">Javasolt új érték (csak „Módosítom” esetén)<input name="proposedValue" className="mt-1 block w-full rounded border p-2" inputMode="text" maxLength={40} /></label>
              <label className="block text-sm">Indoklás (az elfogadás kivételével kötelező)<textarea name="rationale" className="mt-1 block w-full rounded border p-2" rows={3} maxLength={2000} /></label>
              <label className="block text-sm">Forrásmegjegyzés (magas bizonytalanságú tétel elfogadásához kötelező)<input name="sourceNote" className="mt-1 block w-full rounded border p-2" maxLength={1000} /></label>
              <button type="submit" className="min-h-11 rounded bg-blue-700 px-4 py-2 font-medium text-white focus-visible:outline focus-visible:outline-2">Döntés mentése</button>
            </form>
          ) : <p className="text-sm">Döntés ebben a csomagban nem rögzíthető (lezárt csomag vagy nincs szakértői jogosultság).</p>}
        </section>
      )}

      <section aria-labelledby="h-list" className="space-y-3">
        <h2 id="h-list" className="text-lg font-semibold">Tételek ({shown.length})</h2>
        <form method="get" className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-6" role="search">
          <input type="hidden" name="batch" value={batch.id} />
          <label className="text-sm">Keresés<input name="q" defaultValue={filter.q} className="mt-1 block w-full rounded border p-2" /></label>
          <label className="text-sm">Munkakörcsalád<select name="family" defaultValue={filter.family ?? ''} className="mt-1 block w-full rounded border p-2"><option value="">mind</option>{families.map(f => <option key={f}>{f}</option>)}</select></label>
          <label className="text-sm">Fődimenzió<select name="dimension" defaultValue={filter.dimension ?? ''} className="mt-1 block w-full rounded border p-2"><option value="">mind</option>{VKMM_DIMENSIONS.map(d => <option key={d.code} value={d.code}>{d.name_hu}</option>)}</select></label>
          <label className="text-sm">Állapot<select name="status" defaultValue={filter.status} className="mt-1 block w-full rounded border p-2"><option value="all">mind</option>{Object.entries(STATE_HU).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="text-sm">Rendezés<select name="sort" defaultValue={filter.sort} className="mt-1 block w-full rounded border p-2"><option value="uncertainty">bizonytalanság szerint</option><option value="family">család szerint</option><option value="dimension">dimenzió szerint</option></select></label>
          <label className="text-sm">Csoportosítás<select name="group" defaultValue={filter.group} className="mt-1 block w-full rounded border p-2"><option value="none">nincs</option><option value="family">munkakörcsalád</option><option value="dimension">fődimenzió</option></select></label>
          <button type="submit" className="min-h-11 rounded border px-3 sm:col-span-3 lg:col-span-6">Szűrés</button>
        </form>

        <form method="post" action="/vedett-karrier/szakertoi-validacio/muvelet" className="space-y-3">
          <input type="hidden" name="op" value="bulk" />
          <input type="hidden" name="batch" value={batch.id} />
          {groups.map(([title, list]) => (
            <div key={title || 'all'}>
              {title && <h3 className="mt-3 font-semibold">{title}</h3>}
              <ul className="divide-y rounded-xl border">
                {list.map(i => (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 p-3">
                    {canDecide && <input type="checkbox" name="itemIds" value={i.id} aria-label={`Kijelölés: ${itemName(i)}, ${i.job_family_slug}`} className="h-5 w-5" />}
                    <Link href={qs({ item: i.id, p: String(page) })} className="min-w-0 flex-1 underline-offset-2 hover:underline">
                      <span className="font-medium">{itemName(i)}</span> <span className="text-sm text-gray-700">· {i.job_family_slug} · {valueLabel(i)}</span>
                    </Link>
                    <span className="text-xs">bizonytalanság: {i.uncertainty ? UNC_HU[i.uncertainty] : '–'}</span>
                    <span className="text-xs rounded border px-2 py-0.5">{STATE_HU[itemState(mine.get(i.id))]}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <nav aria-label="Lapozás" className="flex gap-3 text-sm">
            {page > 0 && <Link className="underline" href={qs({ p: String(page - 1) })}>← Előző</Link>}
            {(page + 1) * PER < shown.length && <Link className="underline" href={qs({ p: String(page + 1) })}>Következő →</Link>}
          </nav>
          {canDecide && (
            <fieldset className="rounded-xl border p-3 space-y-2"><legend className="font-medium">Tömeges döntés (csak homogén csoportra)</legend>
              <p className="text-sm">Csak azonos aldimenziójú, azonos forráselemű és transzformációjú tételek dönthetők el együtt. A rendszer ellenőrzi; eltérésnél semmi nem mentődik.</p>
              <label className="block text-sm">Döntés<select name="decision" className="mt-1 block rounded border p-2" required><option value="">válassz</option><option value="JOVAHAGY">Elfogadom</option><option value="ELUTASIT">Elutasítom</option><option value="NEM_MEGHATAROZHATO">Nem meghatározható</option></select></label>
              <label className="block text-sm">Indoklás (kötelező)<textarea name="rationale" rows={2} className="mt-1 block w-full rounded border p-2" required minLength={3} /></label>
              <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="confirmHomogeneous" required /> Megerősítem: a kijelölt tételeket átnéztem, azonos forrásra és transzformációra épülnek.</label>
              <button type="submit" className="min-h-11 rounded border px-4">Tömeges döntés mentése</button>
              <p className="text-xs text-gray-600">Homogén csoportok ezen a lapon: {new Set(pageItems.map(homogeneityKey)).size}{isHomogeneous(pageItems) ? ' (a lap teljes egészében homogén)' : ''}</p>
            </fieldset>
          )}
        </form>
      </section>

      {canDecide && (
        <section aria-labelledby="h-import" className="rounded-xl border p-4 space-y-2">
          <h2 id="h-import" className="font-semibold">Offline döntések visszatöltése (CSV)</h2>
          <p className="text-sm">Csak az ebből a csomagból exportált fájl tölthető vissza. A nem szerkeszthető oszlopok módosítását a sor-ellenőrző kiszűri. Hibás sor esetén semmi nem mentődik.</p>
          <form method="post" action="/vedett-karrier/szakertoi-validacio/muvelet" className="flex flex-wrap items-end gap-3" encType="multipart/form-data">
            <input type="hidden" name="op" value="reimport" />
            <input type="hidden" name="batch" value={batch.id} />
            <label className="text-sm">CSV-fájl<input type="file" name="csv" accept=".csv,text/csv" required className="mt-1 block" /></label>
            <label className="text-sm">Mód<select name="mode" className="mt-1 block rounded border p-2"><option value="check">Csak ellenőrzés</option><option value="apply">Ellenőrzés és mentés</option></select></label>
            <button type="submit" className="min-h-11 rounded border px-4">Feldolgozás</button>
          </form>
        </section>
      )}
    </div>
  )
}
