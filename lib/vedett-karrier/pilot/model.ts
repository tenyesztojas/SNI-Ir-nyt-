/**
 * Védett Karrier – F13 pilot: tiszta szabályok, sémák, címkék (DB nélkül, unit-tesztelhető).
 * A végső döntéshozó az adatbázis (vk_pilot_admin_* / vk_pilot_* függvények, RLS, triggerek);
 * ez a modul ugyanazokat a szabályokat tükrözi a szerveroldali előellenőrzéshez és a felülethez.
 */
import { z } from 'zod'
import { PILOT_BOUNDS } from './config'

export const PILOT_STATUSES = ['draft', 'active', 'paused', 'stopped'] as const
export type PilotStatus = (typeof PILOT_STATUSES)[number]
export const PILOT_TARGET_STATUSES = ['active', 'paused', 'stopped'] as const
export type PilotTargetStatus = (typeof PILOT_TARGET_STATUSES)[number]

export const PILOT_STATUS_HU: Record<PilotStatus, string> = {
  draft: 'Piszkozat',
  active: 'Aktív',
  paused: 'Szüneteltetve',
  stopped: 'Lezárva',
}

export const PILOT_ACTION_HU: Record<PilotTargetStatus, { label: string; confirm: string }> = {
  active: { label: 'Indítás', confirm: 'Biztosan elindítod a pilotot? Csak nyitott pilot- és jogi kapuval lehetséges.' },
  paused: { label: 'Szüneteltetés', confirm: 'Szüneteltetés alatt a résztvevők nem léphetnek be és nem küldhetnek visszajelzést.' },
  stopped: { label: 'Lezárás', confirm: 'A lezárás végleges: a pilot nem indítható újra, a fel nem használt meghívók visszavonásra kerülnek.' },
}

const TRANSITIONS: Readonly<Record<PilotStatus, readonly PilotTargetStatus[]>> = {
  draft: ['active', 'stopped'],
  active: ['paused', 'stopped'],
  paused: ['active', 'stopped'],
  stopped: [],
}

export function isPilotStatus(v: unknown): v is PilotStatus {
  return typeof v === 'string' && (PILOT_STATUSES as readonly string[]).includes(v)
}
export function allowedPilotTransitions(from: unknown): readonly PilotTargetStatus[] {
  return isPilotStatus(from) ? TRANSITIONS[from] : []
}

export const PILOT_ROLES = ['participant', 'employer'] as const
export type PilotRole = (typeof PILOT_ROLES)[number]
export const PILOT_ROLE_HU: Record<PilotRole, string> = { participant: 'Munkakereső', employer: 'Munkáltató' }

export type InvitationState = 'open' | 'used' | 'revoked' | 'expired'
export const INVITATION_STATE_HU: Record<InvitationState, string> = { open: 'Felhasználható', used: 'Beváltva', revoked: 'Visszavonva', expired: 'Lejárt' }
export function invitationState(inv: { used_at: string | null; revoked_at: string | null; expires_at: string }, now: Date = new Date()): InvitationState {
  if (inv.used_at) return 'used'
  if (inv.revoked_at) return 'revoked'
  return new Date(inv.expires_at).getTime() < now.getTime() ? 'expired' : 'open'
}

export const PILOT_PAGE_KEYS = ['munkaprofil', 'kompatibilitas', 'karrieriranytu', 'munkaltato_varazslo', 'szakertoi_validacio', 'altalanos'] as const
export type PilotPageKey = (typeof PILOT_PAGE_KEYS)[number]
export const PILOT_PAGE_HU: Record<PilotPageKey, string> = {
  munkaprofil: 'Munkaprofil',
  kompatibilitas: 'Kompatibilitás',
  karrieriranytu: 'Karrieriránytű',
  munkaltato_varazslo: 'Munkáltatói varázsló',
  szakertoi_validacio: 'Szakértői validáció',
  altalanos: 'Általános',
}
export const BUG_CATEGORIES = ['nem_mukodik', 'hibas_adat', 'erthetetlen', 'akadalymentesseg', 'lassu', 'egyeb'] as const
export const BUG_CATEGORY_HU: Record<(typeof BUG_CATEGORIES)[number], string> = {
  nem_mukodik: 'Valami nem működik',
  hibas_adat: 'Hibás vagy furcsa adat',
  erthetetlen: 'Nem érthető',
  akadalymentesseg: 'Akadálymentességi gond',
  lassu: 'Lassú',
  egyeb: 'Egyéb',
}
export const SEVERITIES = ['low', 'medium', 'high'] as const
export const SEVERITY_HU: Record<(typeof SEVERITIES)[number], string> = { low: 'Kicsi', medium: 'Közepes', high: 'Súlyos' }
export const DIFFICULTIES = ['none', 'some', 'major'] as const
export const DIFFICULTY_HU: Record<(typeof DIFFICULTIES)[number], string> = { none: 'Nem volt nehéz', some: 'Kicsit nehéz volt', major: 'Nagyon nehéz volt' }

