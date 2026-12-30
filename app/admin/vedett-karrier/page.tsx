/**
 * Admin – Védett Karrier egységes kezdőlap (F20).
 * Csak összesített darabszámok (vk_admin_karrier_overview): személyes profil, munkaprofil, kompatibilitás,
 * preferencialap NEM jelenik meg. A meglévő adminfunkciók (munkáltató-jóváhagyás) ide integrálva, nem duplikálva.
 */
import Link from 'next/link'
import { requireVkAdmin } from '../../../lib/vedett-karrier/admin/guard'
import { getKarrierOverview } from '../../../lib/vedett-karrier/admin/data'
import { ANOMALY_HU, SETTING_HU } from '../../../lib/vedett-karrier/admin/model'
import { employerStatusLabelHu } from '../../../lib/vedett-karrier/employer/status'
import { PILOT_STATUS_HU, isPilotStatus } from '../../../lib/vedett-karrier/pilot/model'
import { isKarrierPersonalOpen } from '../../../lib/vedett-karrier/legal/gate'
import VkAdminShell, { Stat, formatDateHu } from '../../../components/vedett-karrier/admin/VkAdminShell'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Védett Karrier – Admin' }

const sum = (o: Record<string, number> | undefined) => Object.values(o ?? {}).reduce((a, b) => a + Number(b), 0)
const JOB_HU: Record<string, string> = { draft: 'piszkozat', active: 'aktív', archived: 'archivált', closed: 'lezárt' }

