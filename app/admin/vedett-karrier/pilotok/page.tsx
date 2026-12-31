/**
 * Admin – Védett Karrier pilotok (F13): lista + új pilot (piszkozat). Az alapértékek konfigurálhatók
 * (pilotDefaults, környezeti változóval), az üzleti logika a pilot saját, mentett korlátait használja.
 * A pilot productionben inaktív: indítás csak nyitott pilot_enabled + jogi kapuval lehetséges (DB-szabály).
 */
import Link from 'next/link'
import { requireVkAdmin } from '../../../../lib/vedett-karrier/admin/guard'
import { listPilots } from '../../../../lib/vedett-karrier/admin/data'
import { pilotDefaults } from '../../../../lib/vedett-karrier/pilot/config'
import { PILOT_STATUS_HU, addDaysIso, budapestToday } from '../../../../lib/vedett-karrier/pilot/model'
import VkAdminShell, { formatDateHu } from '../../../../components/vedett-karrier/admin/VkAdminShell'
import VkPilotForm from '../../../../components/vedett-karrier/admin/VkPilotForm'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Pilotok – Védett Karrier admin' }

export default async function AdminVkPilotsPage() {
  await requireVkAdmin()
  const pilots = await listPilots()
  const d = pilotDefaults()
  const start = addDaysIso(budapestToday(), 1)
  return (
    <VkAdminShell current="/admin/vedett-karrier/pilotok" title="Pilotok"
      intro="Meghívásos pilotok kezelése szintetikus vagy jóváhagyott résztvevőkkel. A pilot-tagság semmilyen jogi vagy technikai kaput nem kerül meg.">
      <section aria-labelledby="h-pilots" className="space-y-3">
        <h2 id="h-pilots" className="text-lg font-bold text-gray-900">Pilotok ({pilots.length})</h2>
        {pilots.length === 0 ? <p className="text-sm text-gray-700">Még nincs pilot.</p> : (
          <ul className="space-y-2" data-testid="vk-admin-pilots">
            {pilots.map(p => (
              <li key={p.id} className="rounded-xl border border-gray-200 bg-white p-3 text-sm">
                <Link prefetch={false} href={`/admin/vedett-karrier/pilotok/${p.id}`} className="font-semibold underline break-words">{p.title_hu}</Link>
                <span className="text-gray-800"> ({p.code}) · {PILOT_STATUS_HU[p.status]} · {formatDateHu(p.starts_at, false)} – {formatDateHu(p.ends_at, false)} · limit: {p.max_participants} munkakereső / {p.max_employers} munkáltató</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <VkPilotForm mode="create" initial={{ code: '', title: '', startsOn: start, endsOn: addDaysIso(start, d.durationDays - 1),
        maxParticipants: d.maxParticipants, maxEmployers: d.maxEmployers, retentionDays: d.retentionDays }} />
    </VkAdminShell>
  )
}
