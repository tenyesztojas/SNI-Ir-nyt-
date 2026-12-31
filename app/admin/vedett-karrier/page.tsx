/**
 * Admin – Védett Karrier egységes kezdőlap (F20).
 * Csak összesített darabszámok (vk_admin_karrier_overview): személyes profil, munkaprofil, kompatibilitás,
 * preferencialap NEM jelenik meg. A meglévő adminfunkciók (munkáltató-jóváhagyás) ide integrálva, nem duplikálva.
 */
import Link from 'next/link'
import { requireVkAdmin } from '../../../lib/vedett-karrier/admin/guard'
import { getKarrierOverview, getLaunchModeStatus } from '../../../lib/vedett-karrier/admin/data'
import { ANOMALY_HU, SETTING_HU } from '../../../lib/vedett-karrier/admin/model'
import { employerStatusLabelHu } from '../../../lib/vedett-karrier/employer/status'
import { PILOT_STATUS_HU, isPilotStatus } from '../../../lib/vedett-karrier/pilot/model'
import { isKarrierPersonalOpen } from '../../../lib/vedett-karrier/legal/gate'
import { isEmployerRegistrationOpen } from '../../../lib/vedett-karrier/employer/registration-gate'
import { CAPABILITIES, CAPABILITY_HU, LAUNCH_MODES, LAUNCH_MODE_HU, LAUNCH_MODE_REASON_MIN, getServerLaunchState, isLaunchMode } from '../../../lib/vedett-karrier/gates/launch-gate'
import VkAdminActionButton from '../../../components/vedett-karrier/admin/VkAdminActionButton'
import VkAdminShell, { Stat, formatDateHu } from '../../../components/vedett-karrier/admin/VkAdminShell'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Védett Karrier – Admin' }

const sum = (o: Record<string, number> | undefined) => Object.values(o ?? {}).reduce((a, b) => a + Number(b), 0)
const JOB_HU: Record<string, string> = { draft: 'piszkozat', active: 'aktív', archived: 'archivált', closed: 'lezárt' }

