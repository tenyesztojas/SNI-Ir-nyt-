/**
 * Védett Karrier – F13 pilot alapértelmezések (tiszta modul, DB nélkül).
 *
 * Az alapértelmezés (10 munkakereső / 3 munkáltató / 4 hét) CSAK az adminűrlap előtöltése: a pilot üzleti
 * logikája (vk_pilot_redeem, vk_pilot_is_active) mindig az adott pilot saját, adatbázisban tárolt korlátait
 * használja. Környezeti változóval felülírható; érvénytelen vagy tartományon kívüli érték esetén a beépített
 * alapértelmezés marad (a tartományok a vk_pilot_programs CHECK-feltételeivel egyeznek).
 */
type Env = Record<string, string | undefined>

export const PILOT_BOUNDS = {
  maxParticipants: { min: 1, max: 500 },
  maxEmployers: { min: 0, max: 100 },
  durationDays: { min: 1, max: 180 },
  retentionDays: { min: 1, max: 365 },
  invitationTtlDays: { min: 1, max: 60 },
  /** az összesítésben ennél kisebb elemszámú csoport rejtett (a DB 3 alá nem engedi) */
  minCell: { min: 3, max: 50 },
} as const

export interface PilotDefaults {
  maxParticipants: number
  maxEmployers: number
  durationDays: number
  retentionDays: number
  invitationTtlDays: number
  minCell: number
}

const BUILTIN: PilotDefaults = { maxParticipants: 10, maxEmployers: 3, durationDays: 28, retentionDays: 90, invitationTtlDays: 14, minCell: 5 }

function intIn(raw: string | undefined, b: { min: number; max: number }, fallback: number): number {
  if (raw === undefined || !/^\d{1,4}$/.test(raw.trim())) return fallback
  const n = Number(raw.trim())
  return n >= b.min && n <= b.max ? n : fallback
}

export function pilotDefaults(env: Env = process.env): PilotDefaults {
  return {
    maxParticipants: intIn(env.VK_PILOT_DEFAULT_MAX_PARTICIPANTS, PILOT_BOUNDS.maxParticipants, BUILTIN.maxParticipants),
    maxEmployers: intIn(env.VK_PILOT_DEFAULT_MAX_EMPLOYERS, PILOT_BOUNDS.maxEmployers, BUILTIN.maxEmployers),
    durationDays: intIn(env.VK_PILOT_DEFAULT_DURATION_DAYS, PILOT_BOUNDS.durationDays, BUILTIN.durationDays),
    retentionDays: intIn(env.VK_PILOT_DEFAULT_RETENTION_DAYS, PILOT_BOUNDS.retentionDays, BUILTIN.retentionDays),
    invitationTtlDays: intIn(env.VK_PILOT_DEFAULT_INVITATION_TTL_DAYS, PILOT_BOUNDS.invitationTtlDays, BUILTIN.invitationTtlDays),
    minCell: intIn(env.VK_PILOT_MIN_CELL, PILOT_BOUNDS.minCell, BUILTIN.minCell),
  }
}
