/**
 * Védett Karrier – munkáltatói státuszszabályok (tiszta, mellékhatás nélküli modul)
 * F1 – önálló munkáltatói rendszer (vk_employers)
 *
 * Az adatbázis a végső döntéshozó (vk_admin_set_employer_status, RLS, triggerek).
 * Ez a modul ugyanazokat a szabályokat tükrözi a szerveroldali előellenőrzéshez és
 * a felülethez. Fail-closed: ismeretlen vagy hiányzó állapot sosem ad írási jogot.
 *
 * Clean-room: nem használ régi VédettMunka logikát vagy állapotneveket.
 */

export const VK_EMPLOYER_STATUSES = ['pending', 'approved', 'rejected', 'suspended'] as const
export type VkEmployerStatus = (typeof VK_EMPLOYER_STATUSES)[number]

/** Adminisztrátor által beállítható célállapotok. */
export const VK_ADMIN_TARGET_STATUSES = ['approved', 'rejected', 'suspended'] as const
export type VkAdminTargetStatus = (typeof VK_ADMIN_TARGET_STATUSES)[number]

/** Az indoklás minimális hossza elutasításnál és felfüggesztésnél (DB-vel egyező). */
export const VK_MIN_STATUS_REASON_LENGTH = 10
export const VK_MAX_STATUS_REASON_LENGTH = 1000

/** Megengedett adminisztrátori átmenetek (DB: vk_admin_set_employer_status). */
const ADMIN_TRANSITIONS: Readonly<Record<VkEmployerStatus, readonly VkAdminTargetStatus[]>> = {
  pending: ['approved', 'rejected'],
  approved: ['suspended'],
  suspended: ['approved'],
  rejected: [],
}

export function isVkEmployerStatus(value: unknown): value is VkEmployerStatus {
  return typeof value === 'string' && (VK_EMPLOYER_STATUSES as readonly string[]).includes(value)
}

/** Fail-closed: csak a pontosan 'approved' állapot ad írási jogot. */
export function isEmployerApproved(employer: { status?: unknown } | null | undefined): boolean {
  return !!employer && employer.status === 'approved'
}

export function allowedAdminTransitions(from: unknown): readonly VkAdminTargetStatus[] {
  return isVkEmployerStatus(from) ? ADMIN_TRANSITIONS[from] : []
}

export function isAllowedAdminTransition(from: unknown, to: unknown): boolean {
  return allowedAdminTransitions(from).some(s => s === to)
}

export function statusRequiresReason(to: unknown): boolean {
  return to === 'rejected' || to === 'suspended'
}

export type AdminDecisionCheck =
  | { ok: true }
  | { ok: false; code: 'invalid_status' | 'invalid_transition' | 'reason_required' | 'reason_too_long' | 'self_review_forbidden' }

/**
 * Az adminisztrátori döntés előellenőrzése (a DB-függvény ugyanezt kényszeríti ki).
 */
export function checkAdminDecision(input: {
  fromStatus: unknown
  toStatus: unknown
  reason: string | null | undefined
  actorUserId: string
  ownerUserId: string
}): AdminDecisionCheck {
  if (!(VK_ADMIN_TARGET_STATUSES as readonly unknown[]).includes(input.toStatus)) {
    return { ok: false, code: 'invalid_status' }
  }
  if (input.actorUserId === input.ownerUserId) return { ok: false, code: 'self_review_forbidden' }
  if (!isAllowedAdminTransition(input.fromStatus, input.toStatus)) {
    return { ok: false, code: 'invalid_transition' }
  }
  const reason = (input.reason ?? '').trim()
  if (reason.length > VK_MAX_STATUS_REASON_LENGTH) return { ok: false, code: 'reason_too_long' }
  if (statusRequiresReason(input.toStatus) && reason.length < VK_MIN_STATUS_REASON_LENGTH) {
    return { ok: false, code: 'reason_required' }
  }
  return { ok: true }
}

const STATUS_LABEL_HU: Record<VkEmployerStatus, string> = {
  pending: 'Jóváhagyásra vár',
  approved: 'Jóváhagyott',
  rejected: 'Elutasított',
  suspended: 'Felfüggesztett',
}

export function employerStatusLabelHu(status: unknown): string {
  return isVkEmployerStatus(status) ? STATUS_LABEL_HU[status] : 'Ismeretlen állapot'
}

const RPC_ERROR_HU: Record<string, string> = {
  not_authenticated: 'Nincs bejelentkezett felhasználó.',
  not_admin: 'Ehhez a művelethez adminisztrátori jogosultság szükséges.',
  invalid_status: 'Érvénytelen célállapot.',
  invalid_transition: 'Ebből az állapotból ez a döntés nem hozható meg.',
  reason_required: `Elutasításhoz és felfüggesztéshez legalább ${VK_MIN_STATUS_REASON_LENGTH} karakteres indoklás szükséges.`,
  reason_too_long: 'Az indoklás túl hosszú.',
  self_review_forbidden: 'Saját munkáltatói fiókról nem dönthetsz.',
  employer_not_found: 'A munkáltatói fiók nem található.',
}

/** Supabase/PostgREST hibaüzenetből felhasználóbarát magyar szöveg; ismeretlen esetben általános hiba. */
export function mapEmployerRpcError(message: string | null | undefined): string {
  const m = message ?? ''
  for (const key of Object.keys(RPC_ERROR_HU)) {
    if (m.includes(key)) return RPC_ERROR_HU[key]
  }
  return 'A művelet nem sikerült. Próbáld újra később.'
}
