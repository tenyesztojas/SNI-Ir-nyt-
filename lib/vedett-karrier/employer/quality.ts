/**
 * Védett Karrier – F12 munkáltatói adatminőségi visszajelzés (tiszta logika, DB nélkül).
 * Nem minősíti a munkahelyet és nem rangsorol: csak azt mutatja, mennyire teljes és megalapozott a leírás,
 * és mit érdemes pótolni, hogy az álláskeresők pontosabb képet kapjanak. Az aktiválási kaput NEM lazítja
 * (az továbbra is a checkActivationGate dönt), és nem talál ki hiányzó értéket.
 */
import type { JobRoleEnvValueRow } from '../types/employer'
import type { VkmmSubDimension } from '../types/index'

export type QualityLevel = 'detailed' | 'usable' | 'thin'
export interface DimensionCoverage { dimensionCode: string; filled: number; total: number }
export interface QualityHint { kind: 'missing_dimension' | 'missing_key_condition' | 'confirm_values' | 'add_context' | 'marked_unknown'; subDimensionCodes: string[]; dimensionCode?: string; text_hu: string }
export interface QualityReport {
  filled: number
  total: number
  confirmed: number
  selfReported: number
  level: QualityLevel
  byDimension: DimensionCoverage[]
  missingKey: string[]
  /** a munkáltató tudatosan jelezte: nem tudja / helyzettől függ (nem számít kitöltöttnek, de nem is „elfelejtett”) */
  markedUnknown: string[]
  hints: QualityHint[]
}

export const QUALITY_LEVEL_HU: Record<QualityLevel, { title: string; text: string }> = {
  detailed: { title: 'Részletes leírás', text: 'Az álláskeresők jó képet kapnak a munka körülményeiről.' },
  usable: { title: 'Használható leírás', text: 'A fontos körülmények nagy része megvan. Néhány pótlással pontosabb lesz.' },
  thin: { title: 'Hiányos leírás', text: 'Sok körülményről nincs adat. Az álláskeresők ezeknél „nincs adat” jelzést látnak.' },
}

export const isFilled = (ev: Pick<JobRoleEnvValueRow, 'ordinal_value' | 'categorical_value' | 'boolean_value' | 'frequency_value'>) =>
  ev.ordinal_value !== null || ev.categorical_value !== null || ev.boolean_value !== null || ev.frequency_value !== null

/** „Kulcsfontosságú” körülmény: a seed szerint magas érzékenységű vagy alapból kiemelten fontos aldimenzió. */
export const isKeyCondition = (s: Pick<VkmmSubDimension, 'sensitive_risk' | 'default_importance'>) =>
  s.sensitive_risk === 'high' || s.default_importance === 'high' || s.default_importance === 'essential'

export function assessQuality(envValues: JobRoleEnvValueRow[], subs: VkmmSubDimension[], unknownCodes: readonly string[] = []): QualityReport {
  const active = subs.filter(s => s.is_active)
  const byCode = new Map<string, JobRoleEnvValueRow>()
  for (const ev of envValues) if (isFilled(ev) && active.some(s => s.code === ev.sub_dimension_code)) byCode.set(ev.sub_dimension_code, ev)
  const filled = byCode.size, total = active.length
  let confirmed = 0, selfReported = 0
  for (const ev of byCode.values()) { if (ev.data_source === 'CONFIRMED') confirmed++; else selfReported++ }

  const dims = [...new Set(active.map(s => s.dimension_code))]
  const byDimension = dims.map(d => {
    const ds = active.filter(s => s.dimension_code === d)
    return { dimensionCode: d, filled: ds.filter(s => byCode.has(s.code)).length, total: ds.length }
  })
  const marked = new Set(unknownCodes.filter(c => !byCode.has(c) && active.some(s => s.code === c)))
  const markedUnknown = [...marked].sort()
  const missingKey = active.filter(s => isKeyCondition(s) && !byCode.has(s.code) && !marked.has(s.code)).map(s => s.code)
  // a szint számításánál a „nem tudjuk” jelzés NEM javít: a kulcskörülményről ilyenkor sincs adat
  const keyWithoutData = missingKey.length + active.filter(s => isKeyCondition(s) && marked.has(s.code)).length

  const hints: QualityHint[] = []
  for (const dc of byDimension) if (dc.filled === 0)
    hints.push({ kind: 'missing_dimension', dimensionCode: dc.dimensionCode, subDimensionCodes: active.filter(s => s.dimension_code === dc.dimensionCode).map(s => s.code),
      text_hu: 'Erről a területről még semmit nem adott meg. Egy-két válasz is sokat segít.' })
  if (missingKey.length) hints.push({ kind: 'missing_key_condition', subDimensionCodes: missingKey,
    text_hu: 'Ezek a körülmények sok álláskeresőnek különösen fontosak. Érdemes megadni őket.' })
  if (filled > 0 && confirmed === 0) hints.push({ kind: 'confirm_values', subDimensionCodes: [],
    text_hu: 'Minden érték becslés. Ha valamit a helyszínen ellenőrzött, jelölje „ellenőrzöttnek”.' })
  const noContext = [...byCode.values()].filter(ev => !ev.public_context_note && active.find(s => s.code === ev.sub_dimension_code && isKeyCondition(s))).map(ev => ev.sub_dimension_code)
  if (noContext.length) hints.push({ kind: 'add_context', subDimensionCodes: noContext,
    text_hu: 'Egy rövid, nyilvános magyarázat (például „a raktárban fülvédő kérhető”) segít megérteni a választ.' })

  if (markedUnknown.length) hints.push({ kind: 'marked_unknown', subDimensionCodes: markedUnknown,
    text_hu: 'Ezeknél jelezte, hogy nem tudja vagy helyzettől függ. Az álláskeresők azt látják, hogy erről érdemes kérdezni. Ha később kiderül, pótolja.' })

  const ratio = total ? filled / total : 0
  const level: QualityLevel = ratio >= 0.9 && keyWithoutData === 0 ? 'detailed' : ratio >= 0.6 && keyWithoutData <= 3 ? 'usable' : 'thin'
  return { filled, total, confirmed, selfReported, level, byDimension, missingKey, markedUnknown, hints }
}
