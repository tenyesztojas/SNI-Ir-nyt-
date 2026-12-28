'use client'
/**
 * Pilot-meghívó létrehozása (F13). A nyers kódot a DB csak egyszer adja vissza (csak a lenyomata tárolódik):
 * itt jelenik meg egyszer, utána nem kérhető le újra.
 */
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { vkAdminAction } from '../../../lib/vedett-karrier/admin/actions'
import { PILOT_BOUNDS } from '../../../lib/vedett-karrier/pilot/config'

export default function VkPilotInvite({ programId, defaultTtl, siteUrl }: { programId: string; defaultTtl: number; siteUrl: string }) {
  const router = useRouter()
  const [role, setRole] = useState<'participant' | 'employer'>('participant')
  const [ttl, setTtl] = useState(defaultTtl)
  const [token, setToken] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function create(e: React.FormEvent) {
    e.preventDefault(); setError(null); setToken(null)
    start(async () => {
      const r = await vkAdminAction({ kind: 'pilot_invite', programId, role, ttlDays: Number(ttl) })
      if (!r.ok || !r.token) { setError(r.ok ? 'A meghívó nem jött létre.' : r.error); return }
      setToken(r.token)
      router.refresh()
    })
  }

  return (
    <form onSubmit={create} className="rounded-xl border border-gray-200 bg-white p-4 space-y-3" aria-labelledby="vk-invite-h">
      <h3 id="vk-invite-h" className="font-bold text-gray-900">Új meghívó</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="vk-invite-role" className="block text-sm font-semibold text-gray-800">Szerepkör</label>
          <select id="vk-invite-role" value={role} onChange={e => setRole(e.target.value as 'participant' | 'employer')} className="input-field mt-1">
            <option value="participant">Munkakereső</option>
            <option value="employer">Munkáltató</option>
          </select>
        </div>
        <div>
          <label htmlFor="vk-invite-ttl" className="block text-sm font-semibold text-gray-800">Lejárat (nap)</label>
          <input id="vk-invite-ttl" type="number" min={PILOT_BOUNDS.invitationTtlDays.min} max={PILOT_BOUNDS.invitationTtlDays.max} value={ttl}
            onChange={e => setTtl(Number(e.target.value))} className="input-field mt-1" required />
        </div>
      </div>
      <button type="submit" disabled={pending} className="rounded-full bg-sni-brand-teal px-4 py-2 text-sm font-semibold text-gray-900">{pending ? 'Folyamatban…' : 'Meghívó létrehozása'}</button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {token && (
        <div role="status" className="rounded-xl border border-green-300 bg-green-50 p-3 space-y-1 text-sm text-green-900">
          <p className="font-semibold">A meghívó létrejött. A kódot csak most látod – másold ki és juttasd el biztonságosan.</p>
          <p>Meghívókód: <code className="break-all" data-testid="vk-invite-token">{token}</code></p>
          <p>Hivatkozás: <code className="break-all">{`${siteUrl}/vedett-karrier/pilot?meghivo=${token}`}</code></p>
        </div>
      )}
    </form>
  )
}