export default async function AdminVkHomePage() {
  await requireVkAdmin()
  const [o, lm] = await Promise.all([getKarrierOverview(), getLaunchModeStatus()])
  const srv = getServerLaunchState()
  const modeHu = (m: string | null | undefined) => (m && isLaunchMode(m) ? LAUNCH_MODE_HU[m] : 'ismeretlen (zártnak számít)')
  const anomalies = Object.entries(o.anomalies ?? {}).filter(([, n]) => Number(n) > 0)
  const envGates = [
    { label: 'Személyes funkciók (alkalmazásszintű kapu)', on: isKarrierPersonalOpen() },
    { label: 'Munkáltatói regisztráció (alkalmazásszintű kapu)', on: isEmployerRegistrationOpen() },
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
          <Link prefetch={false} className="underline inline-flex min-h-[24px] items-center" href="/admin/vedett-karrier/munkaltatok">Munkáltatók kezelése</Link>
          <Link prefetch={false} className="underline inline-flex min-h-[24px] items-center" href="/admin/vedett-karrier/munkakorok">Munkakörök minőségellenőrzése</Link>
          <Link prefetch={false} className="underline inline-flex min-h-[24px] items-center" href="/admin/vedett-karrier/lehetosegek">Lehetőségek moderálása</Link>
          <Link prefetch={false} className="underline inline-flex min-h-[24px] items-center" href="/vedett-karrier/szakertoi-validacio">Szakértői validáció (csak olvasás)</Link>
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
        <p className="text-sm"><Link prefetch={false} className="underline inline-flex min-h-[24px] items-center" href="/admin/vedett-karrier/referenciaadatok">Részletek és verziók</Link> · <Link prefetch={false} className="underline inline-flex min-h-[24px] items-center" href="/admin/vedett-karrier/szakertok">Szakértői szerepkörök</Link></p>
      </section>

      <section aria-labelledby="h-pilot" className="space-y-3">
        <h2 id="h-pilot" className="text-lg font-bold text-gray-900">Pilotok</h2>
        <p className="text-sm text-gray-800">
          {Object.entries(o.pilots ?? {}).length === 0 ? 'Nincs pilot.' : Object.entries(o.pilots).map(([s, n]) => `${isPilotStatus(s) ? PILOT_STATUS_HU[s] : s}: ${n}`).join(' · ')}
        </p>
        <p className="text-sm"><Link prefetch={false} className="underline inline-flex min-h-[24px] items-center" href="/admin/vedett-karrier/pilotok">Pilotok kezelése</Link></p>
      </section>

      <section aria-labelledby="h-mode" className="space-y-3" data-testid="vk-admin-launch-mode">
        <h2 id="h-mode" className="text-lg font-bold text-gray-900">Üzemmód (központi funkciókapu)</h2>
        <p className="text-sm text-gray-800">
          Adatbázis-üzemmód: <strong data-testid="vk-launch-mode-db">{lm ? modeHu(lm.mode) : 'nem elérhető (zártnak számít)'}</strong>
          {' · '}Alkalmazás-üzemmód: <strong data-testid="vk-launch-mode-server">{modeHu(srv.configured)}</strong>
          {srv.production && <> (production: legfeljebb {modeHu(srv.ceiling)})</>}
        </p>
        <p className="text-xs text-gray-700">
          Az üzemmód csak szűkíthet: egy funkció akkor él, ha a régi kapcsoló, az alkalmazás-üzemmód ÉS az adatbázis-üzemmód is engedi.
          {lm?.updated_at && <> Utolsó módosítás: {formatDateHu(lm.updated_at)}{lm.updated_by_label ? ` (${lm.updated_by_label})` : ''}.</>}
        </p>
        <table className="w-full text-sm">
          <caption className="sr-only">Funkciók az üzemmód szerint</caption>
          <thead><tr className="text-left text-xs text-gray-700"><th scope="col" className="py-1 pr-3">Funkció</th><th scope="col" className="py-1 pr-3">Alkalmazás</th><th scope="col" className="py-1">Adatbázis-üzemmód</th></tr></thead>
          <tbody>
            {CAPABILITIES.map(c => (
              <tr key={c} className="border-t border-gray-100">
                <td className="py-1 pr-3">{CAPABILITY_HU[c]}</td>
                <td className="py-1 pr-3" data-testid={`vk-cap-server-${c}`}>{srv.capabilities[c] ? 'nyitva' : 'zárva'}</td>
                <td className="py-1" data-testid={`vk-cap-db-${c}`}>{lm ? (lm.capabilities?.[c] ? 'engedi' : 'zárva') : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {lm && (
          <details className="rounded-xl border border-gray-200 bg-white p-3">
            <summary className="min-h-6 cursor-pointer py-0.5 text-sm font-semibold text-gray-900">Adatbázis-üzemmód módosítása</summary>
            <p className="mt-2 text-xs text-gray-700">
              A váltás naplózódik. A szigorúbb üzemmód és a vészhelyzeti korlátozás azonnal szűkít; tágabb üzemmód önmagában semmit nem nyit meg,
              amíg a régi kapcsolók zártak (productionben zártak).
            </p>
            <ul className="mt-2 space-y-2">
              {LAUNCH_MODES.filter(m => m !== lm.mode).map(m => (
                <li key={m}>
                  <VkAdminActionButton
                    request={{ kind: 'launch_mode', mode: m, reason: '' }}
                    label={`Váltás: ${LAUNCH_MODE_HU[m]}`}
                    variant={m === 'EMERGENCY_RESTRICTED' ? 'danger' : 'neutral'}
                    confirmText={`Biztosan „${LAUNCH_MODE_HU[m]}” üzemmódra váltasz? A művelet naplózódik.`}
                    reason={{ field: 'reason', label: 'Indoklás (kötelező)', min: LAUNCH_MODE_REASON_MIN, max: 500 }}
                    testId={`vk-launch-mode-to-${m}`}
                  />
                </li>
              ))}
            </ul>
          </details>
        )}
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
