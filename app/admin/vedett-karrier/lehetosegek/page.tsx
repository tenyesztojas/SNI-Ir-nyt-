/**
 * Admin – Védett Karrier lehetőségek moderálása (F20; W4: F35 visszaküldés/újrabeküldés, F38 mobil + lapozás).
 * A tartalom (leírás, követelmények) a moderáláshoz látszik; a kapcsolattartó személy neve nem.
 * Zárolás („visszaküldés javításra”): a lehetőség piszkozatba kerül, és a zárolás feloldásáig nem tehető közzé (DB-trigger).
 * A munkáltató javítás után újraküldheti („moderációra vár”); az admin jóváhagyja (feloldás) vagy új indoklással visszaküldi.
 * F38: szerveroldali szűrés és lapozás (oldalanként 25 tétel) – nagy adatmennyiségnél sem tölt be több száz elemet mobilon.
 */
import Link from 'next/link'
import { requireVkAdmin } from '../../../../lib/vedett-karrier/admin/guard'
import { listOpportunityReviewPage, OPPORTUNITY_REVIEW_FILTERS, OPPORTUNITY_REVIEW_PAGE_SIZE, type OpportunityReviewFilter } from '../../../../lib/vedett-karrier/admin/data'
import { listOpportunityReports } from '../../../../lib/vedett-karrier/admin/data'
import { REPORT_REASON_HU, type ReportReason } from '../../../../lib/vedett-karrier/discovery/report'
import { employerStatusLabelHu } from '../../../../lib/vedett-karrier/employer/status'
import VkAdminShell, { formatDateHu } from '../../../../components/vedett-karrier/admin/VkAdminShell'
import VkAdminActionButton from '../../../../components/vedett-karrier/admin/VkAdminActionButton'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Lehetőségek moderálása – Védett Karrier admin' }

const STATUS_HU: Record<string, string> = { draft: 'Piszkozat', active: 'Aktív (nyilvános)', closed: 'Archivált (lezárt)' }
const FILTER_HU: Record<OpportunityReviewFilter, string> = { moderalando: 'Aktív és zárolt', varakozo: 'Moderációra vár', mind: 'Összes' }
const tap = 'inline-flex min-h-[44px] items-center'

