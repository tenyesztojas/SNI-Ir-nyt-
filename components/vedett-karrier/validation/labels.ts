/**
 * F9 szakértői munkafelület – megjelenítési segédek (címkék, értékfeliratok, URL-építés). Üzleti logikát nem tartalmaz.
 */
import { VKMM_SUB_DIMENSIONS, VKMM_DIMENSIONS } from '../../../lib/vedett-karrier/seed/vkmm-seed'
import { NO_SOURCE, type Filter, type FilterContext, type ValidationItem } from '../../../lib/vedett-karrier/validation/model'

export const SUB = new Map(VKMM_SUB_DIMENSIONS.map(s => [s.code, s]))
export const DIM = new Map(VKMM_DIMENSIONS.map(d => [d.code, d]))
export const UNC_HU: Record<string, string> = { low: 'alacsony', medium: 'közepes', high: 'magas', none: 'nincs megadva' }
export const KIND_HU: Record<string, string> = {
  source_direct: 'forrásból közvetlen', source_transformed: 'forrásból transzformált', professional_inference: 'szakmai következtetés',
  expert_validation_required: 'szakértői validációt igényel', unknown: 'ismeretlen',
}
export const SKILL_REL_HU: Record<string, string> = { core: 'alapvető', preferred: 'előnyös', trainable: 'betanítható' }

export const dimOf = (code: string | null) => (code ? SUB.get(code)?.dimension_code : undefined) ?? ''
export const itemName = (i: Pick<ValidationItem, 'sub_dimension_code' | 'skill_code'>) =>
  i.sub_dimension_code ? (SUB.get(i.sub_dimension_code)?.name_user_hu ?? i.sub_dimension_code) : `Képesség: ${i.skill_code}`
export const sourceLabel = (s: string) => (s === NO_SOURCE ? 'Forrás nélkül' : s)
export const FILTER_CTX: FilterContext = { dimOf, nameOf: i => (i.sub_dimension_code ? SUB.get(i.sub_dimension_code)?.name_user_hu : undefined) ?? '' }

export function formatValue(code: string | null, v: unknown): string {
  if (v === null || v === undefined) return 'nincs érték (ismeretlen)'
  const s = code ? SUB.get(code) : undefined
  const raw = v as string | number | boolean
  const label = s?.ordinal_labels?.find(l => l.v === raw)?.label ?? s?.frequency_labels?.[String(raw)] ?? s?.categorical_labels?.[String(raw)]
    ?? (!code ? SKILL_REL_HU[String(raw)] : undefined) ?? (typeof raw === 'boolean' ? (raw ? 'igen' : 'nem') : undefined)
  return label ? `${String(raw)} – ${label}` : typeof v === 'object' ? JSON.stringify(v) : String(v)
}
export const valueLabel = (i: ValidationItem) => (i.data_status === 'unknown' ? 'nincs érték (ismeretlen)' : formatValue(i.sub_dimension_code, i.proposed_value))

/** A „Módosítom” döntéshez választható értékek (az aldimenzió értéktartománya; a DB-guard ugyanezt ellenőrzi). */
export function valueOptions(i: ValidationItem): { value: string; label: string }[] | null {
  if (i.item_type === 'skill') return ['core', 'preferred', 'trainable'].map(v => ({ value: v, label: `${v} – ${SKILL_REL_HU[v]}` }))
  const s = i.sub_dimension_code ? SUB.get(i.sub_dimension_code) : undefined
  if (!s) return null
  if (s.value_type === 'ordinal' && s.ordinal_min !== undefined && s.ordinal_max !== undefined) {
    const out = []; for (let v = s.ordinal_min; v <= s.ordinal_max; v++) out.push({ value: String(v), label: formatValue(s.code, v) }); return out
  }
  if (s.value_type === 'categorical' && s.categorical_options) return s.categorical_options.map(v => ({ value: v, label: formatValue(s.code, v) }))
  if (s.value_type === 'frequency' && s.frequency_options) return s.frequency_options.map(v => ({ value: v, label: formatValue(s.code, v) }))
  if (s.value_type === 'boolean') return [{ value: 'true', label: 'igen' }, { value: 'false', label: 'nem' }]
  return null
}

export function groupLabel(kind: Exclude<Filter['group'], 'none'>, key: string): string {
  if (kind === 'family') return `Munkakörcsalád: ${key}`
  if (kind === 'subdimension') return `Aldimenzió: ${SUB.get(key)?.name_user_hu ?? `Képesség: ${key}`}`
  if (kind === 'source') return `Forrás: ${sourceLabel(key)}`
  return `Fődimenzió: ${DIM.get(key)?.name_hu ?? 'Képességkapcsolatok'}`
}

export const BASE = '/vedett-karrier/szakertoi-validacio'
/** URL a szűrők megtartásával; az alapértékek kimaradnak (rövid, megosztható URL). */
export function hrefWith(batchId: string, f: Partial<Filter>, extra: Record<string, string | undefined> = {}, path = BASE): string {
  const u = new URLSearchParams()
  const base: Record<string, string | undefined> = {
    batch: batchId, q: f.q, family: f.family, sub: f.sub, dimension: f.dimension, source: f.source,
    status: f.status, unc: f.unc === 'all' ? undefined : f.unc, sort: f.sort === 'uncertainty' ? undefined : f.sort,
    group: f.group === 'none' ? undefined : f.group, p: f.p ? String(f.p) : undefined, ...extra,
  }
  for (const [k, v] of Object.entries(base)) if (v) u.set(k, v)
  return `${path}?${u.toString()}`
}
export const fmtTime = (iso: string) => new Date(iso).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'short', timeStyle: 'short' })