// ─── sémák ───
const code = z.string().trim().regex(/^[a-z0-9][a-z0-9-]{2,40}$/, 'A kód 3–41 karakter: kisbetű, szám, kötőjel.')
const title = z.string().trim().min(3, 'A cím legalább 3 karakter.').max(200, 'A cím legfeljebb 200 karakter.')
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Érvénytelen dátum.')
const int = (b: { min: number; max: number }, label: string) =>
  z.coerce.number().int(`${label}: egész szám.`).min(b.min, `${label}: legalább ${b.min}.`).max(b.max, `${label}: legfeljebb ${b.max}.`)

const programFields = {
  title,
  startsOn: isoDate,
  endsOn: isoDate,
  maxParticipants: int(PILOT_BOUNDS.maxParticipants, 'Munkakeresői limit'),
  maxEmployers: int(PILOT_BOUNDS.maxEmployers, 'Munkáltatói limit'),
  retentionDays: int(PILOT_BOUNDS.retentionDays, 'Megőrzési idő'),
}
function datesOk(v: { startsOn: string; endsOn: string }, ctx: z.RefinementCtx) {
  const days = (Date.parse(`${v.endsOn}T00:00:00Z`) - Date.parse(`${v.startsOn}T00:00:00Z`)) / 864e5
  if (!Number.isFinite(days) || days < PILOT_BOUNDS.durationDays.min) ctx.addIssue({ code: 'custom', message: 'A záró dátum a kezdő dátum után legyen.', path: ['endsOn'] })
  else if (days > PILOT_BOUNDS.durationDays.max) ctx.addIssue({ code: 'custom', message: `A pilot legfeljebb ${PILOT_BOUNDS.durationDays.max} napos lehet.`, path: ['endsOn'] })
}
export const PilotCreateSchema = z.object({ code, ...programFields }).strict().superRefine(datesOk)
export const PilotUpdateSchema = z.object({ programId: z.string().uuid(), expectedVersion: z.coerce.number().int().min(1), ...programFields }).strict().superRefine(datesOk)
export type PilotCreateInput = z.infer<typeof PilotCreateSchema>

