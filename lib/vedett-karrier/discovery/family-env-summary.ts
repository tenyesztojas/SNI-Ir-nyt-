/**
 * W3/F31 – munkakörcsalád referencia-környezetének megjelenítési összesítése (tiszta, DB nélküli, unit-tesztelhető).
 * Hiányzó érték: „nincs adat” (soha nem nulla); nem validált (szakértő által nem ellenőrzött) érték: „előzetes”.
 * Az ismeretlenek száma MINDEN aktív aldimenzióra vonatkozik – a profilból teljesen hiányzó bejegyzés is ismeretlen.
 */
import { VKMM_SUB_DIMENSIONS } from '../seed/vkmm-seed.ts'
import type { FamilyEnvEntry } from '../types/discovery'

export const VALIDATED_REFERENCE_STATUSES = new Set(['internally_reviewed', 'expert_validated'])
const VALIDATED = VALIDATED_REFERENCE_STATUSES
const SUB = new Map(VKMM_SUB_DIMENSIONS.map(s => [s.code, s]))

export function formatFamilyEnvValue(e: FamilyEnvEntry): string | null {
  const s = SUB.get(e.sub_dimension_code)
  // W3/F31: szakértő által elutasított érték nem jelenhet meg (ismeretlenként kezelendő)
  if (!s || e.status === 'unknown' || e.provenance?.validation_status === 'rejected') return null
  switch (s.value_type) {
    case 'ordinal':
      // a modell tartományán kívüli érték (pl. 0-ra nullázott ismeretlen) nem jelenhet meg értékként
      return typeof e.typical_ordinal === 'number' && Number.isInteger(e.typical_ordinal)
        && e.typical_ordinal >= (s.ordinal_min ?? 1) && e.typical_ordinal <= (s.ordinal_max ?? 5)
        ? s.ordinal_labels?.find(l => l.v === e.typical_ordinal)?.label ?? String(e.typical_ordinal) : null
    case 'categorical':
      return e.typical_category && (!s.categorical_options || s.categorical_options.includes(e.typical_category))
        ? s.categorical_labels?.[e.typical_category] ?? e.typical_category : null
    case 'boolean':
      return typeof e.typical_boolean === 'boolean' ? (e.typical_boolean ? 'Jellemzően igen' : 'Jellemzően nem') : null
    case 'frequency':
      return e.typical_frequency && (!s.frequency_options || s.frequency_options.includes(e.typical_frequency))
        ? s.frequency_labels?.[e.typical_frequency] ?? e.typical_frequency : null
  }
}

/** W3/F31: összesítés minden aktív aldimenzióra – értékkel bíró (ebből előzetes) és ismeretlen (hiányzó bejegyzés is). */
export function summarizeFamilyEnv(entries: FamilyEnvEntry[]) {
  const byCode = new Map<string, FamilyEnvEntry>()
  for (const e of entries) if (SUB.has(e.sub_dimension_code) && !byCode.has(e.sub_dimension_code)) byCode.set(e.sub_dimension_code, e)
  const active = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)
  const withValue: { e: FamilyEnvEntry; value: string; provisional: boolean }[] = []
  const unknownCodes: string[] = []
  for (const s of active) {
    const e = byCode.get(s.code)
    const value = e ? formatFamilyEnvValue(e) : null
    if (e && value !== null) withValue.push({ e, value, provisional: !VALIDATED.has(e.provenance?.validation_status ?? '') })
    else unknownCodes.push(s.code)
  }
  return { withValue, unknownCodes, provisional: withValue.filter(x => x.provisional).length, total: active.length }
}

