/**
 * Admin – Védett Karrier munkakörök minőségellenőrzése (F20).
 * A meglévő F12 adatminőségi logikát (assessQuality) és aktiválási küszöböt használja újra; nem rangsorol,
 * nem minősíti a munkahelyet. A munkáltatói belső megjegyzés (employer_note) nem kerül ide.
 * Moderálás: indokolt zárolás → a munkakör (és lehetőségei) piszkozatba kerül, zárolás alatt nem tehető közzé.
 */
import Link from 'next/link'
import { requireVkAdmin } from '../../../../lib/vedett-karrier/admin/guard'
import { listJobRoleReview, listPendingReviewRequests } from '../../../../lib/vedett-karrier/admin/data'
import { JOB_ROLE_ISSUE_HU, reviewJobRole, sortForReview } from '../../../../lib/vedett-karrier/admin/model'
import { QUALITY_LEVEL_HU } from '../../../../lib/vedett-karrier/employer/quality'
import { employerStatusLabelHu } from '../../../../lib/vedett-karrier/employer/status'
import VkAdminShell, { formatDateHu } from '../../../../components/vedett-karrier/admin/VkAdminShell'
import VkAdminActionButton from '../../../../components/vedett-karrier/admin/VkAdminActionButton'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Munkakörök minőségellenőrzése – Védett Karrier admin' }

const STATUS_HU: Record<string, string> = { draft: 'Piszkozat', active: 'Aktív', archived: 'Archivált' }

export default async function AdminVkJobRolesPage({ searchParams }: { searchParams: Promise<{ szuro?: string }> }) {
  await requireVkAdmin()
  const { szuro } = await searchParams
  const [raw, pending] = await Promise.all([listJobRoleReview(300), listPendingReviewRequests('job_role')])
  // W4/F35: a munkáltató által újraküldött (moderációra váró) munkakör mindig a lista elején, szűrőtől függetlenül
  const rows = sortForReview(raw.map(r => ({ ...r, ...reviewJobRole(r) })))
  const ordered = [...rows.filter(r => pending.has(r.id)), ...rows.filter(r => !pending.has(r.id))]
  const shown = szuro === 'mind' ? ordered : ordered.filter(r => r.issues.length > 0 || pending.has(r.id))

  return (
    <VkAdminShell current="/admin/vedett-karrier/munkakorok" title="Munkakörök minőségellenőrzése"
      intro="Teendőlista: a kritikus problémák elöl. A jelzések a leírás teljességére vonatkoznak, nem a munkahely minőségére.">
      <p className="text-sm">
        {szuro === 'mind'
          ? <Link prefetch={false} className="underline inline-flex min-h-[44px] items-center" href="/admin/vedett-karrier/munkakorok">Csak a jelzéssel rendelkezők ({rows.filter(r => r.issues.length).length})</Link>
          : <Link prefetch={false} className="underline inline-flex min-h-[44px] items-center" href="/admin/vedett-karrier/munkakorok?szuro=mind">Összes munkakör ({rows.length})</Link>}
      </p>
      {shown.length === 0 ? <p className="text-sm text-gray-700">Nincs teendő.</p> : (
        <ul className="space-y-3" data-testid="vk-admin-jobroles">
          {shown.map(r => (
            <li key={r.id} className="rounded-xl border border-gray-200 bg-white p-4 space-y-2" data-testid={`vk-jr-${r.id}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-semibold text-gray-900 break-words">{r.title_hu}</h2>
                <span className="text-sm text-gray-800">{STATUS_HU[r.status] ?? r.status}</span>
              </div>
              <p className="text-sm text-gray-800 break-words">
                {r.employer_name} ({employerStatusLabelHu(r.employer_status)}) · kitöltöttség {r.profile_completion_pct}% · {QUALITY_LEVEL_HU[r.level].title}
                {' '}({r.filled}/{r.total}) · aktív lehetőség: {r.active_opportunities} · frissítve: {formatDateHu(r.updated_at)}
              </p>
              {r.issues.length > 0 && (
                <ul className="flex flex-wrap gap-2" aria-label="Jelzések">
                  {r.issues.map(i => (
                    <li key={i} className={`rounded-full px-2 py-0.5 text-xs ${JOB_ROLE_ISSUE_HU[i].critical ? 'bg-red-100 text-red-900' : 'bg-amber-100 text-amber-900'}`}>
                      {JOB_ROLE_ISSUE_HU[i].text}
                    </li>
                  ))}
                </ul>
              )}
              {pending.has(r.id) && (
                <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-950 break-words" data-testid="vk-jr-review-pending">
                  <strong>Moderációra vár</strong> – a munkáltató újraküldte: {formatDateHu(pending.get(r.id)!.requested_at)}
                  {pending.get(r.id)!.note ? <> · megjegyzése: „{pending.get(r.id)!.note}”</> : null}
                </p>
              )}
              {r.hold_reason ? (
                <>
                  <p className="text-sm text-gray-800 break-words">Visszaküldés (zárolás) oka: {r.hold_reason}</p>
                  <div className="flex flex-wrap gap-3">
                    <VkAdminActionButton request={{ kind: 'moderation_release', target: 'job_role', targetId: r.id }} label="Zárolás feloldása"
                      confirmText="Jóváhagyás: a munkáltató ezután újra közzéteheti a munkakört (automatikusan nem lesz aktív)." />
                    <VkAdminActionButton request={{ kind: 'moderation_return', target: 'job_role', targetId: r.id, reason: '' }} label="Visszaküldés javításra" variant="danger"
                      confirmText="A munkakör zárolva marad; a munkáltató az új indoklást látja."
                      reason={{ field: 'reason', label: 'Új indoklás (a munkáltató látja)', min: 10 }} />
                  </div>
                </>
              ) : (
                <VkAdminActionButton request={{ kind: 'moderation_hold', target: 'job_role', targetId: r.id, reason: '' }} label="Moderálás (zárolás)" variant="danger"
                  confirmText="A munkakör és aktív lehetőségei piszkozatba kerülnek, és a zárolás feloldásáig nem tehetők közzé."
                  reason={{ field: 'reason', label: 'Indoklás (a munkáltató látja)', min: 10 }} />
              )}
            </li>
          ))}
        </ul>
      )}
    </VkAdminShell>
  )
}