/** Budapesti nap eleje/vége UTC-ben (a záró nap teljes egészében a pilot része). */
export function dayBoundsUtc(startsOn: string, endsOn: string): { startsAt: string; endsAt: string } {
  const offset = (d: string) => {
    const probe = new Date(`${d}T12:00:00Z`)
    const name = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Budapest', timeZoneName: 'shortOffset' })
      .formatToParts(probe).find(p => p.type === 'timeZoneName')?.value ?? 'GMT+1'
    const m = /GMT([+-]\d{1,2})?/.exec(name)
    return m && m[1] ? Number(m[1]) : 0
  }
  const at = (d: string, hh: string, off: number) => new Date(Date.parse(`${d}T${hh}Z`) - off * 36e5).toISOString()
  return { startsAt: at(startsOn, '00:00:00', offset(startsOn)), endsAt: at(endsOn, '23:59:59', offset(endsOn)) }
}
export function addDaysIso(isoDay: string, days: number): string {
  return new Date(Date.parse(`${isoDay}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10)
}
export function budapestToday(now: Date = new Date()): string {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' })
}

export const FeedbackSchema = z.object({
  programId: z.string().uuid(),
  pageKey: z.enum(PILOT_PAGE_KEYS),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  comment: z.string().trim().max(500, 'A megjegyzés legfeljebb 500 karakter.').optional(),
}).strict().refine(v => v.rating !== undefined || v.difficulty !== undefined || (v.comment ?? '').length > 0, { message: 'Adj meg értékelést, nehézséget vagy megjegyzést.' })

export const BugReportSchema = z.object({
  programId: z.string().uuid(),
  pageKey: z.enum(PILOT_PAGE_KEYS),
  category: z.enum(BUG_CATEGORIES),
  severity: z.enum(SEVERITIES),
  comment: z.string().trim().max(500, 'A leírás legfeljebb 500 karakter.').optional(),
}).strict()

export const RedeemSchema = z.object({ token: z.string().trim().regex(/^[0-9a-f]{64}$/i, 'A meghívókód 64 karakteres (0–9, a–f).') }).strict()

// ─── DB-hibák → felhasználói üzenet (a DB-üzenet sosem jut ki nyersen) ───
const ERROR_MAP: [RegExp, string][] = [
  [/konkurens|40001/, 'Közben valaki más módosította a pilotot. Töltsd újra az oldalt, és próbáld újra.'],
  [/kód már foglalt|23505|duplicate key/, 'Ez a pilotkód már foglalt.'],
  [/kapu zárva/, 'A pilot- vagy a jogi funkciókapu zárva van, ezért a pilot nem indítható.'],
  [/lejárt időszakú|záró dátuma nem lehet a múltban/, 'A pilot időszaka már lejárt – módosítsd a záró dátumot.'],
  [/leállított pilot/, 'A lezárt pilot nem módosítható és nem indítható újra.'],
  [/korlát nem lehet kisebb/, 'A limit nem lehet kisebb a jelenlegi résztvevők számánál.'],
  [/nem fogad meghívót/, 'Lezárt pilothoz nem hozható létre meghívó.'],
  [/felhasznált meghívó/, 'A már beváltott meghívó nem vonható vissza.'],
  [/érvénytelen, lejárt vagy már felhasznált/, 'A meghívó érvénytelen, lejárt, visszavonták vagy már felhasználták.'],
  [/nem aktív/, 'A pilot jelenleg nem aktív, ezért most nem lehet csatlakozni.'],
  [/már résztvevő/, 'Már résztvevője vagy ennek a pilotnak.'],
  [/betelt/, 'A pilot betelt: elérte a résztvevői limitet.'],
  [/túl sok visszajelzés/, 'Rövid idő alatt túl sok visszajelzés érkezett. Próbáld újra később.'],
  [/visszajelzés csak aktív/, 'Visszajelzést csak aktív pilot résztvevője küldhet.'],
  [/ismeretlen résztvevő|ismeretlen meghívó|ismeretlen pilot/, 'A keresett elem nem található.'],
  [/csak admin|42501|permission denied|row-level security/, 'Nincs jogosultságod ehhez a művelethez.'],
  [/bejelentkezés/, 'A művelethez be kell jelentkezned.'],
  [/check constraint|violates/, 'Érvénytelen adat.'],
]
export function mapPilotError(message: string | null | undefined): string {
  const m = message ?? ''
  for (const [re, hu] of ERROR_MAP) if (re.test(m)) return hu
  return 'A művelet nem sikerült. Próbáld újra később.'
}

// ─── összesítés megjelenítése ───
export type SuppressedGroup = { suppressed: true }
export interface FeedbackGroup { n: number; rating_avg: number | null; rating_n: number | null; difficulty: Record<'none' | 'some' | 'major', number>; comments_n: number }
export interface BugGroup { n: number; severity: Record<'low' | 'medium' | 'high', number>; category: Record<string, number> | null; comments_n: number }
export interface PilotSummary {
  program: { code: string; status: PilotStatus; starts_at: string; ends_at: string; max_participants: number; max_employers: number; retention_days: number } | null
  participants_active: number
  employers_active: number
  left: number
  invitations: { total: number; used: number; revoked: number; expired_unused: number; open: number }
  min_cell: number
  feedback_total: number | string
  bug_total: number | string
  feedback_by_page: Record<string, FeedbackGroup | SuppressedGroup>
  bugs_by_page: Record<string, BugGroup | SuppressedGroup>
}
export const isSuppressed = (g: unknown): g is SuppressedGroup => !!g && typeof g === 'object' && (g as SuppressedGroup).suppressed === true

/** Kapacitás: hány hely van még az adott szerepkörben (a DB a beváltáskor zárolással kényszeríti ki). */
export function remainingSeats(limit: number, active: number): number {
  return Math.max(0, limit - active)
}
