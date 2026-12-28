'use client'
/**
 * Védett Karrier pilot – résztvevői felület (F13): meghívó beváltása, visszajelzés, hibajelzés, kilépés.
 * Minden döntés a szerveren / DB-ben (vk_pilot_redeem, vk_pilot_feedback_guard, vk_pilot_leave).
 */
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { leavePilot, redeemPilotInvitation, sendPilotBugReport, sendPilotFeedback } from '../../../lib/vedett-karrier/pilot/participant-actions'
import {
  BUG_CATEGORIES, BUG_CATEGORY_HU, DIFFICULTIES, DIFFICULTY_HU, PILOT_PAGE_HU, PILOT_PAGE_KEYS, SEVERITIES, SEVERITY_HU,
} from '../../../lib/vedett-karrier/pilot/model'

type R = { ok: true; message: string } | { ok: false; error: string }
function Msg({ r }: { r: R | null }) {
  if (!r) return null
  return r.ok ? <p role="status" className="text-sm text-green-800">{r.message}</p> : <p role="alert" className="text-sm text-red-700">{r.error}</p>
}

export function VkPilotRedeemForm({ initialToken }: { initialToken: string }) {
  const router = useRouter()
  const [token, setToken] = useState(initialToken)
  const [r, setR] = useState<R | null>(null)
  const [pending, start] = useTransition()
  return (
    <form className="card space-y-3" aria-labelledby="vk-redeem-h" onSubmit={e => { e.preventDefault(); setR(null); start(async () => { const x = await redeemPilotInvitation({ token }); setR(x); if (x.ok) router.refresh() }) }}>
      <h2 id="vk-redeem-h" className="text-lg font-bold text-gray-900">Csatlakozás meghívóval</h2>
      <div>
        <label htmlFor="vk-redeem-token" className="block text-sm font-semibold text-gray-800">Meghívókód</label>
        <input id="vk-redeem-token" value={token} onChange={e => setToken(e.target.value)} className="input-field mt-1 font-mono" autoComplete="off" spellCheck={false}
          aria-describedby="vk-redeem-help" />
        <p id="vk-redeem-help" className="mt-1 text-xs text-gray-700">A kódot a pilot szervezőjétől kaptad. Egyszer használható, és lejár.</p>
      </div>
      <button type="submit" disabled={pending} className="rounded-full bg-sni-brand-teal px-6 py-3 text-base font-bold text-gray-900 disabled:opacity-50">{pending ? 'Folyamatban…' : 'Csatlakozom'}</button>
      <Msg r={r} />
    </form>
  )
}

