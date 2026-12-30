/**
 * Védett Karrier – F20 adminfelület: tiszta szabályok és címkék (DB nélkül, unit-tesztelhető).
 * A minőségellenőrzés NEM minősíti a munkahelyet és nem rangsorol: a meglévő F12 assessQuality-t és az
 * aktiválási küszöböt használja újra, és csak az admin számára jelzi a pótlandó vagy gyanús tartalmat.
 */
import { assessQuality, type QualityLevel } from '../employer/quality'
import { MIN_COMPLETION_FOR_ACTIVATION } from '../employer/completion'
import { VKMM_SUB_DIMENSIONS } from '../seed/vkmm-seed'
import type { JobRoleEnvValueRow } from '../types/employer'

export interface JobRoleReviewRow {
  id: string
  title_hu: string
  status: 'draft' | 'active' | 'archived'
  job_family_slug: string | null
  employer_name: string
  employer_status: string
  profile_completion_pct: number
  description_len: number
  has_summary: boolean
  main_tasks_n: number
  created_at: string
  updated_at: string
  published_at: string | null
  env: Pick<JobRoleEnvValueRow, 'sub_dimension_code' | 'ordinal_value' | 'categorical_value' | 'boolean_value' | 'frequency_value' | 'data_source' | 'public_context_note'>[]
  unknown_codes: string[]
  hold_reason: string | null
  active_opportunities: number
}

export type JobRoleIssue =
  | 'active_low_completion'
  | 'active_unapproved_employer'
  | 'missing_family'
  | 'short_description'
  | 'no_tasks'
  | 'thin_profile'
  | 'many_unknowns'
  | 'held'

export const JOB_ROLE_ISSUE_HU: Record<JobRoleIssue, { text: string; critical: boolean }> = {
  active_low_completion: { text: `Aktív, de a kitöltöttség ${MIN_COMPLETION_FOR_ACTIVATION}% alatt van`, critical: true },
  active_unapproved_employer: { text: 'Aktív, de a munkáltató nincs jóváhagyva', critical: true },
  held: { text: 'Moderálás alatt', critical: false },
  missing_family: { text: 'Nincs munkakörcsaládhoz kötve', critical: false },
  short_description: { text: 'Nagyon rövid vagy hiányzó leírás', critical: false },
  no_tasks: { text: 'Nincsenek fő feladatok', critical: false },
  thin_profile: { text: 'Hiányos környezeti leírás', critical: false },
  many_unknowns: { text: 'Sok „nem tudjuk” jelölés', critical: false },
}

export const MIN_DESCRIPTION_LEN = 40
export const MANY_UNKNOWNS_RATIO = 0.25

export function reviewJobRole(row: JobRoleReviewRow): { level: QualityLevel; filled: number; total: number; issues: JobRoleIssue[] } {
  const env = row.env.map(e => ({ ...e, id: '', job_role_id: row.id, employer_note: null })) as unknown as JobRoleEnvValueRow[]
  const q = assessQuality(env, VKMM_SUB_DIMENSIONS, row.unknown_codes)
  const issues: JobRoleIssue[] = []
  if (row.hold_reason) issues.push('held')
  if (row.status === 'active' && row.profile_completion_pct < MIN_COMPLETION_FOR_ACTIVATION) issues.push('active_low_completion')
  if (row.status === 'active' && row.employer_status !== 'approved') issues.push('active_unapproved_employer')
  if (!row.job_family_slug) issues.push('missing_family')
  if (row.description_len < MIN_DESCRIPTION_LEN && !row.has_summary) issues.push('short_description')
  if (row.main_tasks_n === 0) issues.push('no_tasks')
  if (q.level === 'thin') issues.push('thin_profile')
  if (q.total > 0 && q.markedUnknown.length / q.total >= MANY_UNKNOWNS_RATIO) issues.push('many_unknowns')
  return { level: q.level, filled: q.filled, total: q.total, issues }
}

/** Kritikus problémák előre, utána a frissebbek (nem rangsorolja a munkahelyeket – csak a teendőlistát rendezi). */
export function sortForReview<T extends { issues: JobRoleIssue[]; updated_at: string }>(rows: T[]): T[] {
  const crit = (r: T) => r.issues.filter(i => JOB_ROLE_ISSUE_HU[i].critical).length
  return [...rows].sort((a, b) => crit(b) - crit(a) || b.issues.length - a.issues.length || b.updated_at.localeCompare(a.updated_at))
}

export const MODERATION_TARGETS = ['job_role', 'opportunity'] as const
export type ModerationTarget = (typeof MODERATION_TARGETS)[number]
export const MIN_MODERATION_REASON = 10

