/**
 * Védett Karrier – munkáltatói státusz jelölése (szöveg + szín + jel, nem csak szín)
 * F1.3 – a JobRoleCard státuszjelölésével egységes, kerekített címke.
 */

import { employerStatusLabelHu, isVkEmployerStatus, type VkEmployerStatus } from '../../../lib/vedett-karrier/employer/status'

const STYLE: Record<VkEmployerStatus, { cls: string; mark: string }> = {
  pending: { cls: 'bg-amber-50 text-amber-800 border-amber-200', mark: '…' },
  approved: { cls: 'bg-teal-50 text-teal-800 border-teal-200', mark: '✓' },
  rejected: { cls: 'bg-red-50 text-red-800 border-red-200', mark: '✕' },
  suspended: { cls: 'bg-gray-100 text-gray-800 border-gray-300', mark: '‖' },
}

export default function VkEmployerStatusBadge({ status }: { status: string }) {
  const style = isVkEmployerStatus(status) ? STYLE[status] : { cls: 'bg-gray-100 text-gray-700 border-gray-300', mark: '?' }
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${style.cls}`}>
      <span aria-hidden="true">{style.mark}</span>
      {employerStatusLabelHu(status)}
    </span>
  )
}
