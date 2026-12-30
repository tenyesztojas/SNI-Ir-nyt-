/**
 * W4/F35 – egységes állapotjelző a munkáltatói felületen (szöveg + szín; a szín sosem az egyetlen jelzés).
 */
import { OPPORTUNITY_LIFECYCLE_HU, type OpportunityLifecycle } from '../../../lib/vedett-karrier/employer/opportunity-lifecycle'

const TONE: Record<string, string> = {
  neutral: 'bg-amber-100 text-amber-900',
  info: 'bg-blue-100 text-blue-950',
  ok: 'bg-teal-50 text-teal-800',
  warn: 'bg-red-100 text-red-900',
  muted: 'bg-gray-100 text-gray-700',
}

export default function VkLifecycleBadge({ state, testId }: { state: OpportunityLifecycle; testId?: string }) {
  const s = OPPORTUNITY_LIFECYCLE_HU[state]
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full px-3 py-1 text-xs font-semibold ${TONE[s.tone]}`} data-state={state} data-testid={testId}>
      {s.label}
    </span>
  )
}
