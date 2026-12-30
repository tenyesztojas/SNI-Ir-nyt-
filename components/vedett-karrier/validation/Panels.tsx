/**
 * F9 – szűrő/kereső űrlap, csoportosított és lapozott tétellista (tömeges kijelöléssel), tömeges döntés ELŐNÉZETE,
 * CSV-import feltöltése és ELŐNÉZETE. Minden állapot URL-paraméterben van (megosztható, JavaScript nélkül működik).
 */
// F9 #418-javítás (kiegészítő): sima <a> (nem next/link) – azonos jelölő; így az oldal RSC-sorai nem várnak aszinkron kliens-chunkra
// (a fő javítás az oldal Suspense-határa; részletek: docs/vedett-karrier/f16-f24/W2-F12-F9.md).
import { VKMM_DIMENSIONS } from '../../../lib/vedett-karrier/seed/vkmm-seed'
import {
  ITEM_STATES, STATE_LABEL_HU, DECISION_LABEL_HU, BULK_DECISIONS, BULK_REVIEW_MIN_RATIONALE, itemState,
  type BulkPreview, type CurrentDecision, type Decision, type Filter, type ValidationItem,
} from '../../../lib/vedett-karrier/validation/model'
import type { ImportRow } from '../../../lib/vedett-karrier/validation/data'
import { SUB, UNC_HU, BASE, formatValue, hrefWith, itemName, sourceLabel, valueLabel, fmtTime } from './labels'

const ctl = 'mt-1 block w-full rounded border p-2'

export function FilterForm({ batchId, filter, families, subs, sources }: { batchId: string; filter: Filter; families: string[]; subs: string[]; sources: string[] }) {
  return (
    <form method="get" action={BASE} className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-5" role="search" aria-label="Tételek keresése és szűrése">
      <input type="hidden" name="batch" value={batchId} />
      <label className="text-sm sm:col-span-3 lg:col-span-2">Keresés (munkaszám, aldimenzió, munkakörcsalád, forrás, szöveg)<input name="q" type="search" defaultValue={filter.q} maxLength={80} className={ctl} /></label>
      <label className="text-sm">Munkakörcsalád<select name="family" defaultValue={filter.family ?? ''} className={ctl}><option value="">mind</option>{families.map(f => <option key={f} value={f}>{f}</option>)}</select></label>
      <label className="text-sm">Aldimenzió<select name="sub" defaultValue={filter.sub ?? ''} className={ctl}><option value="">mind</option>{subs.map(s => <option key={s} value={s}>{SUB.get(s)?.name_user_hu ?? `Képesség: ${s}`}</option>)}</select></label>
      <label className="text-sm">Fődimenzió<select name="dimension" defaultValue={filter.dimension ?? ''} className={ctl}><option value="">mind</option>{VKMM_DIMENSIONS.map(d => <option key={d.code} value={d.code}>{d.name_hu}</option>)}</select></label>
      <label className="text-sm">Állapot<select name="status" defaultValue={filter.status} className={ctl}><option value="all">mind</option>{ITEM_STATES.map(s => <option key={s} value={s}>{STATE_LABEL_HU[s]}</option>)}</select></label>
      <label className="text-sm">Bizonytalanság<select name="unc" defaultValue={filter.unc} className={ctl}><option value="all">mind</option>{(['high', 'medium', 'low', 'none'] as const).map(u => <option key={u} value={u}>{UNC_HU[u]}</option>)}</select></label>
      <label className="text-sm">Forrás<select name="source" defaultValue={filter.source ?? ''} className={ctl}><option value="">mind</option>{sources.map(s => <option key={s} value={s}>{sourceLabel(s)}</option>)}</select></label>
      <label className="text-sm">Rendezés<select name="sort" defaultValue={filter.sort} className={ctl}><option value="uncertainty">bizonytalanság szerint</option><option value="family">család szerint</option><option value="dimension">aldimenzió szerint</option></select></label>
      <label className="text-sm">Csoportosítás<select name="group" defaultValue={filter.group} className={ctl}><option value="none">nincs</option><option value="family">munkakörcsalád</option><option value="subdimension">aldimenzió</option><option value="dimension">fődimenzió</option><option value="source">forrás</option></select></label>
      <div className="flex flex-wrap items-end gap-3 sm:col-span-3 lg:col-span-5">
        <button type="submit" className="min-h-11 rounded border px-4 font-medium">Szűrés</button>
        <a className="min-h-11 inline-flex items-center underline" href={`${BASE}?batch=${batchId}&status=all`}>Szűrők törlése</a>
      </div>
    </form>
  )
}

