'use client'
/**
 * Védett Karrier – kritikus adminművelet megerősítéssel (F13/F20).
 * Első kattintás: megerősítő panel (szöveg + opcionálisan kötelező indoklás); csak a „Megerősítés” küld kérést.
 * A jogosultság, az idempotencia és a konkurens módosítás ellenőrzése a szerveren / adatbázisban történik.
 */
import { useId, useState, useTransition } from 'react'
import { vkAdminFlash } from './VkAdminFlash'
import { useRouter } from 'next/navigation'
import { vkAdminAction, type VkAdminRequest } from '../../../lib/vedett-karrier/admin/actions'

type Variant = 'primary' | 'danger' | 'neutral'
const BTN: Record<Variant, string> = {
  primary: 'rounded-full bg-sni-brand-teal px-4 py-1.5 text-sm font-semibold text-gray-900 disabled:opacity-50',
  danger: 'rounded-full border border-red-300 bg-white px-4 py-1.5 text-sm font-semibold text-red-700 disabled:opacity-50',
  neutral: 'rounded-full border border-gray-300 bg-white px-4 py-1.5 text-sm font-semibold text-gray-800 disabled:opacity-50',
}

export default function VkAdminActionButton({
  request,
  label,
  confirmText,
  variant = 'neutral',
  reason,
  testId,
}: {
  request: VkAdminRequest
  label: string
  confirmText: string
  variant?: Variant
  /** kötelező / opcionális indoklás: a megadott mezőbe kerül a kérésben */
  reason?: { field: 'reason' | 'note'; label: string; min: number; max?: number }
  testId?: string
}) {
  const router = useRouter()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function confirm() {
    setError(null)
    const t = text.trim()
    if (reason && t.length < reason.min) { setError(`Adj meg legalább ${reason.min} karakteres indoklást.`); return }
    const req = (reason && t ? { ...request, [reason.field]: t } : request) as VkAdminRequest
    start(async () => {
      const r = await vkAdminAction(req)
      if (!r.ok) { setError(r.error); return }
      setOpen(false); setText(''); setDone(r.message ?? 'Kész.')
      vkAdminFlash(r.message ?? 'Kész.')   // a keretben is megjelenik: a frissítés áthelyezheti ezt a sort
      router.refresh()
    })
  }

  return (
    <div className="space-y-2" data-testid={testId}>
      {!open && (
        <button type="button" className={BTN[variant]} disabled={pending} onClick={() => { setOpen(true); setDone(null); setError(null) }}>
          {label}
        </button>
      )}
      {open && (
        <div role="group" aria-labelledby={`${id}-q`} className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2">
          <p id={`${id}-q`} className="text-sm text-gray-800">{confirmText}</p>
          {reason && (
            <div>
              <label htmlFor={`${id}-r`} className="block text-xs font-semibold text-gray-700">{reason.label}</label>
              <textarea id={`${id}-r`} value={text} onChange={e => setText(e.target.value)} rows={2} maxLength={reason.max ?? 1000}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={variant === 'danger' ? 'rounded-full bg-red-700 px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-50' : BTN.primary}
              disabled={pending} onClick={confirm}>
              {pending ? 'Folyamatban…' : `${label} – megerősítés`}
            </button>
            <button type="button" className={BTN.neutral} disabled={pending} onClick={() => { setOpen(false); setError(null) }}>Mégse</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {done && <p role="status" className="text-sm text-green-800">{done}</p>}
    </div>
  )
}
