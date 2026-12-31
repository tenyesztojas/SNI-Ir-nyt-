/**
 * Admin – egy pilot kezelése (F13): állapot (indítás, szüneteltetés, lezárás – idempotens, verzióellenőrzött),
 * adatok és limitek módosítása, meghívók (létrehozás, visszavonás, lejárat), résztvevők álnéven (eltávolítás),
 * adatminimalizált összesítés (kis elemszámú csoport rejtve, szabad szöveg soha), export, a pilot auditnaplója.
 */
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireVkAdmin } from '../../../../../lib/vedett-karrier/admin/guard'
import { getPilot, getPilotSummary, listAdminAudit, listPilotInvitations, listPilotParticipants } from '../../../../../lib/vedett-karrier/admin/data'
import { pilotDefaults } from '../../../../../lib/vedett-karrier/pilot/config'
import {
  BUG_CATEGORY_HU, INVITATION_STATE_HU, PILOT_ACTION_HU, PILOT_PAGE_HU, PILOT_ROLE_HU, PILOT_STATUS_HU, SEVERITY_HU,
  allowedPilotTransitions, invitationState, isSuppressed, remainingSeats, type PilotPageKey,
} from '../../../../../lib/vedett-karrier/pilot/model'
import { auditActionHu, shortId } from '../../../../../lib/vedett-karrier/admin/model'
import VkAdminShell, { Stat, formatDateHu } from '../../../../../components/vedett-karrier/admin/VkAdminShell'
import VkAdminActionButton from '../../../../../components/vedett-karrier/admin/VkAdminActionButton'
import VkPilotForm from '../../../../../components/vedett-karrier/admin/VkPilotForm'
import VkPilotInvite from '../../../../../components/vedett-karrier/admin/VkPilotInvite'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Pilot – Védett Karrier admin' }

const dayHu = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' })
const pageHu = (k: string) => PILOT_PAGE_HU[k as PilotPageKey] ?? k

