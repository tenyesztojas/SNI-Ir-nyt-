/**
 * Admin – Védett Karrier lehetőségek moderálása (F20).
 * A tartalom (leírás, követelmények) a moderáláshoz látszik; a kapcsolattartó személy neve nem.
 * Zárolás: a lehetőség piszkozatba kerül, és a zárolás feloldásáig nem tehető közzé (DB-trigger).
 */
import Link from 'next/link'
import { requireVkAdmin } from '../../../../lib/vedett-karrier/admin/guard'
import { listOpportunityReview, listOpportunityReports } from '../../../../lib/vedett-karrier/admin/data'
import { REPORT_REASON_HU, type ReportReason } from '../../../../lib/vedett-karrier/discovery/report'
import { employerStatusLabelHu } from '../../../../lib/vedett-karrier/employer/status'
import VkAdminShell, { formatDateHu } from '../../../../components/vedett-karrier/admin/VkAdminShell'
import VkAdminActionButton from '../../../../components/vedett-karrier/admin/VkAdminActionButton'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Lehetőségek moderálása – Védett Karrier admin' }

const STATUS_HU: Record<string, string> = { draft: 'Piszkozat', active: 'Aktív (nyilvános)', closed: 'Lezárt' }

export default async function AdminVkOpportunitiesPage({ searchParams }: { searchParams: Promise<{ szuro?: string }> }) {
  await requireVkAdmin()
  const { szuro } = await searchParams
  const [rows, reports] = await Promise.all([listOpportunityReview(300), listOpportunityReports('open', 200)])
  const shown = szuro === 'mind' ? rows : rows.filter(r => r.status === 'active' || r.hold_reason)

  return (
    <VkAdminShell current="/admin/vedett-karrier/lehetosegek" title="Lehetőségek moderálása"
      intro="A nyilvános (aktív) és a zárolt lehetőségek. Zárolás csak indoklással; minden lépés naplózott.">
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

      <p className="text-sm">
        {szuro === 'mind'
          ? <Link className="underline" href="/admin/vedett-karrier/lehetosegek">Csak aktív és zárolt</Link>
          : <Link className="underline" href="/admin/vedett-karrier/lehetosegek?szuro=mind">Összes lehetőség ({rows.length})</Link>}
      </p>
      {shown.length === 0 ? <p className="text-sm text-gray-700">Nincs moderálandó lehetőség.</p> : (
        <ul className="space-y-3" data-testid="vk-admin-opps">
          {shown.map(o => (
            <li key={o.id} id={`vk-opp-${o.id}`} className="rounded-xl border border-gray-200 bg-white p-4 space-y-2" data-testid={`vk-opp-${o.id}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-semibold text-gray-900 break-words">{o.title}</h2>
                <span className="text-sm text-gray-800">{STATUS_HU[o.status] ?? o.status}</span>
              </div>
              <p className="text-sm text-gray-800 break-words">
                {o.employer_name} ({employerStatusLabelHu(o.employer_status)}) · érvényes: {o.valid_from ?? '–'} – {o.valid_until ?? '–'} · frissítve: {formatDateHu(o.updated_at)}
              </p>
              <details className="text-sm">
                <summary className="cursor-pointer text-gray-800">Tartalom</summary>
                <p className="mt-1 whitespace-pre-line break-words text-gray-800">{o.description_hu}</p>
                {o.requirements_hu && <p className="mt-1 whitespace-pre-line break-words text-gray-800">Követelmények: {o.requirements_hu}</p>}
              </details>
              {o.job_role_held && <p className="text-sm text-amber-900">A kapcsolódó munkakör zárolva van.</p>}
              {o.hold_reason ? (
                <>
                  <p className="text-sm text-gray-800">Zárolás oka: {o.hold_reason}</p>
                  <VkAdminActionButton request={{ kind: 'moderation_release', target: 'opportunity', targetId: o.id }} label="Zárolás feloldása"
                    confirmText="A munkáltató ezután újra közzéteheti a lehetőséget (automatikusan nem lesz aktív)." />
                </>
              ) : (
                <VkAdminActionButton request={{ kind: 'moderation_hold', target: 'opportunity', targetId: o.id, reason: '' }} label="Moderálás (zárolás)" variant="danger"
                  confirmText="A lehetőség piszkozatba kerül, és a zárolás feloldásáig nem tehető közzé."
                  reason={{ field: 'reason', label: 'Indoklás (a munkáltató látja)', min: 10 }} />
              )}
            </li>
          ))}
        </ul>
      )}
    </VkAdminShell>
  )
}
