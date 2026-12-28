/**
 * Védett Karrier – F12 munkakör-életciklus (tiszta logika, kliensről és szerverről is importálható).
 *
 * Az adatbázis-státusz (draft | active | archived) nem változik – nincs új migráció. A „szüneteltetett”
 * állapot egy korábban már közzétett (published_at nem null), jelenleg nem aktív piszkozat.
 *   piszkozat ──aktiválás (kapu)──▶ aktív ──szüneteltetés──▶ szüneteltetett ──újraaktiválás (kapu)──▶ aktív
 *   piszkozat / aktív / szüneteltetett ──archiválás──▶ archivált (végleges, csak olvasható)
 */

export type JobRoleLifecycle = 'draft' | 'active' | 'paused' | 'archived'

export function jobRoleLifecycle(role: { status: string; published_at: string | null }): JobRoleLifecycle {
  if (role.status === 'active') return 'active'
  if (role.status === 'archived') return 'archived'
  return role.published_at ? 'paused' : 'draft'
}

export const JOB_ROLE_LIFECYCLE_HU: Record<JobRoleLifecycle, { label: string; text: string }> = {
  draft: { label: 'Piszkozat', text: 'Még nem nyilvános. Az aktiválási feltételek teljesülése után aktiválhatod.' },
  active: { label: 'Aktív', text: 'A Munkakör-Térkép nyilvános, és lehetőség hozható létre hozzá.' },
  paused: { label: 'Szüneteltetve', text: 'Átmenetileg nem nyilvános. A lehetőségei sem láthatók. Újraaktiválás után a lehetőségeket egyenként aktiválhatod.' },
  archived: { label: 'Archivált', text: 'Végleg lezárva, csak olvasható. A lehetőségei lezárultak.' },
}

/** Ha a munkakör nem módosítható, az ok (magyarul); egyébként null. */
export function roleWriteBlockReason(role: { status: string }): string | null {
  return role.status === 'archived' ? 'Archivált munkakör nem módosítható.' : null
}