export default async function AdminVkPilotPage({ params }: { params: Promise<{ id: string }> }) {
  await requireVkAdmin()
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const pilot = await getPilot(id)
  if (!pilot) notFound()
  const d = pilotDefaults()
  const [inv, parts, sum, audit] = await Promise.all([
    listPilotInvitations(id), listPilotParticipants(id), getPilotSummary(id, d.minCell),
    Promise.all([listAdminAudit({ targetKind: 'pilot', targetId: id, limit: 100 }), listAdminAudit({ targetKind: 'pilot_participant', targetId: id, limit: 100 })]),
  ])
  const events = [...audit[0], ...audit[1]].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const stopped = pilot.status === 'stopped'
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/$/, '')

  return (
    <VkAdminShell current="/admin/vedett-karrier/pilotok" title={`Pilot: ${pilot.title_hu}`}
      intro={`${pilot.code} · ${PILOT_STATUS_HU[pilot.status]} · ${formatDateHu(pilot.starts_at, false)} – ${formatDateHu(pilot.ends_at, false)}`}>
      <p className="text-sm"><Link prefetch={false} href="/admin/vedett-karrier/pilotok" className="underline">← Összes pilot</Link></p>

      <section aria-labelledby="h-state" className="space-y-3">
        <h2 id="h-state" className="text-lg font-bold text-gray-900">Állapot</h2>
        <p className="text-sm text-gray-800" data-testid="vk-pilot-status">Jelenlegi állapot: <strong>{PILOT_STATUS_HU[pilot.status]}</strong>
          {pilot.status_note ? ` – ${pilot.status_note}` : ''} (változott: {formatDateHu(pilot.status_changed_at)})</p>
        {pilot.status === 'active' && Date.parse(pilot.starts_at) > Date.now() && (
          <p className="text-sm text-amber-900" data-testid="vk-pilot-not-started">Az időszak még nem kezdődött: a résztvevők {formatDateHu(pilot.starts_at)} után csatlakozhatnak.</p>
        )}
        {pilot.status === 'active' && Date.parse(pilot.ends_at) < Date.now() && (
          <p className="text-sm text-amber-900">Az időszak véget ért – a pilot nem használható; zárd le.</p>
        )}
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Stat label="Aktív munkakereső" value={`${sum.participants_active} / ${pilot.max_participants}`} />
          <Stat label="Aktív munkáltató" value={`${sum.employers_active} / ${pilot.max_employers}`} />
          <Stat label="Kilépett / eltávolított" value={sum.left} />
          <Stat label="Szabad hely (munkakereső)" value={remainingSeats(pilot.max_participants, sum.participants_active)} />
        </dl>
        <div className="flex flex-wrap gap-4">
          {allowedPilotTransitions(pilot.status).map(t => (
            <VkAdminActionButton key={t} testId={`vk-pilot-to-${t}`} variant={t === 'stopped' ? 'danger' : t === 'active' ? 'primary' : 'neutral'}
              request={{ kind: 'pilot_status', programId: pilot.id, status: t, expectedVersion: pilot.row_version }}
              label={PILOT_ACTION_HU[t].label} confirmText={PILOT_ACTION_HU[t].confirm}
              reason={t === 'active' ? undefined : { field: 'note', label: 'Megjegyzés (nem kötelező)', min: 0, max: 500 }} />
          ))}
          {stopped && <p className="text-sm text-gray-700">A lezárt pilot nem indítható újra.</p>}
        </div>
      </section>

      {!stopped && (
        <VkPilotForm mode="update" programId={pilot.id} expectedVersion={pilot.row_version}
          initial={{ code: pilot.code, title: pilot.title_hu, startsOn: dayHu(pilot.starts_at), endsOn: dayHu(pilot.ends_at),
            maxParticipants: pilot.max_participants, maxEmployers: pilot.max_employers, retentionDays: pilot.retention_days }} />
      )}

      <section aria-labelledby="h-inv" className="space-y-3">
        <h2 id="h-inv" className="text-lg font-bold text-gray-900">Meghívók</h2>
        <p className="text-sm text-gray-800">Összesen {sum.invitations.total} · felhasználható {sum.invitations.open} · beváltva {sum.invitations.used} · visszavonva {sum.invitations.revoked} · lejárt {sum.invitations.expired_unused}</p>
        {!stopped && <VkPilotInvite programId={pilot.id} defaultTtl={d.invitationTtlDays} siteUrl={site} />}
        {inv.length > 0 && (
          <ul className="space-y-2" data-testid="vk-pilot-invitations">
            {inv.map(i => {
              const st = invitationState(i)
              return (
                <li key={i.id} className="rounded-xl border border-gray-200 bg-white p-3 text-sm space-y-1" data-testid={`vk-inv-${st}`}>
                  <p className="text-gray-800">{PILOT_ROLE_HU[i.role]} · <strong>{INVITATION_STATE_HU[st]}</strong> · létrehozva {formatDateHu(i.created_at)} · lejár {formatDateHu(i.expires_at)} · azonosító {shortId(i.id)}</p>
                  {st === 'open' && (
                    <VkAdminActionButton request={{ kind: 'pilot_revoke', programId: pilot.id, invitationId: i.id }} label="Visszavonás" variant="danger"
                      confirmText="A meghívó azonnal érvénytelenné válik, és nem állítható vissza." />
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="h-part" className="space-y-3">
        <h2 id="h-part" className="text-lg font-bold text-gray-900">Résztvevők (álnéven)</h2>
        <p className="text-sm text-gray-700">Az álnév pilotonként eltérő; a résztvevő személyes profilja itt nem érhető el.</p>
        {parts.length === 0 ? <p className="text-sm text-gray-700">Még nincs résztvevő.</p> : (
          <ul className="space-y-2" data-testid="vk-pilot-participants">
            {parts.map(p => (
              <li key={p.pseudonym} className="rounded-xl border border-gray-200 bg-white p-3 text-sm space-y-1">
                <p className="text-gray-800"><code>{p.pseudonym}</code> · {PILOT_ROLE_HU[p.role]} · csatlakozott {formatDateHu(p.joined_at)} · {p.left_at ? `kilépett ${formatDateHu(p.left_at)}` : 'aktív'}</p>
                {!p.left_at && (
                  <VkAdminActionButton request={{ kind: 'pilot_remove', programId: pilot.id, pseudonym: p.pseudonym }} label="Eltávolítás" variant="danger"
                    confirmText="A résztvevő kikerül a pilotból (a helye felszabadul). Az összesített visszajelzései a megőrzési időig maradnak." />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="h-fb" className="space-y-3">
        <h2 id="h-fb" className="text-lg font-bold text-gray-900">Visszajelzések és hibajelzések (összesítve)</h2>
        <p className="text-sm text-gray-700">{sum.min_cell} alatti elemszámú csoport rejtve; szöveges megjegyzés csak darabszámként látszik.</p>
        <p className="text-sm text-gray-800" data-testid="vk-pilot-fb-totals">Visszajelzés: {String(sum.feedback_total)} · hibajelzés: {String(sum.bug_total)}</p>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Görgethető táblázat">
          <table className="w-full text-sm" data-testid="vk-pilot-feedback">
            <caption className="sr-only">Visszajelzések oldalanként</caption>
            <thead><tr className="text-left text-xs text-gray-700"><th scope="col" className="py-1 pr-3">Oldal</th><th scope="col" className="py-1 pr-3">Visszajelzés</th><th scope="col" className="py-1">Hibajelzés</th></tr></thead>
            <tbody>
              {[...new Set([...Object.keys(sum.feedback_by_page ?? {}), ...Object.keys(sum.bugs_by_page ?? {})])].map(k => {
                const f = sum.feedback_by_page?.[k], b = sum.bugs_by_page?.[k]
                return (
                  <tr key={k} className="border-t border-gray-100 align-top">
                    <th scope="row" className="py-1 pr-3 text-left font-normal">{pageHu(k)}</th>
                    <td className="py-1 pr-3">{!f ? '–' : isSuppressed(f) ? 'kevés adat (rejtve)' :
                      `${f.n} db${f.rating_avg != null ? ` · átlag ${f.rating_avg}/5` : ''} · nehézség: nem ${f.difficulty.none}, kicsit ${f.difficulty.some}, nagyon ${f.difficulty.major} · megjegyzés ${f.comments_n}`}</td>
                    <td className="py-1">{!b ? '–' : isSuppressed(b) ? 'kevés adat (rejtve)' :
                      `${b.n} db · ${Object.entries(b.severity).map(([s, n]) => `${SEVERITY_HU[s as keyof typeof SEVERITY_HU]} ${n}`).join(', ')} · ${Object.entries(b.category ?? {}).map(([c, n]) => `${BUG_CATEGORY_HU[c as keyof typeof BUG_CATEGORY_HU] ?? c} ${n}`).join(', ')}`}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="text-sm"><a className="underline" href={`/admin/vedett-karrier/pilotok/${pilot.id}/export`} download>Összesítés exportálása (JSON)</a> – az export naplózásra kerül.</p>
      </section>

      <section aria-labelledby="h-audit" className="space-y-3">
        <h2 id="h-audit" className="text-lg font-bold text-gray-900">A pilot auditnaplója</h2>
        {events.length === 0 ? <p className="text-sm text-gray-700">Nincs esemény.</p> : (
          <ol className="space-y-1 text-sm text-gray-800" data-testid="vk-pilot-audit">
            {events.map(e => (
              <li key={e.id}>{formatDateHu(e.created_at)} – {auditActionHu(e.action)}
                {e.detail?.from ? ` (${String(e.detail.from)} → ${String(e.detail.to)})` : ''}{e.detail?.pseudonym ? ` ${String(e.detail.pseudonym)}` : ''} · {shortId(e.actor)}</li>
            ))}
          </ol>
        )}
      </section>
    </VkAdminShell>
  )
}
