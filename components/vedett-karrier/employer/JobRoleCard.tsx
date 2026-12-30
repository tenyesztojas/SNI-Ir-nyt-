/**
 * Védett Karrier – Job Role Card (employer dashboard)
 * Sprint 4
 *
 * Mutat: cím, telephely, státusz, completion %.
 * NEM mutat: suitability, score, badge, minősítés.
 */

import Link from 'next/link'
import type { JobRoleRow, WorkplaceRow } from '../../../lib/vedett-karrier/types/employer'
import { familyLabelHu } from '../../../lib/vedett-karrier/employer/labels'
import { jobRoleLifecycle, JOB_ROLE_LIFECYCLE_HU, type JobRoleLifecycle } from '../../../lib/vedett-karrier/employer/lifecycle'

const STATUS_CLS: Record<JobRoleLifecycle, string> = {
  draft:    'bg-gray-100 text-gray-700',
  active:   'bg-teal-50 text-teal-800',
  paused:   'bg-amber-50 text-amber-800',
  archived: 'bg-gray-100 text-gray-700',
}

interface Props {
  role: JobRoleRow
  workplace: WorkplaceRow | null
  /** munkakörcsalád slug → név (a nyers slug nem jelenik meg) */
  familyNames?: Record<string, string>
}

export default function JobRoleCard({ role, workplace, familyNames }: Props) {
  const lc = jobRoleLifecycle(role)
  const statusInfo = { label: JOB_ROLE_LIFECYCLE_HU[lc].label, cls: STATUS_CLS[lc] }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-sm font-semibold text-gray-800 break-words min-w-0">{role.title_hu}</h3>
        <span className={`flex-shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${statusInfo.cls}`}>
          {statusInfo.label}
        </span>
      </div>

      {workplace && (
        <p className="text-xs text-gray-500">
          📍 {workplace.name_hu}{workplace.city ? `, ${workplace.city}` : ''}
        </p>
      )}

      {role.job_family_slug && (
        <p className="text-xs text-teal-700">Munkakörcsalád: {familyLabelHu(role.job_family_slug, familyNames)}</p>
      )}

      {/* Completion bar */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <p className="text-xs text-gray-500">VKMM leírás teljessége</p>
          <p className="text-xs text-gray-600 font-medium">{role.profile_completion_pct}%</p>
        </div>
        <div className="bg-gray-100 rounded-full h-1.5">
          <div
            className="bg-sni-brand-teal h-1.5 rounded-full transition-all"
            style={{ width: `${role.profile_completion_pct}%` }}
          />
        </div>
      </div>

      <div className="flex gap-2 mt-1">
        {lc !== 'archived' && (
        <Link
          href={`/vedett-karrier/munkaltato/munkakorok/${role.id}/szerkesztes`}
          className="flex-1 inline-flex min-h-[44px] items-center justify-center text-center rounded-full border border-sni-brand-teal px-3 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-50"
          aria-label={`${role.title_hu} – szerkesztés`}
        >
          Szerkesztés
        </Link>
        )}
        <Link
          href={`/vedett-karrier/munkaltato/munkakorok/${role.id}`}
          className="flex-1 inline-flex min-h-[44px] items-center justify-center text-center rounded-full bg-sni-brand-teal px-3 py-1.5 text-xs font-semibold text-gray-900 hover:opacity-90"
          aria-label={`${role.title_hu} – Kezelés és Térkép`}
        >
          Kezelés és Térkép
        </Link>
      </div>
    </div>
  )
}
