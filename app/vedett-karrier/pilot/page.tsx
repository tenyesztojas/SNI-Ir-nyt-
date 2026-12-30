/**
 * Védett Karrier – pilot résztvevői oldal (F13): meghívó beváltása, saját pilotok, visszajelzés, hibajelzés, kilépés.
 * Kapu: bejelentkezés + a személyes funkciók zárt kapuja (productionben mindig zárt). A pilot-tagság semmilyen
 * más jogot nem ad: a személyre szabott funkciókhoz továbbra is hozzájárulás kell, a munkáltatóknak jóváhagyás.
 */
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { isKarrierPersonalOpen, isKarrierPilotOpen, KARRIER_PERSONAL_CLOSED_MESSAGE } from '@/lib/vedett-karrier/legal/gate'
import { PILOT_ROLE_HU, PILOT_STATUS_HU, type PilotRole, type PilotStatus } from '@/lib/vedett-karrier/pilot/model'
import { VkPilotFeedbackForm, VkPilotLeaveButton, VkPilotRedeemForm } from '@/components/vedett-karrier/pilot/VkPilotParticipant'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Pilot' }

interface MyPilot { program_id: string; title_hu: string; status: PilotStatus; starts_at: string; ends_at: string; role: PilotRole; joined_at: string; left_at: string | null; is_active: boolean }
const day = (s: string) => new Date(s).toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest' })

export default async function VkPilotPage({ searchParams }: { searchParams: Promise<{ meghivo?: string }> }) {
  const { meghivo } = await searchParams
  const token = typeof meghivo === 'string' && /^[0-9a-f]{64}$/i.test(meghivo) ? meghivo : ''
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/belepes?next=${encodeURIComponent('/vedett-karrier/pilot' + (token ? `?meghivo=${token}` : ''))}`)

  if (!isKarrierPersonalOpen() || !isKarrierPilotOpen()) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-8 space-y-4">
        <h1 className="text-2xl font-bold text-gray-900">Védett Karrier pilot</h1>
        <p className="text-gray-800" data-testid="vk-pilot-closed">{KARRIER_PERSONAL_CLOSED_MESSAGE}</p>
        <Link href="/vedett-karrier" className="underline">Vissza a Védett Karrierhez</Link>
      </div>
    )
  }
  const { data } = await supabase.rpc('vk_pilot_my_programs')
  const mine = (data ?? []) as MyPilot[]
  const current = mine.filter(p => !p.left_at)

  return (
    <div className="max-w-2xl mx-auto px-4 py-8 space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-bold text-gray-900">Védett Karrier pilot</h1>
        <p className="text-gray-800">A pilot a Védett Karrier kipróbálása meghívott résztvevőkkel. A részvétel önkéntes, bármikor kiléphetsz.
          A visszajelzéseidet csak összesítve látják a szervezők, és a pilot vége után a megőrzési idő leteltével töröljük.</p>
      </div>
      {current.length === 0 && <VkPilotRedeemForm initialToken={token} />}
      {current.map(p => (
        <section key={p.program_id} className="card space-y-4" aria-labelledby={`h-${p.program_id}`}>
          <div>
            <h2 id={`h-${p.program_id}`} className="text-lg font-bold text-gray-900 break-words">{p.title_hu}</h2>
            <p className="text-sm text-gray-800">{PILOT_ROLE_HU[p.role]} · {day(p.starts_at)} – {day(p.ends_at)} · {p.is_active ? 'Aktív' : PILOT_STATUS_HU[p.status] + (p.status === 'active' ? ' (jelenleg nem elérhető)' : '')}</p>
          </div>
          {p.is_active ? <VkPilotFeedbackForm programId={p.program_id} /> : <p className="text-sm text-gray-700">A pilot most nem fogad visszajelzést.</p>}
          <VkPilotLeaveButton programId={p.program_id} />
        </section>
      ))}
      {current.length > 0 && <details className="text-sm"><summary className="cursor-pointer">Másik meghívóm van</summary><div className="mt-2"><VkPilotRedeemForm initialToken={token} /></div></details>}
      {mine.some(p => p.left_at) && <p className="text-sm text-gray-700">Korábbi, már elhagyott pilot: {mine.filter(p => p.left_at).map(p => p.title_hu).join(', ')}</p>}
      <p className="text-sm"><Link href="/vedett-karrier" className="underline">Vissza a Védett Karrierhez</Link></p>
    </div>
  )
}
