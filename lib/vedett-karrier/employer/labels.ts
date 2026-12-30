/**
 * W4 (F40-észrevétel): belső értékek (enum, slug) helyett magyar felületi szöveg a munkáltatói oldalakon.
 * Ismeretlen érték: a nyers kód helyett semleges szöveg (soha nem jelenik meg „part_time” vagy „adatbevitel-adatkezeles”).
 */
export const EMPLOYMENT_TYPE_HU: Record<string, string> = {
  full_time: 'Teljes munkaidő', part_time: 'Részmunkaidő', flexible: 'Rugalmas', shift: 'Műszakos',
}

export function employmentLabelHu(v: string | null | undefined): string | null {
  if (!v) return null
  return EMPLOYMENT_TYPE_HU[v] ?? 'Egyéb foglalkoztatási forma'
}

/** Munkakörcsalád neve: a családlista (slug → név) alapján; ha nincs meg, a slugból olvasható szöveg (kötőjel → szóköz). */
export function familyLabelHu(slug: string | null | undefined, names?: ReadonlyMap<string, string> | Record<string, string>): string | null {
  if (!slug) return null
  const n = names instanceof Map ? names.get(slug) : (names as Record<string, string> | undefined)?.[slug]
  if (n) return n
  const t = slug.replace(/[-_]+/g, ' ').trim()
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : null
}