export function ItemList({ batchId, filter, groups, mine, canDecide, page }: {
  batchId: string; filter: Filter; groups: { key: string; title: string; items: ValidationItem[] }[]; mine: Map<string, CurrentDecision>; canDecide: boolean
  page: { page: number; pages: number; total: number; from: number; to: number }
}) {
  const hidden = { q: filter.q, family: filter.family, sub: filter.sub, dimension: filter.dimension, source: filter.source, status: filter.status, unc: filter.unc, sort: filter.sort, group: filter.group, p: String(page.page) }
  return (
    <form method="get" action={BASE} className="space-y-3" aria-label="Tételek és tömeges kijelölés">
      <input type="hidden" name="batch" value={batchId} />
      {Object.entries(hidden).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <input type="hidden" name="bulk" value="1" />
      <p className="text-sm" aria-live="polite">{page.total ? `${page.from}–${page.to}. tétel a(z) ${page.total} találatból · ${page.page + 1}/${page.pages}. oldal` : 'Nincs a szűrésnek megfelelő tétel.'}</p>
      {groups.map(g => (
        <div key={g.key || 'all'} data-group={g.key || undefined}>
          {g.title && <h3 className="mt-3 font-semibold break-words">{g.title} <span className="font-normal text-sm">({g.items.length})</span></h3>}
          <ul className="divide-y rounded-xl border">
            {g.items.map(i => (
              <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3">
                {canDecide && <input type="checkbox" name="itemIds" value={i.id} aria-label={`Kijelölés: ${itemName(i)}, ${i.job_family_slug}`} className="h-5 w-5" />}
                <a href={hrefWith(batchId, filter, { item: i.id })} className="min-w-0 flex-1 break-words underline-offset-2 hover:underline">
                  <span className="font-medium">{itemName(i)}</span> <span className="text-sm text-gray-700">· {i.job_family_slug} · {valueLabel(i)}</span>
                </a>
                <span className="text-xs" data-testid="vk-val-workno">munkaszám: <span className="font-mono">{i.item_key}</span></span>
                <span className="text-xs">bizonytalanság: {i.uncertainty ? UNC_HU[i.uncertainty] : '–'}</span>
                <span className="text-xs">forrás: {sourceLabel(i.source_id ?? '__nincs')}</span>
                <span className="text-xs rounded border px-2 py-0.5" data-state={itemState(mine.get(i.id))}>{STATE_LABEL_HU[itemState(mine.get(i.id))]}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <nav aria-label="Lapozás" className="flex flex-wrap gap-4 text-sm">
        {page.page > 0 && <a className="underline min-h-11 inline-flex items-center" href={hrefWith(batchId, { ...filter, p: page.page - 1 })}>← Előző oldal</a>}
        {page.page + 1 < page.pages && <a className="underline min-h-11 inline-flex items-center" href={hrefWith(batchId, { ...filter, p: page.page + 1 })}>Következő oldal →</a>}
      </nav>
      {canDecide && (
        <fieldset className="min-w-0 rounded-xl border p-3 space-y-2"><legend className="font-medium">Tömeges döntés</legend>
          <p className="text-sm">Jelöld ki a tételeket ezen az oldalon, válassz döntést, majd nézd át az előnézetet. Mentés csak az előnézet megerősítése után történik.
            Elfogadás, elutasítás és ismeretlenként hagyás csak homogén csoportra adható; további vizsgálatra bármely kijelölt tétel jelölhető, konkrét indoklással.</p>
          <label className="block text-sm">Döntés<select name="bdecision" className="mt-1 block rounded border p-2" required defaultValue=""><option value="">válassz</option>{BULK_DECISIONS.map(d => <option key={d} value={d}>{DECISION_LABEL_HU[d]}</option>)}</select></label>
          <button type="submit" className="min-h-11 rounded border px-4">Tömeges döntés előnézete</button>
        </fieldset>
      )}
    </form>
  )
}

export function BulkPreviewPanel({ batchId, preview, decision, mine, cancelHref }: {
  batchId: string; preview: BulkPreview; decision: string | undefined; mine: Map<string, CurrentDecision>; cancelHref: string
}) {
  const label = decision && (BULK_DECISIONS as readonly string[]).includes(decision) ? DECISION_LABEL_HU[decision as Decision] : 'nincs kiválasztva'
  return (
    <section aria-labelledby="h-bulk" className="rounded-xl border-2 border-amber-400 p-4 space-y-3" data-testid="vk-val-bulk-preview">
      <h2 id="h-bulk" className="text-lg font-semibold">Tömeges döntés előnézete</h2>
      <p className="text-sm">Döntés: <strong>{label}</strong> · érintett tételek: <strong data-testid="vk-val-bulk-count">{preview.items.length}</strong> · homogén: {preview.homogeneous ? 'igen' : 'nem'}{!preview.needsHomogeneity && !preview.homogeneous ? ' (további vizsgálathoz nem feltétel)' : ''}</p>
      {!preview.needsHomogeneity && <p className="text-sm">A „további vizsgálat” nem fogad el és nem utasít el értéket: a tételek a „További vizsgálat” állapotba kerülnek, és később egyenként újra eldöntendők.</p>}
      {preview.items.length > 0 && (
        <div className="overflow-x-auto focus-visible:outline focus-visible:outline-2" tabIndex={0} role="region" aria-label="Érintett tételek táblázata (görgethető)">
          <table className="w-full min-w-[22rem] text-sm">
            <caption className="sr-only">A tömeges döntés által érintett tételek</caption>
            <thead><tr className="border-b text-left"><th scope="col" className="py-1 pr-3">Munkaszám</th><th scope="col" className="py-1 pr-3">Tétel</th><th scope="col" className="py-1 pr-3">Munkakörcsalád</th><th scope="col" className="py-1 pr-3">Érték</th><th scope="col" className="py-1">Jelenlegi állapot</th></tr></thead>
            <tbody>
              {preview.items.map(i => (
                <tr key={i.id} className="border-b last:border-0" data-bulk-item={i.id}>
                  <td className="py-1 pr-3 font-mono text-xs">{i.item_key}</td>
                  <td className="py-1 pr-3 break-words">{itemName(i)}</td><td className="py-1 pr-3">{i.job_family_slug}</td><td className="py-1 pr-3">{valueLabel(i)}</td><td className="py-1">{STATE_LABEL_HU[itemState(mine.get(i.id))]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {preview.blockers.length ? (
        <div role="alert" className="rounded border border-red-300 bg-red-50 p-2 text-sm">
          <p className="font-medium">A tömeges döntés így nem menthető:</p>
          <ul className="list-disc pl-5">{preview.blockers.map(b => <li key={b}>{b}</li>)}</ul>
        </div>
      ) : (
        <form method="post" action={`${BASE}/muvelet`} className="space-y-2">
          <input type="hidden" name="op" value="bulk" /><input type="hidden" name="batch" value={batchId} /><input type="hidden" name="decision" value={decision} />
          {preview.items.map(i => <input key={i.id} type="hidden" name="itemIds" value={i.id} />)}
          <label className="block text-sm">{preview.needsHomogeneity ? 'Indoklás (kötelező, minden érintett tételhez rögzül)' : `Indoklás – mit kell megvizsgálni? (kötelező, legalább ${BULK_REVIEW_MIN_RATIONALE} karakter, minden érintett tételhez rögzül)`}<textarea name="rationale" rows={2} className="mt-1 block w-full rounded border p-2" required minLength={preview.needsHomogeneity ? 3 : BULK_REVIEW_MIN_RATIONALE} maxLength={2000} /></label>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="confirmHomogeneous" required /> {preview.needsHomogeneity
            ? `Megerősítem: a fenti ${preview.items.length} tételt átnéztem, azonos forrásra és transzformációra épülnek.`
            : `Megerősítem: a fenti ${preview.items.length} tételt átnéztem, és további vizsgálatra jelölöm őket.`}</label>
          <button type="submit" className="min-h-11 rounded bg-blue-700 px-4 py-2 font-medium text-white">Tömeges döntés mentése</button>
        </form>
      )}
      <p className="text-sm"><a className="underline" href={cancelHref}>Mégse – vissza a listához</a></p>
    </section>
  )
}

export function ImportUpload({ batchId }: { batchId: string }) {
  return (
    <section aria-labelledby="h-import" className="rounded-xl border p-4 space-y-2">
      <h2 id="h-import" className="text-lg font-semibold">Offline döntések visszatöltése (CSV)</h2>
      <p className="text-sm">Csak az ebből a csomagból exportált fájl tölthető vissza. Feltöltés után előnézet készül (érvényes, hibás, változatlan és kihagyott sorok);
        semmi nem mentődik, amíg az előnézetet meg nem erősíted. Hibás sort tartalmazó fájl nem alkalmazható; ugyanaz a fájl kétszer nem tölthető be.</p>
      <form method="post" action={`${BASE}/muvelet`} className="flex flex-wrap items-end gap-3" encType="multipart/form-data">
        <input type="hidden" name="op" value="import_preview" />
        <input type="hidden" name="batch" value={batchId} />
        <label className="text-sm">CSV-fájl<input type="file" name="csv" accept=".csv,text/csv" required className="mt-1 block max-w-full" /></label>
        <button type="submit" className="min-h-11 rounded border px-4">Előnézet készítése</button>
      </form>
    </section>
  )
}

export function ImportPreviewPanel({ batchId, imp, items, canDecide, backHref }: { batchId: string; imp: ImportRow; items: Map<string, ValidationItem>; canDecide: boolean; backHref: string }) {
  const STATUS_HU = { preview: 'előnézet – még semmi nem mentődött', applied: 'alkalmazva', cancelled: 'elvetve' } as const
  const total = imp.rows.length + imp.error_count + imp.skipped_count + imp.unchanged_count
  const applicable = imp.status === 'preview' && imp.error_count === 0 && imp.rows.length > 0 && canDecide
  return (
    <section aria-labelledby="h-imp-prev" className="rounded-xl border-2 border-amber-400 p-4 space-y-3" data-testid="vk-val-import-preview">
      <h2 id="h-imp-prev" className="text-lg font-semibold">CSV-import előnézete</h2>
      <p className="text-sm break-words">Fájl: <strong>{imp.file_name ?? '–'}</strong> · SHA-256: <span className="font-mono text-xs">{imp.file_sha256.slice(0, 16)}…</span> · állapot: <strong data-testid="vk-val-import-status">{STATUS_HU[imp.status]}</strong></p>
      <ul className="grid grid-cols-2 gap-1 text-sm sm:grid-cols-5" data-testid="vk-val-import-counts">
        <li>Összes sor: <strong>{total}</strong></li>
        <li>Menthető: <strong data-count="valid">{imp.rows.length}</strong></li>
        <li>Hibás: <strong data-count="errors">{imp.error_count}</strong></li>
        <li>Változatlan (duplikáció): <strong data-count="unchanged">{imp.unchanged_count}</strong></li>
        <li>Döntés nélkül: <strong data-count="skipped">{imp.skipped_count}</strong></li>
      </ul>
      {imp.error_count > 0 && (
        <div role="alert" className="rounded border border-red-300 bg-red-50 p-2 text-sm space-y-1">
          <p className="font-medium">Hibás sorok ({imp.error_count}) – a fájl így nem alkalmazható. Javítsd a sorokat, és töltsd fel újra.</p>
          <div className="overflow-x-auto focus-visible:outline focus-visible:outline-2" tabIndex={0} role="region" aria-label="Hibás sorok táblázata (görgethető)">
            <table className="w-full min-w-[18rem]">
              <caption className="sr-only">Hibás sorok</caption>
              <thead><tr className="text-left"><th scope="col" className="pr-3">Sor</th><th scope="col" className="pr-3">sor_id</th><th scope="col">Hiba</th></tr></thead>
              <tbody>{imp.errors.map((e, k) => <tr key={k} data-import-error={e.line}><td className="pr-3 tabular-nums">{e.line}</td><td className="pr-3 font-mono text-xs">{e.itemKey || '–'}</td><td className="break-words">{e.message}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      )}
      {imp.rows.length > 0 && (
        <div className="overflow-x-auto focus-visible:outline focus-visible:outline-2" tabIndex={0} role="region" aria-label="Menthető döntések táblázata (görgethető)">
          <table className="w-full min-w-[22rem] text-sm">
            <caption className="text-left font-medium">Menthető döntések</caption>
            <thead><tr className="border-b text-left"><th scope="col" className="py-1 pr-3">Tétel</th><th scope="col" className="py-1 pr-3">Döntés</th><th scope="col" className="py-1 pr-3">Új érték</th><th scope="col" className="py-1">Indoklás</th></tr></thead>
            <tbody>
              {imp.rows.map(r => {
                const it = items.get(r.item_id)
                return (
                  <tr key={r.item_id} className="border-b last:border-0" data-import-row={r.item_key}>
                    <td className="py-1 pr-3 break-words">{it ? `${itemName(it)} · ${it.job_family_slug}` : r.item_key}</td>
                    <td className="py-1 pr-3">{DECISION_LABEL_HU[r.decision] ?? r.decision}</td>
                    <td className="py-1 pr-3">{r.decision === 'MODOSIT' ? formatValue(it?.sub_dimension_code ?? null, r.proposed_value) : '–'}</td>
                    <td className="py-1 break-words">{r.rationale ?? '–'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {imp.status === 'applied' && <p role="status" className="text-sm">Alkalmazva: {imp.applied_count ?? 0} döntés{imp.applied_at ? ` (${fmtTime(imp.applied_at)})` : ''}.</p>}
      {applicable && (
        <form method="post" action={`${BASE}/muvelet`} className="space-y-2">
          <input type="hidden" name="op" value="import_apply" /><input type="hidden" name="batch" value={batchId} /><input type="hidden" name="importId" value={imp.id} />
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="confirmImport" required /> Megerősítem: az előnézetet átnéztem, a(z) {imp.rows.length} döntés egy lépésben mentődjön.</label>
          <button type="submit" className="min-h-11 rounded bg-blue-700 px-4 py-2 font-medium text-white">Import alkalmazása</button>
        </form>
      )}
      {imp.status === 'preview' && (
        <form method="post" action={`${BASE}/muvelet`}>
          <input type="hidden" name="op" value="import_cancel" /><input type="hidden" name="batch" value={batchId} /><input type="hidden" name="importId" value={imp.id} />
          <button type="submit" className="min-h-11 rounded border px-4">Előnézet elvetése</button>
        </form>
      )}
      <p className="text-sm"><a className="underline" href={backHref}>Vissza a listához</a></p>
    </section>
  )
}