export default async function AdminVkHomePage() {
  await requireVkAdmin()
  const o = await getKarrierOverview()
  const anomalies = Object.entries(o.anomalies ?? {}).filter(([, n]) => Number(n) > 0)
  const envGates = [
    { label: 'Személyes funkciók (alkalmazásszintű kapu)', on: isKarrierPersonalOpen() },
    { label: 'Munkáltatói regisztráció (alkalmazásszintű kapu)', on: process.env.VERCEL_ENV !== 'production' && process.env.VK_EMPLOYER_REGISTRATION_OPEN === 'true' },
  ]

  return (
    <VkAdminShell current="/admin/vedett-karrier" title="Védett Karrier – adminisztráció"
      intro="Összesített áttekintés. Személyes profiladat itt nem jelenik meg; a részletek az egyes menüpontokban érhetők el.">
      <section aria-labelledby="h-attention" className="space-y-3">
        <h2 id="h-attention" className="text-lg font-bold text-gray-900">Teendők és hibák</h2>
        {anomalies.length === 0
          ? <p className="text-sm text-gray-700" data-testid="vk-admin-no-anomaly">Nincs észlelt technikai anomália.</p>
          : (
            <ul className="space-y-2" data-testid="vk-admin-anomalies">
              {anomalies.map(([k, n]) => (
                <li key={k} className={`rounded-xl border p-3 text-sm ${ANOMALY_HU[k]?.critical ? 'border-red-300 bg-red-50 text-red-900' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
                  <strong>{n}</strong> – {ANOMALY_HU[k]?.text ?? k}
                </li>
              ))}
            </ul>
          )}
      </section>

      <section aria-labelledby="h-emp" className="space-y-3">
        <h2 id="h-emp" className="text-lg font-bold text-gray-900">Munkáltatók, munkakörök, lehetőségek</h2>
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Stat label="Jóváhagyásra vár" value={o.employers?.pending ?? 0} tone={(o.employers?.pending ?? 0) > 0 ? 'warn' : 'neutral'} />
          {(['approved', 'suspended', 'rejected'] as const).map(s => <Stat key={s} label={employerStatusLabelHu(s)} value={o.employers?.[s] ?? 0} />)}
          {(['active', 'draft'] as const).map(s => <Stat key={`jr-${s}`} label={`Munkakör – ${JOB_HU[s]}`} value={o.job_roles?.[s] ?? 0} />)}
          {(['active', 'draft'] as const).map(s => <Stat key={`op-${s}`} label={`Lehetőség – ${JOB_HU[s]}`} value={o.opportunities?.[s] ?? 0} />)}
          <Stat label="Moderálási zárolás" value={sum(o.moderation_holds)} />
          <Stat label="Szakértő (aktív)" value={o.experts?.active ?? 0} />
          <Stat label="Pilot (összes)" value={sum(o.pilots)} />
          <Stat label="Adminesemény (24 óra)" value={o.audit_24h ?? 0} />
        </dl>
        <p className="flex flex-wrap gap-3 text-sm">
          <Link className="underline inline-flex min-h-[24px] items-center" href="/admin/vedett-karrier/munkaltatok">Munkáltatók kezelése</Link>
          <Link className="underline inline-flex min-h-[24px] items-center" href="/admin/vedett-karrier/munkakorok">Munkakörök minőségellenőrzése</Link>
          <Link className="underline inline-flex min-h-[24px] items-center" href="/admin/vedett-karrier/lehetosegek">Lehetőségek moderálása</Link>
          <Link className="underline inline-flex min-h-[24px] items-center" href="/vedett-karrier/szakertoi-validacio">Szakértői validáció (csak olvasás)</Link>
        </p>
      </section>

      <section aria-labelledby="h-val" className="space-y-3">
        <h2 id="h-val" className="text-lg font-bold text-gray-900">Referenciaadatok és szakértői validáció</h2>
        {o.validation_batches.length === 0
          ? <p className="text-sm text-gray-700">Nincs validációs csomag.</p>
          : (
            <ul className="space-y-2">
              {o.validation_batches.slice(0, 5).map(b => {
                const pct = b.items ? Math.round((b.items_decided / b.items) * 100) : 0
                return (
                  <li key={b.code} className="rounded-xl border border-gray-200 bg-white p-3 text-sm">
                    <p className="font-semibold text-gray-900 break-words">{b.title_hu} <span className="font-normal text-gray-700">({b.dataset_id} {b.dataset_version}, {b.status === 'open' ? 'nyitott' : 'lezárt'})</span></p>
                    <p className="text-gray-800">Eldöntött tétel: {b.items_decided} / {b.items} ({pct}%)</p>
                    <progress className="mt-1 h-2 w-full accent-sni-brand-teal" value={b.items_decided} max={b.items || 1} aria-label={`${b.title_hu}: validációs előrehaladás`} />
                  </li>
                )
              })}
            </ul>
          )}
        <p className="text-sm"><Link className="underline inline-flex min-h-[24px] items-center" href="/admin/vedett-karrier/referenciaadatok">Részletek és verziók</Link> · <Link className="underline inline-flex min-h-[24px] items-center" href="/admin/vedett-karrier/szakertok">Szakértői szerepkörök</Link></p>
      </section>

      <section aria-labelledby="h-pilot" className="space-y-3">
        <h2 id="h-pilot" className="text-lg font-bold text-gray-900">Pilotok</h2>
        <p className="text-sm text-gray-800">
          {Object.entries(o.pilots ?? {}).length === 0 ? 'Nincs pilot.' : Object.entries(o.pilots).map(([s, n]) => `${isPilotStatus(s) ? PILOT_STATUS_HU[s] : s}: ${n}`).join(' · ')}
        </p>
        <p className="text-sm"><Link className="underline inline-flex min-h-[24px] items-center" href="/admin/vedett-karrier/pilotok">Pilotok kezelése</Link></p>
      </section>

      <section aria-labelledby="h-tech" className="space-y-3">
        <h2 id="h-tech" className="text-lg font-bold text-gray-900">Technikai állapot</h2>
        <table className="w-full text-sm">
          <caption className="sr-only">Funkciókapuk állapota</caption>
          <thead><tr className="text-left text-xs text-gray-700"><th scope="col" className="py-1 pr-3">Kapu</th><th scope="col" className="py-1">Állapot</th></tr></thead>
          <tbody>
            {Object.entries(o.settings ?? {}).map(([k, v]) => (
              <tr key={k} className="border-t border-gray-100"><td className="py-1 pr-3">{SETTING_HU[k] ?? k} (adatbázis)</td><td className="py-1" data-testid={`vk-setting-${k}`}>{v ? 'nyitva' : 'zárva'}</td></tr>
            ))}
            {envGates.map(g => (
              <tr key={g.label} className="border-t border-gray-100"><td className="py-1 pr-3">{g.label}</td><td className="py-1">{g.on ? 'nyitva' : 'zárva'}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-gray-700">A kapuk itt csak megtekinthetők; nyitásuk telepítési / tulajdonosi döntés (productionben zártak). Frissítve: {formatDateHu(o.generated_at)}</p>
      </section>
    </VkAdminShell>
  )
}
