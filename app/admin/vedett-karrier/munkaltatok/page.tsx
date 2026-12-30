/**
 * Admin – Védett Karrier munkáltatók
 * F1 – önálló VK-adminisztráció (vk_employers)
 *
 * Az /admin layout már csak adminnak renderel; itt újra ellenőrizzük (fail-closed).
 * Clean-room: a régi /admin/vedettmunka felülettől független.
 */

import { redirect } from 'next/navigation'
import {
  isCurrentUserAdmin,
  listVkEmployersForAdmin,
  listVkEmployerStatusEvents,
} from '../../../../lib/vedett-karrier/admin/employers'
import { employerStatusLabelHu } from '../../../../lib/vedett-karrier/employer/status'
import VkEmployerStatusBadge from '../../../../components/vedett-karrier/employer/VkEmployerStatusBadge'
import VkEmployerDecisionButtons from '../../../../components/vedett-karrier/admin/VkEmployerDecisionButtons'
import type { EmployerRow } from '../../../../lib/vedett-karrier/types/employer'
import type { VkEmployerStatusEvent } from '../../../../lib/vedett-karrier/admin/employers'
import VkAdminShell from '../../../../components/vedett-karrier/admin/VkAdminShell'
import VkEmployerProfileReviewList from '../../../../components/vedett-karrier/employer/VkEmployerProfileReviewList'
import { listPendingProfileRequestsForAdmin } from '../../../../lib/vedett-karrier/employer/profile-data'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Védett Karrier munkáltatók – Admin' }

function formatDate(value: string | null): string {
  if (!value) return '–'
  return new Date(value).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' })
}

function EmployerCard({ employer, adminUserId, history }: { employer: EmployerRow; adminUserId: string; history: VkEmployerStatusEvent[] }) {
  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4 space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold text-gray-900">{employer.organization_name}</p>
        <VkEmployerStatusBadge status={employer.status} />
      </div>
      <p className="text-sm text-gray-600">Kapcsolattartó: {employer.contact_email}</p>
      {employer.website_url && (
        <p className="text-sm text-gray-600">
          Weboldal:{' '}
          <a href={employer.website_url} target="_blank" rel="noopener noreferrer nofollow" className="underline">
            {employer.website_url}
          </a>
        </p>
      )}
      {employer.status_reason && (
        <p className="text-sm text-gray-600">Indoklás: {employer.status_reason}</p>
      )}
      <p className="text-xs text-gray-700">
        Regisztrált: {formatDate(employer.created_at)} · Utolsó döntés: {formatDate(employer.status_changed_at)}
      </p>
      <VkEmployerDecisionButtons
        employerId={employer.id}
        currentStatus={employer.status}
        disabled={employer.owner_user_id === adminUserId}
      />
      <details className="text-sm">
        <summary className="cursor-pointer text-gray-800 min-h-[24px] py-1">Státusztörténet ({history.length})</summary>
        {history.length === 0 ? <p className="mt-1 text-gray-700">Nincs naplózott változás.</p> : (
          <ol className="mt-1 space-y-1">
            {history.map(ev => (
              <li key={ev.id} className="text-gray-800">
                {formatDate(ev.created_at)}: {employerStatusLabelHu(ev.from_status)} → {employerStatusLabelHu(ev.to_status)}
                {' '}({ev.actor_kind === 'admin' ? 'admin' : 'tulajdonos'}){ev.reason ? ` – ${ev.reason}` : ''}
              </li>
            ))}
          </ol>
        )}
      </details>
    </li>
  )
}

export default async function AdminVkEmployersPage() {
  const { userId, isAdmin } = await isCurrentUserAdmin()
  if (!userId || !isAdmin) redirect('/')

  const [employers, events, profileRequests] = await Promise.all([
    listVkEmployersForAdmin(),
    listVkEmployerStatusEvents(500),
    listPendingProfileRequestsForAdmin(),   // F12: szervezetiadat-módosítási kérelmek
  ])
  const byId = new Map(employers.map(e => [e.id, e.organization_name]))
  const historyOf = (id: string) => events.filter(ev => ev.employer_id === id)
  const recent = events.slice(0, 100)
  const pending = employers.filter(e => e.status === 'pending')
  const others = employers.filter(e => e.status !== 'pending')

  return (
    <VkAdminShell current="/admin/vedett-karrier/munkaltatok" title="Védett Karrier – munkáltatók"
      intro="Jóváhagyás, indokolt elutasítás, felfüggesztés és újraaktiválás. Minden döntés megerősítést kér és naplózásra kerül.">
      <section>
        <h2 className="text-lg font-bold text-gray-900 mb-3">Jóváhagyásra vár ({pending.length})</h2>
        {pending.length === 0
          ? <p className="text-sm text-gray-700">Nincs elbírálásra váró munkáltató.</p>
          : <ul className="space-y-3">{pending.map(e => <EmployerCard key={e.id} employer={e} adminUserId={userId} history={historyOf(e.id)} />)}</ul>}
      </section>

      <section>
        <h2 className="text-lg font-bold text-gray-900 mb-3">Többi munkáltató ({others.length})</h2>
        {others.length === 0
          ? <p className="text-sm text-gray-700">Nincs ilyen munkáltató.</p>
          : <ul className="space-y-3">{others.map(e => <EmployerCard key={e.id} employer={e} adminUserId={userId} history={historyOf(e.id)} />)}</ul>}
      </section>

      <section aria-labelledby="vk-profile-requests-heading">
        <h2 id="vk-profile-requests-heading" className="text-lg font-bold text-gray-900 mb-3">Szervezeti adatok módosítása – elbírálásra vár ({profileRequests.length})</h2>
        <VkEmployerProfileReviewList items={profileRequests.map(r => ({
          id: r.id, organizationName: r.vk_employers?.organization_name ?? r.previous_organization_name,
          employerStatus: r.vk_employers?.status ?? '–', ownIsSelf: r.vk_employers?.owner_user_id === userId,
          previousName: r.previous_organization_name, previousWebsite: r.previous_website_url,
          proposedName: r.proposed_organization_name, proposedWebsite: r.proposed_website_url, createdLabel: formatDate(r.created_at),
        }))} />
      </section>

      <section>
        <h2 className="text-lg font-bold text-gray-900 mb-3">Auditnapló (utolsó 100 döntés)</h2>
        {recent.length === 0 ? (
          <p className="text-sm text-gray-700">Még nincs naplózott döntés.</p>
        ) : (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Görgethető táblázat">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-700">
                  <th className="py-2 pr-3">Időpont</th>
                  <th className="py-2 pr-3">Munkáltató</th>
                  <th className="py-2 pr-3">Változás</th>
                  <th className="py-2 pr-3">Döntéshozó</th>
                  <th className="py-2">Indoklás</th>
                </tr>
              </thead>
              <tbody>
                {recent.map(ev => (
                  <tr key={ev.id} className="border-t border-gray-100 align-top">
                    <td className="py-2 pr-3 whitespace-nowrap">{formatDate(ev.created_at)}</td>
                    <td className="py-2 pr-3">{ev.employer_id ? (byId.get(ev.employer_id) ?? ev.employer_id) : 'törölt fiók'}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {employerStatusLabelHu(ev.from_status)} → {employerStatusLabelHu(ev.to_status)}
                    </td>
                    <td className="py-2 pr-3">{ev.actor_kind === 'admin' ? 'admin' : 'tulajdonos'} · {ev.actor_user_id.slice(0, 8)}</td>
                    <td className="py-2">{ev.reason ?? '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </VkAdminShell>
  )
}
