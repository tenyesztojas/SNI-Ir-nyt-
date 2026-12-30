'use client'
/**
 * Szakértői szerepkör megadása (F20). Csak regisztrált felhasználónak, saját magának nem; megerősítést kér.
 * A DB (vk_admin_grant_expert) ellenőrzi az admin jogot, a kompetenciákat és naplóz.
 */
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { vkAdminAction } from '../../../lib/vedett-karrier/admin/actions'
import { EXPERT_COMPETENCES, EXPERT_COMPETENCE_HU } from '../../../lib/vedett-karrier/admin/model'

export default function VkExpertGrantForm() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [comp, setComp] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function ask(e: React.FormEvent) {
    e.preventDefault(); setError(null); setDone(null)
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError('Adj meg érvényes e-mail-címet.'); return }
    if (comp.length === 0) { setError('Válassz legalább egy kompetenciát.'); return }
    setConfirming(true)
  }
  function confirm() {
    start(async () => {
      const r = await vkAdminAction({ kind: 'expert_grant', email: email.trim(), competences: comp as never, note: note.trim() || undefined })
      setConfirming(false)
      if (!r.ok) { setError(r.error); return }
      setDone(r.message ?? 'Kész.'); setEmail(''); setComp([]); setNote('')
      router.refresh()
    })
  }

  return (
    <form onSubmit={ask} className="rounded-xl border border-gray-200 bg-white p-4 space-y-3" aria-labelledby="vk-expert-grant-h">
      <h2 id="vk-expert-grant-h" className="text-lg font-bold text-gray-900">Szakértői szerepkör megadása</h2>
      <p className="text-sm text-gray-700">Fejlesztéshez és teszteléshez kizárólag szintetikus szakértői fiók használható.</p>
      <div>
        <label htmlFor="vk-expert-email" className="block text-sm font-semibold text-gray-800">A felhasználó e-mail-címe</label>
        <input id="vk-expert-email" type="email" autoComplete="off" value={email} onChange={e => setEmail(e.target.value)} className="input-field mt-1" maxLength={320} />
      </div>
      <fieldset>
        <legend className="text-sm font-semibold text-gray-800">Kompetenciák</legend>
        <div className="mt-1 flex flex-wrap gap-3">
          {EXPERT_COMPETENCES.map(c => (
            <label key={c} className="inline-flex min-h-[24px] items-center gap-2 py-1 text-sm text-gray-800">
              <input type="checkbox" checked={comp.includes(c)} onChange={e => setComp(e.target.checked ? [...comp, c] : comp.filter(x => x !== c))} />
              {EXPERT_COMPETENCE_HU[c]}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="vk-expert-note" className="block text-sm font-semibold text-gray-800">Megjegyzés (nem kötelező)</label>
        <input id="vk-expert-note" value={note} onChange={e => setNote(e.target.value)} className="input-field mt-1" maxLength={500} />
      </div>
      {!confirming
        ? <button type="submit" className="rounded-full bg-sni-brand-teal px-4 py-2 text-sm font-semibold text-gray-900" disabled={pending}>Szerepkör megadása</button>
        : (
          <div role="group" aria-label="Megerősítés" className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2">
            <p className="text-sm text-gray-800">Biztosan szakértői szerepkört adsz ennek a felhasználónak: {email.trim()}? A szakértő látja a validációs tételeket és döntést rögzíthet.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={confirm} disabled={pending} className="rounded-full bg-sni-brand-teal px-4 py-1.5 text-sm font-semibold text-gray-900">{pending ? 'Folyamatban…' : 'Megadás – megerősítés'}</button>
              <button type="button" onClick={() => setConfirming(false)} disabled={pending} className="rounded-full border border-gray-300 bg-white px-4 py-1.5 text-sm font-semibold text-gray-800">Mégse</button>
            </div>
          </div>
        )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {done && <p role="status" className="text-sm text-green-800">{done}</p>}
    </form>
  )
}
