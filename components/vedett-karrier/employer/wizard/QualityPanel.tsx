/**
 * F12 – munkáltatói adatminőségi visszajelzés az ellenőrző lépésben.
 * Nem pontszám és nem minősítés: a leírás teljességét és a pótolható részeket mutatja. Az aktiválási kaput nem érinti.
 */
import { CheckCircle2, Info, type LucideIcon } from 'lucide-react'
import VkmmIcon from '../../VkmmIcon'
import { assessQuality, QUALITY_LEVEL_HU } from '../../../../lib/vedett-karrier/employer/quality'
import type { JobRoleEnvValueRow } from '../../../../lib/vedett-karrier/types/employer'
import type { VkmmSubDimension, VkmmDimension } from '../../../../lib/vedett-karrier/types/index'

export default function QualityPanel({ envValues, subs, dimensions, unknownCodes = [] }: { envValues: JobRoleEnvValueRow[]; subs: VkmmSubDimension[]; dimensions: VkmmDimension[]; unknownCodes?: readonly string[] }) {
  const q = assessQuality(envValues, subs, unknownCodes)
  const subName = new Map(subs.map(s => [s.code, s.name_employer_hu]))
  const dimName = new Map(dimensions.map(d => [d.code, d.name_hu]))
  const LevelIcon: LucideIcon = q.level === 'detailed' ? CheckCircle2 : Info
  return (
    <section aria-labelledby="vk-quality" className="rounded-xl border border-gray-200 bg-white p-5 space-y-3">
      <h2 id="vk-quality" className="text-sm font-bold text-gray-800">A leírás teljessége</h2>
      <p className="flex items-center gap-2 text-sm font-medium text-gray-900">
        <LevelIcon size={18} aria-hidden="true" focusable="false" />{QUALITY_LEVEL_HU[q.level].title}
      </p>
      <p className="text-sm text-gray-700">{QUALITY_LEVEL_HU[q.level].text}</p>
      <p className="text-xs text-gray-600">{q.filled} / {q.total} körülmény megadva · ellenőrzött: {q.confirmed} · becsült: {q.selfReported}</p>
      <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2" aria-label="Területenként">
        {q.byDimension.map(d => (
          <li key={d.dimensionCode} className="flex items-center gap-2 text-xs text-gray-700">
            <VkmmIcon code={d.dimensionCode} size={14} />
            <span>{dimName.get(d.dimensionCode) ?? d.dimensionCode}: {d.filled} / {d.total}</span>
          </li>
        ))}
      </ul>
      {q.hints.length > 0 && (
        <div className="rounded-lg border border-blue-100 bg-blue-50 p-3">
          <h3 className="text-xs font-semibold text-gray-900">Javaslatok</h3>
          <ul className="mt-1 space-y-2 text-xs text-gray-800">
            {q.hints.map((h, i) => (
              <li key={i}>
                <p>{h.dimensionCode ? `${dimName.get(h.dimensionCode) ?? h.dimensionCode}: ` : ''}{h.text_hu}</p>
                {h.kind !== 'missing_dimension' && h.subDimensionCodes.length > 0 && (
                  <p className="mt-0.5 text-gray-600">{h.subDimensionCodes.slice(0, 8).map(c => subName.get(c) ?? c).join(' · ')}{h.subDimensionCodes.length > 8 ? ` és még ${h.subDimensionCodes.length - 8}` : ''}</p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