export default async function AdminVkOpportunitiesPage({ searchParams }: { searchParams: Promise<{ szuro?: string; oldal?: string }> }) {
  await requireVkAdmin()
  const sp = await searchParams
  const filter: OpportunityReviewFilter = (OPPORTUNITY_REVIEW_FILTERS as readonly string[]).includes(sp.szuro ?? '') ? sp.szuro as OpportunityReviewFilter : 'moderalando'
  const requested = Math.min(Math.max(1, Math.trunc(Number(sp.oldal)) || 1), 10000)
  let { rows, total } = await listOpportunityReviewPage(filter, requested - 1)
  const reports = await listOpportunityReports('open', 200)
  const pages = Math.max(1, Math.ceil(total / OPPORTUNITY_REVIEW_PAGE_SIZE))
  let page = requested
  if (requested > pages && total > 0) { page = pages; ({ rows, total } = await listOpportunityReviewPage(filter, page - 1)) }
  const from = total ? (page - 1) * OPPORTUNITY_REVIEW_PAGE_SIZE + 1 : 0, to = total ? from + rows.length - 1 : 0
  const href = (f: OpportunityReviewFilter, p = 1) => `/admin/vedett-karrier/lehetosegek${f === 'moderalando' && p === 1 ? '' : `?${new URLSearchParams({ ...(f !== 'moderalando' && { szuro: f }), ...(p > 1 && { oldal: String(p) }) })}`}`

  return (
    <VkAdminShell current="/admin/vedett-karrier/lehetosegek" title="Lehetőségek moderálása"
      intro="Utólagos moderálás: a nyilvános lehetőséget indoklással visszaküldheted javításra (addig nem nyilvános). A munkáltató javítás után újraküldi – ezek a „Moderációra vár” szűrőben, a lista elején jelennek meg. Minden lépés naplózott.">
      {/* W3/F32: felhasználói bejelentések (a bejelentő személye nem látszik); a döntés a meglévő zárolással történik */}
      <section aria-labelledby="vk-reports-h" className="space-y-2" data-testid="vk-admin-reports">
        <h2 id="vk-reports-h" className="text-lg font-semibold text-gray-900">Bejelentések ({reports.length} nyitott)</h2>
        {reports.length === 0 ? <p className="text-sm text-gray-700">Nincs nyitott bejelentés.</p> : (
          <ul className="space-y-2">
            {reports.map(r => (
              <li key={r.id} className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-1" data-testid={`vk-report-${r.id}`}>
                <p className="text-sm font-semibold text-gray-900 break-words">
                  <a className="underline" href={`#vk-opp-${r.opportunity_id}`}>{r.opportunity_title}</a> · {STATUS_HU[r.opportunity_status] ?? r.opportunity_status}
                </p>
                <p className="text-sm text-gray-800">
                  Ok: {REPORT_REASON_HU[r.reason as ReportReason] ?? r.reason} · beérkezett: {formatDateHu(r.created_at)}
                  {r.open_for_opportunity > 1 ? ` · ehhez a hirdetéshez összesen ${r.open_for_opportunity} nyitott bejelentés` : ''}
                </p>
                {r.details_hu && <p className="whitespace-pre-line break-words text-sm text-gray-800">„{r.details_hu}”</p>}
                <div className="flex flex-wrap gap-2">
                  <VkAdminActionButton request={{ kind: 'report_resolve', reportId: r.id, status: 'actioned' }} label="Kezelve (lépés történt)"
                    confirmText="A bejelentést lezárod: a szükséges lépést (pl. zárolás) megtetted." reason={{ field: 'note', label: 'Megjegyzés (nem kötelező)', min: 0, max: 500 }} />
                  <VkAdminActionButton request={{ kind: 'report_resolve', reportId: r.id, status: 'dismissed' }} label="Elutasítás (nem igényel lépést)"
                    confirmText="A bejelentést lezárod lépés nélkül." reason={{ field: 'note', label: 'Megjegyzés (nem kötelező)', min: 0, max: 500 }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <nav aria-label="Szűrés">
        <ul className="flex flex-wrap gap-2">
          {OPPORTUNITY_REVIEW_FILTERS.map(f => (
            <li key={f}>
              <Link prefetch={false} href={href(f)} aria-current={f === filter ? 'page' : undefined}
                className={`${tap} rounded-full px-4 text-sm ${f === filter ? 'bg-sni-brand-navy font-semibold text-white' : 'border border-gray-300 bg-white text-gray-800'}`}>
                {FILTER_HU[f]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <p className="text-sm text-gray-800" aria-live="polite" data-testid="vk-admin-opps-pager-summary">
        {total ? `${from}–${to}. tétel a(z) ${total} találatból · ${page}/${pages}. oldal` : ''}
      </p>
      {rows.length === 0 ? <p className="text-sm text-gray-700">{filter === 'varakozo' ? 'Nincs moderációra váró lehetőség.' : 'Nincs moderálandó lehetőség.'}</p> : (
        <ul className="space-y-3" data-testid="vk-admin-opps">
          {rows.map(o => (
            <li key={o.id} id={`vk-opp-${o.id}`} className="rounded-xl border border-gray-200 bg-white p-4 space-y-2 min-w-0" data-testid={`vk-opp-${o.id}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-semibold text-gray-900 break-words min-w-0">{o.title}</h2>
                <span className="text-sm text-gray-800">{STATUS_HU[o.status] ?? o.status}</span>
              </div>
              {o.review_requested_at && (
                <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-950 break-words" data-testid="vk-opp-review-pending">
                  <strong>Moderációra vár</strong> – a munkáltató újraküldte: {formatDateHu(o.review_requested_at)}
                  {o.review_note ? <> · megjegyzése: „{o.review_note}”</> : null}
                </p>
              )}
              <p className="text-sm text-gray-800 break-words">
                {o.employer_name} ({employerStatusLabelHu(o.employer_status)}) · érvényes: {o.valid_from ?? '–'} – {o.valid_until ?? '–'} · frissítve: {formatDateHu(o.updated_at)}
              </p>
              <details className="text-sm">
                <summary className={`${tap} cursor-pointer text-gray-800`}>Tartalom</summary>
                <p className="mt-1 whitespace-pre-line break-words text-gray-800">{o.description_hu}</p>
                {o.requirements_hu && <p className="mt-1 whitespace-pre-line break-words text-gray-800">Követelmények: {o.requirements_hu}</p>}
              </details>
              {o.job_role_held && <p className="text-sm text-amber-900">A kapcsolódó munkakör zárolva van.</p>}
              {o.hold_reason ? (
                <>
                  <p className="text-sm text-gray-800 break-words">Visszaküldés (zárolás) oka: {o.hold_reason}</p>
                  <div className="flex flex-wrap gap-3">
                    <VkAdminActionButton request={{ kind: 'moderation_release', target: 'opportunity', targetId: o.id }} label="Zárolás feloldása" variant={o.review_requested_at ? 'primary' : 'neutral'}
                      confirmText="Jóváhagyás: a munkáltató ezután újra közzéteheti a lehetőséget (automatikusan nem lesz aktív)." />
                    <VkAdminActionButton request={{ kind: 'moderation_return', target: 'opportunity', targetId: o.id, reason: '' }} label="Visszaküldés javításra" variant="danger"
                      confirmText="A lehetőség zárolva marad; a munkáltató az új indoklást látja, és újra javíthatja."
                      reason={{ field: 'reason', label: 'Új indoklás (a munkáltató látja)', min: 10 }} />
                  </div>
                </>
              ) : o.status !== 'closed' ? (
                <VkAdminActionButton request={{ kind: 'moderation_hold', target: 'opportunity', targetId: o.id, reason: '' }} label="Moderálás (zárolás)" variant="danger"
                  confirmText="A lehetőség piszkozatba kerül, és a zárolás feloldásáig nem tehető közzé. A munkáltató az indoklást látja."
                  reason={{ field: 'reason', label: 'Indoklás (a munkáltató látja)', min: 10 }} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav aria-label="Lapozás" className="flex flex-wrap items-center gap-4 text-sm" data-testid="vk-admin-opps-pager">
          <span className="sr-only">{`${from}–${to}. tétel a(z) ${total} találatból`}</span>
          {page > 1 && <Link prefetch={false} className={`${tap} underline`} href={href(filter, page - 1)}>← Előző oldal</Link>}
          <span aria-hidden="true">{`${from}–${to}. tétel · ${page}/${pages}. oldal`}</span>
          {page < pages && <Link prefetch={false} className={`${tap} underline`} href={href(filter, page + 1)}>Következő oldal →</Link>}
        </nav>
      )}
    </VkAdminShell>
  )
}
