'use client'
/**
 * Védett Karrier – F12: munkáltatói szervezetiadat-módosítási kérelmek adminisztrátori elbírálása (Client Component)
 *
 * A jelenlegi és a javasolt adatot egymás mellett mutatja; jóváhagyás és indokolt elutasítás megerősítéssel.
 * A végső ellenőrzés (admin, saját fiók tiltása, függő állapot, jóváhagyott munkáltató) a szerveren és a DB-ben történik.
 * Szándékosan nem <li> elemekből áll: a munkáltatói kártyák listáját (li) nem zavarja.
 */

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { adminReviewVkEmployerProfileRequest } from '../../../lib/vedett-karrier/employer/profile-actions'
import { PROFILE_MIN_REJECT_REASON } from '../../../lib/vedett-karrier/employer/profile'

export interface ReviewItem {
  id: string
  organizationName: string
  employerStatus: string
  ownIsSelf: boolean
  previousName: string
  previousWebsite: string | null
  proposedName: string
  proposedWebsite: string | null
  createdLabel: string
}

function Row({ r }: { r: ReviewItem }) {
  const router = useRouter()
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function submit() {
    if (!mode) return
    setError(null)
    if (mode === 'reject' && reason.trim().length < PROFILE_MIN_REJECT_REASON) {
      setError(`Adj meg legalább ${PROFILE_MIN_REJECT_REASON} karakteres indoklást.`)
      return
    }
    startTransition(async () => {
      const res = await adminReviewVkEmployerProfileRequest({ requestId: r.id, approve: mode === 'approve', reason: reason.trim() || undefined })
      if (!res.ok) { setError(res.error); return }
      setMode(null); setReason('')
      router.refresh()
    })
  }

  const nameChanged = r.previousName !== r.proposedName
  const webChanged = (r.previousWebsite ?? null) !== (r.proposedWebsite ?? null)
  return (
    <article className="rounded-xl border border-amber-300 bg-white p-4 space-y-2" data-testid="vk-profile-request" data-request-id={r.id} aria-label={`Módosítási kérelem: ${r.organizationName}`}>
      <p className="font-semibold text-gray-900 break-words">{r.organizationName}</p>
      <p className="text-xs text-gray-700">Beküldve: {r.createdLabel} · munkáltató státusza: {r.employerStatus === 'approved' ? 'jóváhagyott' : r.employerStatus}</p>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={`Jelenlegi és javasolt adatok: ${r.organizationName}`}>
        <table className="w-full min-w-[18rem] text-sm">
          <thead><tr className="text-left text-xs text-gray-700"><th scope="col" className="py-1 pr-3">Mező</th><th scope="col" className="py-1 pr-3">Jelenlegi</th><th scope="col" className="py-1">Javasolt</th></tr></thead>
          <tbody>
            <tr className="border-t border-gray-100 align-top"><th scope="row" className="py-1 pr-3 text-left font-normal">Szervezet neve</th><td className="py-1 pr-3 break-words">{r.previousName}</td><td className={`py-1 break-words ${nameChanged ? 'font-semibold' : ''}`}>{r.proposedName}</td></tr>
            <tr className="border-t border-gray-100 align-top"><th scope="row" className="py-1 pr-3 text-left font-normal">Weboldal</th><td className="py-1 pr-3 break-all">{r.previousWebsite ?? '–'}</td><td className={`py-1 break-all ${webChanged ? 'font-semibold' : ''}`}>{r.proposedWebsite ?? '–'}</td></tr>
          </tbody>
        </table>
      </div>
      {r.ownIsSelf ? <p className="text-xs text-gray-700">Saját munkáltatói fiók kérelméről nem dönthetsz.</p> : (
        <>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={isPending} aria-expanded={mode === 'approve'} onClick={() => { setMode('approve'); setError(null) }}
              className="rounded-full bg-sni-brand-teal px-4 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-50">Módosítás jóváhagyása</button>
            <button type="button" disabled={isPending} aria-expanded={mode === 'reject'} onClick={() => { setMode('reject'); setError(null) }}
              className="rounded-full border border-red-300 px-4 py-1.5 text-xs font-semibold text-red-800 disabled:opacity-50">Módosítás elutasítása</button>
          </div>
          {mode && (
            <div className="space-y-2" role="group" aria-label={mode === 'approve' ? 'Jóváhagyás megerősítése' : 'Elutasítás megerősítése'}>
              {mode === 'reject' ? (
                <>
                  <label className="block text-xs font-semibold text-gray-800" htmlFor={`profile-reason-${r.id}`}>Indoklás (elutasítás) – a munkáltató látja</label>
                  <textarea id={`profile-reason-${r.id}`} value={reason} onChange={e => setReason(e.target.value)} maxLength={1000} rows={3}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                </>
              ) : <p className="text-sm text-gray-800">Biztosan jóváhagyod? A javasolt név és weboldal azonnal érvényes lesz.</p>}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={isPending} onClick={submit}
                  className={mode === 'approve' ? 'rounded-full bg-sni-brand-teal px-4 py-1.5 text-xs font-semibold text-gray-900 disabled:opacity-50' : 'rounded-full bg-red-700 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50'}>
                  {isPending ? 'Mentés…' : mode === 'approve' ? 'Jóváhagyás véglegesítése' : 'Elutasítás véglegesítése'}
                </button>
                <button type="button" disabled={isPending} onClick={() => { setMode(null); setError(null) }}
                  className="rounded-full border border-gray-300 px-4 py-1.5 text-xs font-semibold text-gray-800 disabled:opacity-50">Mégse</button>
              </div>
            </div>
          )}
          {error && <p className="text-xs text-red-700" role="alert">{error}</p>}
        </>
      )}
    </article>
  )
}

export default function VkEmployerProfileReviewList({ items }: { items: ReviewItem[] }) {
  if (items.length === 0) return <p className="text-sm text-gray-700">Nincs elbírálásra váró adatmódosítás.</p>
  return <div className="space-y-3">{items.map(r => <Row key={r.id} r={r} />)}</div>
}
