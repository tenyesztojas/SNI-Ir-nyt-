/**
 * Védett Karrier – munkakörcsalád környezeti profiljának összevetése a felhasználó VKMM-preferenciáival.
 *
 * NEM új módszertan: aldimenziónként a meglévő VKMM-kompatibilitási motort (computeCompatibility,
 * HI/RP/SM/BP/FR kezelők) használja, a családprofil bejegyzéseit „általános foglalkozási” környezeti
 * értékként adva át. Nincs összesített pontszám, nincs súlyozás, nincs alkalmassági minősítés.
 *
 * - Hiányzó referencia (nincs bejegyzés vagy status: "unknown") → UNKNOWN, soha nem 0 és nem egyezés.
 * - Hiányzó felhasználói preferencia → UNKNOWN.
 * - A lefedettség (hány aldimenzióhoz van referencia) külön jelenik meg az egyezéstől.
 * - Nem validált referencia: az eredmény „előzetes” jelölést kap, nem jelenik meg tényként.
 * - Konkrét munkakörnél a munkáltató saját adatai érvényesek (kompatibilitási oldal); ez a modul csak
 *   munkakörcsalád-szintű, általános tájékoztatást ad.
 */
import { computeCompatibility } from '../compatibility/engine.ts'
import type { JobRoleEnvValueRow, VkmmSubDimension, CompatibilityResult } from '../types/index'
import type { SavedDimensionRow } from '../profile/types'
import type { FamilyEnvEntry } from '../types/discovery'

const VALIDATED = new Set(['internally_reviewed', 'expert_validated'])

export interface FamilyEnvComparison {
  /** STRONG_FIT / ACCEPTABLE – „Ami illeszkedik hozzád” */
  fits: string[]
  /** LOAD_POINT / CLARIFY – „Ami nehézséget jelenthet” (CLARIFY: érdemes rákérdezni) */
  mayBeHard: string[]
  /** UNKNOWN – „Amiről még nincs elegendő információ” */
  unknown: string[]
  /** Hány aktív aldimenzióhoz van referenciaérték (lefedettség, NEM egyezés) */
  referenceCoverage: { withReference: number; total: number }
  /** Validált (ellenőrzött) referenciával rendelkező aldimenziók száma – lefedettség, NEM egyezés */
  validatedReferences: number
  /** Az összevetésben használt, nem validált referenciájú aldimenziók (előzetes adat) */
  unvalidated: string[]
  results: CompatibilityResult[]
}

function hasValue(e: FamilyEnvEntry, sub: VkmmSubDimension): boolean {
  // W3/F31: szakértő által elutasított érték nem használható → ismeretlen (soha nem nehézség, soha nem egyezés)
  if (e.status === 'unknown' || e.provenance?.validation_status === 'rejected') return false
  // W3/F31: a modell tartományán kívüli érték (pl. 0-ra nullázott ismeretlen, ismeretlen kód) nem referencia → nem számít lefedettségnek
  switch (sub.value_type) {
    case 'ordinal': return typeof e.typical_ordinal === 'number' && Number.isInteger(e.typical_ordinal)
      && e.typical_ordinal >= (sub.ordinal_min ?? 1) && e.typical_ordinal <= (sub.ordinal_max ?? 5)
    case 'categorical': return typeof e.typical_category === 'string' && e.typical_category !== ''
      && (!sub.categorical_options || sub.categorical_options.includes(e.typical_category))
    case 'boolean': return typeof e.typical_boolean === 'boolean'
    case 'frequency': return typeof e.typical_frequency === 'string' && e.typical_frequency !== ''
      && (!sub.frequency_options || sub.frequency_options.includes(e.typical_frequency))
  }
}

/** Családprofil-bejegyzések → a kompatibilitási motor bemenete (csak érvényes, értékkel bíró bejegyzések). */
export function familyEntriesToEnvRows(entries: FamilyEnvEntry[], subDimensions: VkmmSubDimension[]): JobRoleEnvValueRow[] {
  const subByCode = new Map(subDimensions.map(s => [s.code, s]))
  const rows: JobRoleEnvValueRow[] = []
  const seen = new Set<string>()
  for (const e of entries) {
    const sub = subByCode.get(e.sub_dimension_code)
    if (!sub || seen.has(sub.code) || !hasValue(e, sub)) continue
    seen.add(sub.code)
    rows.push({
      id: '', job_role_id: '', sub_dimension_code: sub.code,
      ordinal_value: sub.value_type === 'ordinal' ? e.typical_ordinal ?? null : null,
      categorical_value: sub.value_type === 'categorical' ? e.typical_category ?? null : null,
      boolean_value: sub.value_type === 'boolean' ? e.typical_boolean ?? null : null,
      frequency_value: sub.value_type === 'frequency' ? e.typical_frequency ?? null : null,
      // Referenciaadat, nem munkáltatói megerősítés: soha nem CONFIRMED.
      data_source: 'SELF_REPORTED',
      employer_note: null, public_context_note: null, last_reviewed_at: null, created_at: '', updated_at: '',
    })
  }
  return rows
}

export function compareFamilyEnvironment(
  savedRows: SavedDimensionRow[],
  entries: FamilyEnvEntry[],
  subDimensions: VkmmSubDimension[],
): FamilyEnvComparison {
  const active = subDimensions.filter(s => (s as { is_active?: boolean }).is_active !== false)
  const envRows = familyEntriesToEnvRows(entries, active)
  const results = computeCompatibility(savedRows, envRows, active)
  const withRef = new Set(envRows.map(r => r.sub_dimension_code))
  const unvalidated = entries
    .filter(e => withRef.has(e.sub_dimension_code) && !VALIDATED.has(e.provenance?.validation_status ?? ''))
    .map(e => e.sub_dimension_code)
  const out: FamilyEnvComparison = {
    fits: [], mayBeHard: [], unknown: [], unvalidated: [...new Set(unvalidated)],
    referenceCoverage: { withReference: withRef.size, total: active.length },
    validatedReferences: withRef.size - new Set(unvalidated).size, results,
  }
  for (const r of results) {
    if (r.status === 'STRONG_FIT' || r.status === 'ACCEPTABLE') out.fits.push(r.subDimensionCode)
    else if (r.status === 'LOAD_POINT' || r.status === 'CLARIFY') out.mayBeHard.push(r.subDimensionCode)
    else out.unknown.push(r.subDimensionCode)
  }
  return out
}