export function VkPilotFeedbackForm({ programId }: { programId: string }) {
  const [mode, setMode] = useState<'feedback' | 'bug'>('feedback')
  const [page, setPage] = useState<string>('altalanos')
  const [rating, setRating] = useState('')
  const [difficulty, setDifficulty] = useState('')
  const [category, setCategory] = useState<string>('nem_mukodik')
  const [severity, setSeverity] = useState<string>('medium')
  const [comment, setComment] = useState('')
  const [r, setR] = useState<R | null>(null)
  const [pending, start] = useTransition()
  const id = `vk-fb-${programId.slice(0, 8)}`

  function submit(e: React.FormEvent) {
    e.preventDefault(); setR(null)
    start(async () => {
      const x = mode === 'feedback'
        ? await sendPilotFeedback({ programId, pageKey: page, rating: rating ? Number(rating) : undefined, difficulty: difficulty || undefined, comment: comment.trim() || undefined })
        : await sendPilotBugReport({ programId, pageKey: page, category, severity, comment: comment.trim() || undefined })
      setR(x)
      if (x.ok) { setRating(''); setDifficulty(''); setComment('') }
    })
  }

  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Visszajelzés küldése">
      <fieldset>
        <legend className="text-sm font-semibold text-gray-800">Mit szeretnél küldeni?</legend>
        <div className="mt-1 flex flex-wrap gap-4">
          <label className="inline-flex items-center gap-2 text-sm"><input type="radio" name={`${id}-mode`} checked={mode === 'feedback'} onChange={() => setMode('feedback')} /> Visszajelzés</label>
          <label className="inline-flex items-center gap-2 text-sm"><input type="radio" name={`${id}-mode`} checked={mode === 'bug'} onChange={() => setMode('bug')} /> Hibajelzés</label>
        </div>
      </fieldset>
      <div>
        <label htmlFor={`${id}-page`} className="block text-sm font-semibold text-gray-800">Melyik részről?</label>
        <select id={`${id}-page`} value={page} onChange={e => setPage(e.target.value)} className="input-field mt-1">
          {PILOT_PAGE_KEYS.map(k => <option key={k} value={k}>{PILOT_PAGE_HU[k]}</option>)}
        </select>
      </div>
      {mode === 'feedback' ? (
        <>
          <div>
            <label htmlFor={`${id}-rating`} className="block text-sm font-semibold text-gray-800">Mennyire volt hasznos? (nem kötelező)</label>
            <select id={`${id}-rating`} value={rating} onChange={e => setRating(e.target.value)} className="input-field mt-1">
              <option value="">Nem adok értékelést</option>
              {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n} – {['egyáltalán nem', 'kevéssé', 'közepesen', 'nagyon', 'teljesen'][n - 1]}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-diff`} className="block text-sm font-semibold text-gray-800">Nehéz volt használni? (nem kötelező)</label>
            <select id={`${id}-diff`} value={difficulty} onChange={e => setDifficulty(e.target.value)} className="input-field mt-1">
              <option value="">Nem válaszolok</option>
              {DIFFICULTIES.map(d => <option key={d} value={d}>{DIFFICULTY_HU[d]}</option>)}
            </select>
          </div>
        </>
      ) : (
        <>
          <div>
            <label htmlFor={`${id}-cat`} className="block text-sm font-semibold text-gray-800">Milyen hiba?</label>
            <select id={`${id}-cat`} value={category} onChange={e => setCategory(e.target.value)} className="input-field mt-1">
              {BUG_CATEGORIES.map(c => <option key={c} value={c}>{BUG_CATEGORY_HU[c]}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-sev`} className="block text-sm font-semibold text-gray-800">Mennyire zavaró?</label>
            <select id={`${id}-sev`} value={severity} onChange={e => setSeverity(e.target.value)} className="input-field mt-1">
              {SEVERITIES.map(s => <option key={s} value={s}>{SEVERITY_HU[s]}</option>)}
            </select>
          </div>
        </>
      )}
      <div>
        <label htmlFor={`${id}-comment`} className="block text-sm font-semibold text-gray-800">Megjegyzés (nem kötelező, legfeljebb 500 karakter)</label>
        <textarea id={`${id}-comment`} value={comment} onChange={e => setComment(e.target.value)} maxLength={500} rows={3} className="input-field mt-1" aria-describedby={`${id}-privacy`} />
        <p id={`${id}-privacy`} className="mt-1 text-xs text-gray-700">Ne írj ide nevet, elérhetőséget vagy egészségügyi adatot. A szervezők csak összesített adatot látnak.</p>
      </div>
      <button type="submit" disabled={pending} className="rounded-full border-2 border-sni-brand-navy bg-white px-5 py-2 text-sm font-bold text-sni-brand-navy disabled:opacity-50">{pending ? 'Küldés…' : mode === 'feedback' ? 'Visszajelzés küldése' : 'Hibajelzés küldése'}</button>
      <Msg r={r} />
    </form>
  )
}

export function VkPilotLeaveButton({ programId }: { programId: string }) {
  const router = useRouter()
  const [confirm, setConfirm] = useState(false)
  const [r, setR] = useState<R | null>(null)
  const [pending, start] = useTransition()
  return (
    <div className="space-y-2">
      {!confirm ? (
        <button type="button" onClick={() => setConfirm(true)} className="rounded-full border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-700">Kilépés a pilotból</button>
      ) : (
        <div role="group" aria-label="Kilépés megerősítése" className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2">
          <p className="text-sm text-gray-800">Biztosan kilépsz? A visszajelzéseidet töröljük, és csak új meghívóval csatlakozhatsz újra.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={pending} onClick={() => start(async () => { const x = await leavePilot({ programId }); setR(x); setConfirm(false); if (x.ok) router.refresh() })}
              className="rounded-full bg-red-700 px-4 py-1.5 text-sm font-semibold text-white">{pending ? 'Folyamatban…' : 'Kilépés – megerősítés'}</button>
            <button type="button" disabled={pending} onClick={() => setConfirm(false)} className="rounded-full border border-gray-300 bg-white px-4 py-1.5 text-sm font-semibold text-gray-800">Mégse</button>
          </div>
        </div>
      )}
      <Msg r={r} />
    </div>
  )
}
