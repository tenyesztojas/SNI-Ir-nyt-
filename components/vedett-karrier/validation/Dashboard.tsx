/**
 * F9 – munkafelület áttekintése: saját előrehaladás állapotonként (darab + arány), csomagonként; feldolgozatlan tételek; legutóbbi döntések.
 * Az arány a SZAKÉRTŐI MUNKA előrehaladása, nem a felhasználókról szóló értékelés.
 */
// F9 #418-javítás (kiegészítő): sima <a> (nem next/link) – azonos jelölő; így az oldal RSC-sorai nem várnak aszinkron kliens-chunkra
// (a fő javítás az oldal Suspense-határa; részletek: docs/vedett-karrier/f16-f24/W2-F12-F9.md).
import { ITEM_STATES, STATE_LABEL_HU, DECISION_LABEL_HU, itemState, ratio, type Progress, type ValidationItem, type Filter, type Decision } from '../../../lib/vedett-karrier/validation/model'
import type { BatchOverviewRow, RecentDecisionRow } from '../../../lib/vedett-karrier/validation/data'
import { itemName, valueLabel, hrefWith, fmtTime, BASE } from './labels'

export function Dashboard({ batchId, p, overview, pending, recent, userId, filter, exportHref }: {
  batchId: string; p: Progress; overview: BatchOverviewRow[]; pending: ValidationItem[]; recent: RecentDecisionRow[]; userId: string; filter: Partial<Filter>; exportHref: string
}) {
  return (
    <section aria-labelledby="h-progress" className="rounded-xl border p-4 space-y-4">
      <h2 id="h-progress" className="text-lg font-semibold">Saját előrehaladás</h2>
      <div>
        <progress className="w-full" max={Math.max(1, p.total)} value={p.decided} aria-label={`${p.decided} / ${p.total} tétel eldöntve`} />
        <p className="mt-1 text-sm" data-testid="vk-val-progress">{p.decided} / {p.total} eldöntve ({ratio(p.decided, p.total)}%) · feldolgozatlan: {p.pending}</p>
      </div>
      <div className="overflow-x-auto focus-visible:outline focus-visible:outline-2" tabIndex={0} role="region" aria-label="Állapotok táblázata (görgethető)">
        <table className="w-full min-w-[18rem] text-sm">
          <caption className="text-left font-medium">Állapotok a kiválasztott csomagban</caption>
          <thead><tr className="border-b text-left"><th scope="col" className="py-1 pr-3">Állapot</th><th scope="col" className="py-1 pr-3 text-right">Darab</th><th scope="col" className="py-1 text-right">Arány</th></tr></thead>
          <tbody>
            {ITEM_STATES.map(s => (
              <tr key={s} className="border-b last:border-0" data-state={s}>
                <th scope="row" className="py-1 pr-3 text-left font-normal"><a className="underline" href={hrefWith(batchId, { ...filter, status: s, p: 0 })}>{STATE_LABEL_HU[s]}</a></th>
                <td className="py-1 pr-3 text-right tabular-nums">{p[s]}</td>
                <td className="py-1 text-right tabular-nums">{ratio(p[s], p.total)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {overview.length > 1 && (
        <div className="overflow-x-auto focus-visible:outline focus-visible:outline-2" tabIndex={0} role="region" aria-label="Csomagonkénti táblázat (görgethető)">
          <table className="w-full min-w-[20rem] text-sm">
            <caption className="text-left font-medium">Csomagonként</caption>
            <thead><tr className="border-b text-left"><th scope="col" className="py-1 pr-3">Csomag</th><th scope="col" className="py-1 pr-3 text-right">Tétel</th><th scope="col" className="py-1 pr-3 text-right">Eldöntve</th><th scope="col" className="py-1 text-right">Arány</th></tr></thead>
            <tbody>
              {overview.map(o => (
                <tr key={o.batch.id} className="border-b last:border-0">
                  <th scope="row" className="py-1 pr-3 text-left font-normal"><a className="underline" href={`${BASE}?batch=${o.batch.id}`} aria-current={o.batch.id === batchId ? 'page' : undefined}>{o.batch.title_hu}</a>{o.batch.status === 'closed' ? ' (lezárt)' : ''}</th>
                  <td className="py-1 pr-3 text-right tabular-nums">{o.total}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{o.decided}</td>
                  <td className="py-1 text-right tabular-nums">{ratio(o.decided, o.total)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <h3 className="font-semibold">Feldolgozatlan tételek ({p.pending})</h3>
          {pending.length ? (
            <ul className="mt-1 space-y-1 text-sm">
              {pending.map(i => <li key={i.id} className="break-words"><a className="underline" href={hrefWith(batchId, filter, { item: i.id })}>{itemName(i)}</a> · {i.job_family_slug} · {valueLabel(i)}</li>)}
            </ul>
          ) : <p className="mt-1 text-sm">Minden tételről döntöttél ebben a csomagban.</p>}
          {p.pending > 0 && <p className="mt-2 text-sm"><a className="underline font-medium" href={hrefWith(batchId, { ...filter, status: 'pending', p: 0 })}>Összes feldolgozatlan tétel</a> · <a className="underline font-medium" href={hrefWith(batchId, filter, { next: '1' })}>Következő ellenőrizendő tétel →</a></p>}
        </div>
        <div>
          <h3 className="font-semibold">Legutóbbi döntések</h3>
          {recent.length ? (
            <ul className="mt-1 space-y-1 text-sm" data-testid="vk-val-recent">
              {recent.map(r => (
                <li key={r.id} className="break-words">
                  <time dateTime={r.created_at}>{fmtTime(r.created_at)}</time> · {r.expert_user_id === userId ? 'Saját' : 'Másik szakértő'} ·{' '}
                  <a className="underline" href={hrefWith(batchId, filter, { item: r.item_id })}>{itemName(r.vk_validation_items)}</a> ({r.vk_validation_items.job_family_slug}) ·{' '}
                  {DECISION_LABEL_HU[r.decision as Decision] ?? r.decision} · v{r.version}{r.via_bulk ? ' (tömeges)' : ''}
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-sm">Ebben a csomagban még nincs döntés.</p>}
        </div>
      </div>
      <p className="text-sm"><a className="underline" href={exportHref}>CSV-export a jelenlegi szűrt nézetből (offline átnézéshez)</a></p>
    </section>
  )
}

export const stateBadge = (d: Parameters<typeof itemState>[0]) => STATE_LABEL_HU[itemState(d)]