export const ANOMALY_HU: Record<string, { text: string; critical: boolean }> = {
  active_pilot_gate_closed: { text: 'Aktív állapotú pilot zárt pilot- vagy jogi kapuval (a résztvevők nem tudják használni)', critical: true },
  active_pilot_expired: { text: 'Aktív állapotú pilot lejárt időszakkal (zárd le)', critical: false },
  active_roles_unapproved_employer: { text: 'Aktív munkakör nem jóváhagyott munkáltatónál', critical: true },
  active_opportunities_unapproved_employer: { text: 'Aktív lehetőség nem jóváhagyott munkáltatónál', critical: true },
  active_roles_low_completion: { text: `Aktív munkakör ${MIN_COMPLETION_FOR_ACTIVATION}% alatti kitöltöttséggel`, critical: false },
  held_but_active: { text: 'Moderált, mégis aktív elem', critical: true },
  pending_employers_over_7d: { text: '7 napnál régebben elbírálásra váró munkáltató', critical: false },
}

export const SETTING_HU: Record<string, string> = {
  personal_features_enabled: 'Személyre szabott funkciók (jogi kapu)',
  employer_registration_enabled: 'Munkáltatói regisztráció',
  pilot_enabled: 'Pilot',
}

export const AUDIT_ACTION_HU: Record<string, string> = {
  'pilot.created': 'Pilot létrehozva',
  'pilot.updated': 'Pilot módosítva',
  'pilot.status_changed': 'Pilot állapotváltás',
  'pilot.invitation_created': 'Meghívó létrehozva',
  'pilot.invitation_revoked': 'Meghívó visszavonva',
  'pilot.invitation_redeemed': 'Meghívó beváltva',
  'pilot.participant_joined': 'Résztvevő csatlakozott',
  'pilot.participant_left': 'Résztvevő kilépett',
  'pilot.participant_removed': 'Résztvevő eltávolítva (admin)',
  'pilot.exported': 'Pilot-összesítés exportálva',
  'expert.granted': 'Szakértői szerepkör megadva',
  'expert.reactivated': 'Szakértői szerepkör újraaktiválva',
  'expert.deactivated': 'Szakértői szerepkör visszavonva',
  'expert.updated': 'Szakértői kompetenciák módosítva',
  'moderation.hold': 'Moderálási zárolás',
  'moderation.release': 'Moderálási zárolás feloldva',
  'launch_mode.changed': 'Üzemmód módosítva (F39)',
  'report.resolved': 'Hirdetés-bejelentés lezárva',
  'moderation.return': 'Visszaküldve javításra (új indoklás)',
  'moderation.review_requested': 'Munkáltató újraküldte moderációra',
}
export const auditActionHu = (a: string) => AUDIT_ACTION_HU[a] ?? a

export const EXPERT_COMPETENCES = ['environment', 'skills', 'ergonomics', 'labour_market', 'accessibility'] as const
export const EXPERT_COMPETENCE_HU: Record<(typeof EXPERT_COMPETENCES)[number], string> = {
  environment: 'Munkakörnyezet',
  skills: 'Képességek',
  ergonomics: 'Ergonómia',
  labour_market: 'Munkaerőpiac',
  accessibility: 'Akadálymentesség',
}

const ADMIN_ERROR_MAP: [RegExp, string][] = [
  [/moderálás alatt/, 'Az elem moderálás alatt áll.'],
  [/vk_launch_mode: ismeretlen üzemmód/, 'Ismeretlen üzemmód.'],
  [/vk_launch_mode: indoklás/, 'Adj meg 10–500 karakteres indoklást.'],
  [/nincs zárolva/, 'Az elem nincs zárolva – előbb moderáld (zárold) indoklással.'],
  [/túl hosszú/, 'Az indoklás túl hosszú (legfeljebb 1000 karakter).'],
  [/legalább 10 karakteres indoklás/, `Adj meg legalább ${MIN_MODERATION_REASON} karakteres indoklást.`],
  [/ismeretlen elem|ismeretlen szakértő/, 'A keresett elem nem található.'],
  [/nincs ilyen regisztrált felhasználó/, 'Nincs ilyen e-mail-címmel regisztrált felhasználó.'],
  [/saját magadnak/, 'Saját magadnak nem adhatsz szakértői szerepkört.'],
  [/kompetencia/, 'Válassz legalább egy kompetenciát.'],
  [/csak admin|42501|permission denied|row-level security/, 'Nincs jogosultságod ehhez a művelethez.'],
]
export function mapAdminError(message: string | null | undefined): string {
  const m = message ?? ''
  for (const [re, hu] of ADMIN_ERROR_MAP) if (re.test(m)) return hu
  return 'A művelet nem sikerült. Próbáld újra később.'
}

/** Rövid, nem visszafejthető megjelenítés egy azonosítóhoz a naplóban (az admin nem lát személyes profilt). */
export const shortId = (id: string | null | undefined) => (id ? id.slice(0, 8) : '–')
