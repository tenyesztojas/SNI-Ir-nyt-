'use client'
/**
 * Pilot létrehozása / módosítása (F13). Az alapértékek a szerveren konfigurált alapértelmezések (pilotDefaults);
 * az üzleti logika mindig a pilot saját, mentett korlátait használja. Mentés előtt megerősítést kér.
 */
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { vkAdminAction } from '../../../lib/vedett-karrier/admin/actions'
import { PILOT_BOUNDS } from '../../../lib/vedett-karrier/pilot/config'

export interface PilotFormValues { code: string; title: string; startsOn: string; endsOn: string; maxParticipants: number; maxEmployers: number; retentionDays: number }

export default function VkPilotForm({ mode, initial, programId, expectedVersion }: { mode: 'create' | 'update'; initial: PilotFormValues; programId?: string; expectedVersion?: number }) {
  const router = useRouter()
  const [v, setV] = useState(initial)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const set = <K extends keyof PilotFormValues>(k: K, val: PilotFormValues[K]) => setV(p => ({ ...p, [k]: val }))
  const p = mode === 'create' ? 'vk-pilot-new' : 'vk-pilot-edit'

  function submit() {
    setError(null); setDone(null)
    start(async () => {
      const { code, ...rest } = v
      const r = mode === 'create'
        ? await vkAdminAction({ kind: 'pilot_create', input: { code, ...rest } })
        : await vkAdminAction({ kind: 'pilot_update', input: { programId, expectedVersion, ...rest } })
      setConfirming(false)
      if (!r.ok) { setError(r.error); return }
      setDone(r.message ?? 'Mentve.')
      if (mode === 'create' && r.id) router.push(`/admin/vedett-karrier/pilotok/${r.id}`)
      else router.refresh()
    })
  }

  const num = (id: keyof PilotFormValues, label: string, b: { min: number; max: number }, help?: string) => (
    <div>
      <label htmlFor={`${p}-${id}`} className="block text-sm font-semibold text-gray-800">{label}</label>
      <input id={`${p}-${id}`} type="number" inputMode="numeric" min={b.min} max={b.max} required value={String(v[id])}
        aria-describedby={help ? `${p}-${id}-h` : undefined}
        onChange={e => set(id, Number(e.target.value) as never)} className="input-field mt-1" />
      {help && <p id={`${p}-${id}-h`} className="mt-1 text-xs text-gray-700">{help}</p>}
    </div>
  )

  return (
    <form onSubmit={e => { e.preventDefault(); setConfirming(true) }} className="rounded-xl border border-gray-200 bg-white p-4 space-y-3" aria-labelledby={`${p}-h`}>
      <h2 id={`${p}-h`} className="text-lg font-bold text-gray-900">{mode === 'create' ? 'Új pilot (piszkozat)' : 'Pilot adatai'}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {mode === 'create' && (
          <div>
            <label htmlFor={`${p}-code`} className="block text-sm font-semibold text-gray-800">Azonosító kód</label>
            <input id={`${p}-code`} required pattern="[a-z0-9][a-z0-9\-]{2,40}" value={v.code} onChange={e => set('code', e.target.value)} className="input-field mt-1"
              aria-describedby={`${p}-code-h`} />
            <p id={`${p}-code-h`} className="mt-1 text-xs text-gray-700">Kisbetű, szám, kötőjel (3–41 karakter). Később nem módosítható.</p>
          </div>
        )}
        <div>
          <label htmlFor={`${p}-title`} className="block text-sm font-semibold text-gray-800">Megnevezés</label>
          <input id={`${p}-title`} required minLength={3} maxLength={200} value={v.title} onChange={e => set('title', e.target.value)} className="input-field mt-1" />
        </div>
        <div>
          <label htmlFor={`${p}-startsOn`} className="block text-sm font-semibold text-gray-800">Kezdő nap</label>
          <input id={`${p}-startsOn`} type="date" required value={v.startsOn} onChange={e => set('startsOn', e.target.value)} className="input-field mt-1" />
        </div>
        <div>
          <label htmlFor={`${p}-endsOn`} className="block text-sm font-semibold text-gray-800">Záró nap (a nap végéig tart)</label>
          <input id={`${p}-endsOn`} type="date" required value={v.endsOn} onChange={e => set('endsOn', e.target.value)} className="input-field mt-1" />
        </div>
        {num('maxParticipants', 'Munkakeresői limit', PILOT_BOUNDS.maxParticipants)}
        {num('maxEmployers', 'Munkáltatói limit', PILOT_BOUNDS.maxEmployers)}
        {num('retentionDays', 'Visszajelzések megőrzése (nap a pilot vége után)', PILOT_BOUNDS.retentionDays, 'Ezután a visszajelzések törlődnek.')}
      </div>
      {!confirming
        ? <button type="submit" disabled={pending} className="rounded-full bg-sni-brand-teal px-4 py-2 text-sm font-semibold text-gray-900">{mode === 'create' ? 'Pilot létrehozása' : 'Módosítás mentése'}</button>
        : (
          <div role="group" aria-label="Megerősítés" className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2">
            <p className="text-sm text-gray-800">
              {mode === 'create'
                ? `Létrehozod a(z) „${v.title}” pilotot piszkozatként (${v.startsOn} – ${v.endsOn}, ${v.maxParticipants} munkakereső, ${v.maxEmployers} munkáltató)? Indítani külön kell.`
                : 'Mented a módosítást? Ha közben más is módosította a pilotot, a mentés elutasításra kerül.'}
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={submit} disabled={pending} className="rounded-full bg-sni-brand-teal px-4 py-1.5 text-sm font-semibold text-gray-900">{pending ? 'Folyamatban…' : 'Mentés – megerősítés'}</button>
              <button type="button" onClick={() => setConfirming(false)} disabled={pending} className="rounded-full border border-gray-300 bg-white px-4 py-1.5 text-sm font-semibold text-gray-800">Mégse</button>
            </div>
          </div>
        )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {done && <p role="status" className="text-sm text-green-800">{done}</p>}
    </form>
  )
}
