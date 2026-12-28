/**
 * Admin – szakértői szerepkörök kezelése (F20; vk_validation_experts). Szerepkör csak admin döntéssel jön létre,
 * automatikusan senki nem kapja meg; visszavonás / újraaktiválás megerősítéssel, naplózva. Csak a szerepkörhöz
 * szükséges adat (e-mail, kompetencia, döntésszám) látszik – a szakértő személyes profilja nem.
 */
import { requireVkAdmin } from '../../../../lib/vedett-karrier/admin/guard'
import { listExperts } from '../../../../lib/vedett-karrier/admin/data'
import { EXPERT_COMPETENCE_HU } from '../../../../lib/vedett-karrier/admin/model'
import VkAdminShell, { formatDateHu } from '../../../../components/vedett-karrier/admin/VkAdminShell'
import VkAdminActionButton from '../../../../components/vedett-karrier/admin/VkAdminActionButton'
import VkExpertGrantForm from '../../../../components/vedett-karrier/admin/VkExpertGrantForm'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Szakértők – Védett Karrier admin' }

export default async function AdminVkExpertsPage() {
  const me = await requireVkAdmin()
  const experts = await listExperts()
  return (
    <VkAdminShell current="/admin/vedett-karrier/szakertok" title="Szakértői szerepkörök"
      intro="A szakértői validációhoz való hozzáférés. Valódi szakértők kijelölése külön tulajdonosi döntés.">
      <VkExpertGrantForm />
      <section aria-labelledby="h-experts" className="space-y-3">
        <h2 id="h-experts" className="text-lg font-bold text-gray-900">Szakértők ({experts.length})</h2>
        {experts.length === 0 ? <p className="text-sm text-gray-700">Még nincs szakértő.</p> : (
          <ul className="space-y-3" data-testid="vk-admin-experts">
            {experts.map(x => (
              <li key={x.user_id} className="rounded-xl border border-gray-200 bg-white p-4 space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-semibold text-gray-900 break-all">{x.email}</p>
                  <span className={`text-sm ${x.is_active ? 'text-green-800' : 'text-gray-700'}`}>{x.is_active ? 'Aktív' : 'Visszavonva'}</span>
                </div>
                <p className="text-sm text-gray-800">
                  {x.competences.map(c => EXPERT_COMPETENCE_HU[c as keyof typeof EXPERT_COMPETENCE_HU] ?? c).join(', ') || '–'} · döntések: {x.decisions_n}
                  {' '}· utolsó döntés: {formatDateHu(x.last_decision_at)} · megadva: {formatDateHu(x.granted_at)}
                </p>
                {x.note && <p className="text-sm text-gray-700 break-words">Megjegyzés: {x.note}</p>}
                {x.user_id !== me && (x.is_active
                  ? <VkAdminActionButton request={{ kind: 'expert_active', userId: x.user_id, active: false }} label="Szerepkör visszavonása" variant="danger"
                      confirmText="A szakértő azonnal elveszti a hozzáférést a validációhoz. Korábbi döntései megmaradnak (append-only)." />
                  : <VkAdminActionButton request={{ kind: 'expert_active', userId: x.user_id, active: true }} label="Újraaktiválás"
                      confirmText="A szakértő újra hozzáfér a validációhoz." />)}
              </li>
            ))}
          </ul>
        )}
      </section>
    </VkAdminShell>
  )
}
