/**
 * Admin – Védett Karrier egységes auditnapló (F20): adminesemények (pilot, meghívó, résztvevő, szakértő, moderálás,
 * export) + munkáltatói státuszdöntések. Append-only táblákból, csak adminnak (RLS). Azonosítók rövidítve.
 */
import { requireVkAdmin } from '../../../../lib/vedett-karrier/admin/guard'
import { listAdminAudit } from '../../../../lib/vedett-karrier/admin/data'
import { listVkEmployerStatusEvents } from '../../../../lib/vedett-karrier/admin/employers'
import { auditActionHu, shortId } from '../../../../lib/vedett-karrier/admin/model'
import { employerStatusLabelHu } from '../../../../lib/vedett-karrier/employer/status'
import VkAdminShell, { formatDateHu } from '../../../../components/vedett-karrier/admin/VkAdminShell'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Auditnapló – Védett Karrier admin' }

const KIND_HU: Record<string, string> = { pilot: 'pilot', pilot_invitation: 'meghívó', pilot_participant: 'résztvevő', expert: 'szakértő', job_role: 'munkakör', opportunity: 'lehetőség', employer: 'munkáltató' }

function detailText(d: Record<string, unknown>): string {
  const parts: string[] = []
  for (const k of ['code', 'role', 'from', 'to', 'pseudonym', 'reason', 'note', 'fields', 'unpublished', 'competences']) {
    const v = d[k]
    if (v === undefined || v === null || v === '') continue
    parts.push(`${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
  }
  return parts.join(' · ') || '–'
}

export default async function AdminVkAuditPage() {
  await requireVkAdmin()
  const [admin, employer] = await Promise.all([listAdminAudit({ limit: 300 }), listVkEmployerStatusEvents(300)])
  const rows = [
    ...admin.map(a => ({ key: `a${a.id}`, at: a.created_at, what: auditActionHu(a.action), kind: KIND_HU[a.target_kind] ?? a.target_kind, target: shortId(a.target_id), actor: shortId(a.actor), detail: detailText(a.detail ?? {}) })),
    ...employer.map(e => ({ key: `e${e.id}`, at: e.created_at, what: 'Munkáltatói státusz', kind: 'munkáltató', target: shortId(e.employer_id), actor: `${e.actor_kind === 'admin' ? 'admin' : 'tulajdonos'} ${shortId(e.actor_user_id)}`,
      detail: `${employerStatusLabelHu(e.from_status)} → ${employerStatusLabelHu(e.to_status)}${e.reason ? ` · ${e.reason}` : ''}` })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 400)

  return (
    <VkAdminShell current="/admin/vedett-karrier/naplo" title="Auditnapló" intro="A legutóbbi 400 adminisztratív esemény. A napló nem módosítható és nem törölhető.">
      {rows.length === 0 ? <p className="text-sm text-gray-700">Még nincs naplózott esemény.</p> : (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Görgethető táblázat">
          <table className="w-full text-sm" data-testid="vk-admin-audit">
            <caption className="sr-only">Adminisztratív események időrendben</caption>
            <thead>
              <tr className="text-left text-xs text-gray-700">
                <th scope="col" className="py-2 pr-3">Időpont</th><th scope="col" className="py-2 pr-3">Esemény</th><th scope="col" className="py-2 pr-3">Elem</th>
                <th scope="col" className="py-2 pr-3">Végrehajtó</th><th scope="col" className="py-2">Részletek</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.key} className="border-t border-gray-100 align-top">
                  <td className="py-2 pr-3 whitespace-nowrap">{formatDateHu(r.at)}</td>
                  <td className="py-2 pr-3">{r.what}</td>
                  <td className="py-2 pr-3">{r.kind} {r.target}</td>
                  <td className="py-2 pr-3">{r.actor}</td>
                  <td className="py-2 break-words">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </VkAdminShell>
  )
}
