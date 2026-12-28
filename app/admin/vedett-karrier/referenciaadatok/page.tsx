/**
 * Admin – referenciaadat-verziók és szakértői validációs előrehaladás (F20), csak összesítve.
 * Forrás: vk_reference_import_log (importnapló), job_family_env_profile (használatban lévő készlet),
 * vk_validation_* (tételszám, eldöntött tétel, aktuális döntések megoszlása). Szakértőnkénti bontás nincs.
 */
import { requireVkAdmin } from '../../../../lib/vedett-karrier/admin/guard'
import { getKarrierOverview } from '../../../../lib/vedett-karrier/admin/data'
import VkAdminShell, { formatDateHu } from '../../../../components/vedett-karrier/admin/VkAdminShell'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Referenciaadatok – Védett Karrier admin' }

const DECISION_HU: Record<string, string> = {
  JOVAHAGY: 'Jóváhagyva', MODOSIT: 'Módosítva', ELUTASIT: 'Elutasítva', NEM_MEGHATAROZHATO: 'Nem meghatározható', TOVABBI_INFO: 'További információ kell', MAS_KOMPETENCIA: 'Más kompetencia',
}

export default async function AdminVkReferencePage() {
  await requireVkAdmin()
  const o = await getKarrierOverview()
  return (
    <VkAdminShell current="/admin/vedett-karrier/referenciaadatok" title="Referenciaadatok és validáció"
      intro="Verziók és összesített validációs előrehaladás. Az ismeretlen (érték nélküli) tétel nem jelent nehézséget, és nem hagyható jóvá automatikusan.">
      <section aria-labelledby="h-inuse" className="space-y-2">
        <h2 id="h-inuse" className="text-lg font-bold text-gray-900">Használatban lévő referenciakészlet</h2>
        {o.reference_in_use.length === 0 ? <p className="text-sm text-gray-700">Nincs betöltött munkakörcsalád-profil.</p> : (
          <ul className="text-sm text-gray-800 list-disc pl-5">
            {o.reference_in_use.map(r => <li key={`${r.dataset_id}-${r.dataset_version}`}>{r.dataset_id ?? 'ismeretlen készlet'} {r.dataset_version ?? ''}: {r.job_families} munkakörcsalád</li>)}
          </ul>
        )}
      </section>
      <section aria-labelledby="h-imports" className="space-y-2">
        <h2 id="h-imports" className="text-lg font-bold text-gray-900">Importnapló (utolsó 20)</h2>
        {o.reference_imports.length === 0 ? <p className="text-sm text-gray-700">Nincs naplózott import.</p> : (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Görgethető táblázat">
            <table className="w-full text-sm">
              <caption className="sr-only">Referenciaadat-importok</caption>
              <thead><tr className="text-left text-xs text-gray-700"><th scope="col" className="py-1 pr-3">Készlet</th><th scope="col" className="py-1 pr-3">Verzió</th><th scope="col" className="py-1 pr-3">Időpont</th><th scope="col" className="py-1">Darabszámok</th></tr></thead>
              <tbody>
                {o.reference_imports.map(r => (
                  <tr key={`${r.dataset_id}-${r.dataset_version}-${r.imported_at}`} className="border-t border-gray-100 align-top">
                    <td className="py-1 pr-3">{r.dataset_id}</td><td className="py-1 pr-3">{r.dataset_version}</td><td className="py-1 pr-3">{formatDateHu(r.imported_at)}</td>
                    <td className="py-1 break-words">{Object.entries(r.counts ?? {}).map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section aria-labelledby="h-batches" className="space-y-3">
        <h2 id="h-batches" className="text-lg font-bold text-gray-900">Validációs csomagok</h2>
        {o.validation_batches.length === 0 ? <p className="text-sm text-gray-700">Nincs validációs csomag.</p> : (
          <ul className="space-y-3" data-testid="vk-admin-batches">
            {o.validation_batches.map(b => (
              <li key={b.code} className="rounded-xl border border-gray-200 bg-white p-4 space-y-1 text-sm">
                <p className="font-semibold text-gray-900 break-words">{b.title_hu} <span className="font-normal">({b.code})</span></p>
                <p className="text-gray-800">{b.dataset_id} {b.dataset_version} · {b.status === 'open' ? 'nyitott' : 'lezárt'} · létrehozva: {formatDateHu(b.created_at)}</p>
                <p className="text-gray-800">Tételek: {b.items} (ebből ismeretlen értékű: {b.items_unknown}) · legalább egy döntéssel: {b.items_decided}</p>
                <progress className="h-2 w-full" value={b.items_decided} max={b.items || 1} aria-label={`${b.code}: eldöntött tételek aránya`} />
                <p className="text-gray-800">Aktuális döntések: {Object.entries(b.decisions ?? {}).map(([k, n]) => `${DECISION_HU[k] ?? k}: ${n}`).join(' · ') || 'még nincs'}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </VkAdminShell>
  )
}
