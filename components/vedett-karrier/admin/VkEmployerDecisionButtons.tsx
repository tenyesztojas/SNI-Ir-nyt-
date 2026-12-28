'use client'
/**
 * Védett Karrier – adminisztrátori döntés egy munkáltatóról (Client Component)
 * F1 – önálló VK-adminisztráció
 *
 * Csak a megengedett átmenetekhez mutat gombot; minden döntés megerősítést kér (F20),
 * elutasításhoz és felfüggesztéshez kötelező indoklás. A végső ellenőrzés a szerveren és az adatbázisban történik.
 */

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { adminSetVkEmployerStatus } from '../../../lib/vedett-karrier/admin/employer-actions'
import {
  allowedAdminTransitions,
  statusRequiresReason,
  VK_MIN_STATUS_REASON_LENGTH,
  type VkAdminTargetStatus,
} from '../../../lib/vedett-karrier/employer/status'

const ACTION_LABEL: Record<VkAdminTargetStatus, string> = {
  approved: 'Jóváhagyás',
  rejected: 'Elutasítás',
  suspended: 'Felfüggesztés',
}

export default function VkEmployerDecisionButtons({
  employerId,
  currentStatus,
  disabled,
}: {
  employerId: string
  currentStatus: string
  disabled?: boolean
}) {
  const router = useRouter()
  const [selected, setSelected] = useState<VkAdminTargetStatus | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const targets = allowedAdminTransitions(currentStatus)

  const labelFor = (t: VkAdminTargetStatus) => (currentStatus === 'suspended' && t === 'approved' ? 'Újraaktiválás' : ACTION_LABEL[t])

  if (disabled) {
    return <p className="text-xs text-gray-500">Saját munkáltatói fiókról nem dönthetsz.</p>
  }
  if (targets.length === 0) return null

  function submit(target: VkAdminTargetStatus) {
    setError(null)
    if (statusRequiresReason(target) && reason.trim().length < VK_MIN_STATUS_REASON_LENGTH) {
      setSelected(target)
      setError(`Adj meg legalább ${VK_MIN_STATUS_REASON_LENGTH} karakteres indoklást.`)
      return
    }
    startTransition(async () => {
      const result = await adminSetVkEmployerStatus({
        employerId,
        toStatus: target,
        reason: reason.trim() || undefined,
      })
      if (!result.ok) { setError(result.error); return }
      setSelected(null)
      setReason('')
      router.refresh()
    })
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {targets.map(target => (
          <button
            key={target}
            type="button"
            disabled={isPending}
            aria-expanded={selected === target}
            onClick={() => { setSelected(target); setError(null) }}
            className={
              target === 'approved'
                ? 'rounded-full bg-sni-brand-teal px-4 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-50'
                : 'rounded-full border border-red-300 px-4 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50'
            }
          >
            {labelFor(target)}
          </button>
        ))}
      </div>
      {selected && (
        <div className="space-y-2" role="group" aria-label={`${labelFor(selected)} megerősítése`}>
          {statusRequiresReason(selected) ? (
            <>
              <label className="block text-xs font-semibold text-gray-700" htmlFor={`reason-${employerId}`}>
                Indoklás ({ACTION_LABEL[selected].toLowerCase()}) – a munkáltató látja
              </label>
              <textarea
                id={`reason-${employerId}`}
                value={reason}
                onChange={e => setReason(e.target.value)}
                maxLength={1000}
                rows={3}
                autoFocus
                className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm"
              />
            </>
          ) : (
            <p className="text-sm text-gray-800">
              {selected === 'approved' && currentStatus === 'suspended'
                ? 'Biztosan újraaktiválod a munkáltatót? Munkakörei és lehetőségei újra közzétehetők lesznek.'
                : 'Biztosan jóváhagyod a munkáltatót? Ezután munkaköröket és lehetőségeket tehet közzé.'}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isPending}
              onClick={() => submit(selected)}
              className={selected === 'approved'
                ? 'rounded-full bg-sni-brand-teal px-4 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-50'
                : 'rounded-full bg-red-700 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50'}
            >
              {isPending ? 'Mentés…' : `${labelFor(selected)} megerősítése`}
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => { setSelected(null); setError(null) }}
              className="rounded-full border border-gray-300 px-4 py-1.5 text-xs font-semibold text-gray-700 disabled:opacity-50"
            >
              Mégse
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
    </div>
  )
}
