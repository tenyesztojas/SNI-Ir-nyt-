'use server'
/**
 * Védett Karrier – F13/F20 kritikus adminműveletek (Server Action, egyetlen ellenőrzött belépési pont).
 *
 * Sorrend: 1. auth  2. admin-ellenőrzés (profiles.role)  3. szigorú séma-validáció  4. RPC a bejelentkezett admin
 * nevében (service_role NINCS) – a DB újra ellenőrzi az admin jogot (is_admin), zárol (FOR UPDATE), verziót ellenőriz,
 * idempotens, és trigger/függvény írja az auditnaplót. A nyers DB-hibaüzenet nem jut ki: magyar üzenetre képezzük le.
 * A Next.js Server Action a saját eredet-ellenőrzésével (Origin/Host) véd a cross-site hívás ellen.
 */
import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { createClient } from '../../supabase/server'
import { isCurrentUserAdmin } from './employers'
import { EXPERT_COMPETENCES, MIN_MODERATION_REASON, MODERATION_TARGETS, mapAdminError } from './model'
import { PILOT_ROLES, PILOT_TARGET_STATUSES, PilotCreateSchema, PilotUpdateSchema, dayBoundsUtc, mapPilotError } from '../pilot/model'
import { PILOT_BOUNDS } from '../pilot/config'
import { LAUNCH_MODES, LAUNCH_MODE_HU, LAUNCH_MODE_REASON_MAX, LAUNCH_MODE_REASON_MIN } from '../gates/launch-gate.ts'

const uuid = z.string().uuid()
const Request = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pilot_create'), input: z.unknown() }).strict(),
  z.object({ kind: z.literal('pilot_update'), input: z.unknown() }).strict(),
  z.object({ kind: z.literal('pilot_status'), programId: uuid, status: z.enum(PILOT_TARGET_STATUSES), expectedVersion: z.number().int().min(1), note: z.string().max(500).optional() }).strict(),
  z.object({ kind: z.literal('pilot_invite'), programId: uuid, role: z.enum(PILOT_ROLES), ttlDays: z.number().int().min(PILOT_BOUNDS.invitationTtlDays.min).max(PILOT_BOUNDS.invitationTtlDays.max) }).strict(),
  z.object({ kind: z.literal('pilot_revoke'), programId: uuid, invitationId: uuid }).strict(),
  z.object({ kind: z.literal('pilot_remove'), programId: uuid, pseudonym: z.string().regex(/^R-[0-9a-f]{10}$/) }).strict(),
  z.object({ kind: z.literal('moderation_hold'), target: z.enum(MODERATION_TARGETS), targetId: uuid, reason: z.string().trim().min(MIN_MODERATION_REASON).max(1000) }).strict(),
  z.object({ kind: z.literal('moderation_release'), target: z.enum(MODERATION_TARGETS), targetId: uuid }).strict(),
  z.object({ kind: z.literal('moderation_return'), target: z.enum(MODERATION_TARGETS), targetId: uuid, reason: z.string().trim().min(MIN_MODERATION_REASON).max(1000) }).strict(),
  z.object({ kind: z.literal('expert_grant'), email: z.string().trim().email().max(320), competences: z.array(z.enum(EXPERT_COMPETENCES)).min(1).max(5), note: z.string().trim().max(500).optional() }).strict(),
  z.object({ kind: z.literal('expert_active'), userId: uuid, active: z.boolean() }).strict(),
  z.object({ kind: z.literal('launch_mode'), mode: z.enum(LAUNCH_MODES), reason: z.string().trim().min(LAUNCH_MODE_REASON_MIN).max(LAUNCH_MODE_REASON_MAX) }).strict(),
  z.object({ kind: z.literal('report_resolve'), reportId: uuid, status: z.enum(['dismissed', 'actioned']), note: z.string().trim().max(500).optional() }).strict(),
])
export type VkAdminRequest = z.infer<typeof Request>
export type VkAdminResult = { ok: true; changed: boolean; message?: string; id?: string; token?: string } | { ok: false; error: string }

const BASE = '/admin/vedett-karrier'
const firstIssue = (e: z.ZodError) => e.issues[0]?.message || 'Érvénytelen kérés.'

export async function vkAdminAction(raw: unknown): Promise<VkAdminResult> {
  const { userId, isAdmin } = await isCurrentUserAdmin()
  if (!userId) return { ok: false, error: 'A művelethez be kell jelentkezned.' }
  if (!isAdmin) return { ok: false, error: 'Nincs jogosultságod ehhez a művelethez.' }
  const parsed = Request.safeParse(raw)
  if (!parsed.success) return { ok: false, error: 'Érvénytelen kérés.' }
  const req = parsed.data
  const supabase = await createClient()

  switch (req.kind) {
    case 'pilot_create': {
      const p = PilotCreateSchema.safeParse(req.input)
      if (!p.success) return { ok: false, error: firstIssue(p.error) }
      const { startsAt, endsAt } = dayBoundsUtc(p.data.startsOn, p.data.endsOn)
      const { data, error } = await supabase.rpc('vk_pilot_admin_create', {
        p_code: p.data.code, p_title: p.data.title, p_starts_at: startsAt, p_ends_at: endsAt,
        p_max_participants: p.data.maxParticipants, p_max_employers: p.data.maxEmployers, p_retention_days: p.data.retentionDays,
      })
      if (error) return { ok: false, error: mapPilotError(error.message) }
      revalidatePath(`${BASE}/pilotok`)
      return { ok: true, changed: true, id: String(data), message: 'A pilot piszkozatként létrejött.' }
    }
    case 'pilot_update': {
      const p = PilotUpdateSchema.safeParse(req.input)
      if (!p.success) return { ok: false, error: firstIssue(p.error) }
      const { startsAt, endsAt } = dayBoundsUtc(p.data.startsOn, p.data.endsOn)
      const { error } = await supabase.rpc('vk_pilot_admin_update', {
        p_program: p.data.programId, p_expected_version: p.data.expectedVersion, p_title: p.data.title, p_starts_at: startsAt, p_ends_at: endsAt,
        p_max_participants: p.data.maxParticipants, p_max_employers: p.data.maxEmployers, p_retention_days: p.data.retentionDays,
      })
      if (error) return { ok: false, error: mapPilotError(error.message) }
      revalidatePath(`${BASE}/pilotok/${p.data.programId}`)
      return { ok: true, changed: true, message: 'A módosítás mentve.' }
    }
    case 'pilot_status': {
      const { data, error } = await supabase.rpc('vk_pilot_admin_set_status', {
        p_program: req.programId, p_status: req.status, p_expected_version: req.expectedVersion, p_note: req.note?.trim() || null,
      })
      if (error) return { ok: false, error: mapPilotError(error.message) }
      revalidatePath(`${BASE}/pilotok/${req.programId}`); revalidatePath(`${BASE}/pilotok`)
      const changed = !!(data as { changed?: boolean })?.changed
      return { ok: true, changed, message: changed ? 'Az állapot megváltozott.' : 'A pilot már ebben az állapotban volt – nem történt változás.' }
    }
    case 'pilot_invite': {
      const { data, error } = await supabase.rpc('vk_pilot_create_invitation', { p_program: req.programId, p_role: req.role, p_ttl_days: req.ttlDays })
      if (error || typeof data !== 'string') return { ok: false, error: mapPilotError(error?.message) }
      revalidatePath(`${BASE}/pilotok/${req.programId}`)
      return { ok: true, changed: true, token: data, message: 'A meghívó létrejött. A kódot csak most látod – másold ki.' }
    }
    case 'pilot_revoke': {
      const { data, error } = await supabase.rpc('vk_pilot_admin_revoke_invitation', { p_invitation: req.invitationId })
      if (error) return { ok: false, error: mapPilotError(error.message) }
      revalidatePath(`${BASE}/pilotok/${req.programId}`)
      return { ok: true, changed: data === true, message: data === true ? 'A meghívó visszavonva.' : 'A meghívó már vissza volt vonva.' }
    }
    case 'pilot_remove': {
      const { data, error } = await supabase.rpc('vk_pilot_admin_remove_participant', { p_program: req.programId, p_pseudonym: req.pseudonym })
      if (error) return { ok: false, error: mapPilotError(error.message) }
      revalidatePath(`${BASE}/pilotok/${req.programId}`)
      return { ok: true, changed: data === true, message: data === true ? 'A résztvevő eltávolítva.' : 'A résztvevő már korábban kilépett.' }
    }
    case 'moderation_hold': {
      const { data, error } = await supabase.rpc('vk_admin_moderation_hold', { p_kind: req.target, p_target: req.targetId, p_reason: req.reason })
      if (error) return { ok: false, error: mapAdminError(error.message) }
      revalidatePath(`${BASE}/munkakorok`); revalidatePath(`${BASE}/lehetosegek`)
      return { ok: true, changed: data === true, message: data === true ? 'Zárolva; a nyilvános elem piszkozatba került.' : 'Az elem már zárolva volt.' }
    }
    case 'moderation_release': {
      const { data, error } = await supabase.rpc('vk_admin_moderation_release', { p_kind: req.target, p_target: req.targetId })
      if (error) return { ok: false, error: mapAdminError(error.message) }
      revalidatePath(`${BASE}/munkakorok`); revalidatePath(`${BASE}/lehetosegek`)
      return { ok: true, changed: data === true, message: data === true ? 'A zárolás feloldva; a munkáltató újra közzéteheti.' : 'Az elem nem volt zárolva.' }
    }
    case 'moderation_return': {
      const { error } = await supabase.rpc('vk_admin_moderation_return', { p_kind: req.target, p_target: req.targetId, p_reason: req.reason })
      if (error) return { ok: false, error: mapAdminError(error.message) }
      revalidatePath(`${BASE}/munkakorok`); revalidatePath(`${BASE}/lehetosegek`)
      return { ok: true, changed: true, message: 'Visszaküldve javításra; a munkáltató látja az új indoklást.' }
    }
    case 'expert_grant': {
      const { error } = await supabase.rpc('vk_admin_grant_expert', { p_email: req.email, p_competences: req.competences, p_note: req.note || null })
      if (error) return { ok: false, error: mapAdminError(error.message) }
      revalidatePath(`${BASE}/szakertok`)
      return { ok: true, changed: true, message: 'A szakértői szerepkör érvényes.' }
    }
    case 'report_resolve': {
      const { data, error } = await supabase.rpc('vk_admin_resolve_opportunity_report', { p_report: req.reportId, p_status: req.status, p_note: req.note || null })
      if (error) return { ok: false, error: mapAdminError(error.message) }
      revalidatePath(`${BASE}/lehetosegek`)
      return { ok: true, changed: data === true, message: data === true ? 'A bejelentés lezárva.' : 'A bejelentést már korábban lezárták.' }
    }
    case 'expert_active': {
      const { data, error } = await supabase.rpc('vk_admin_set_expert_active', { p_user: req.userId, p_active: req.active })
      if (error) return { ok: false, error: mapAdminError(error.message) }
      revalidatePath(`${BASE}/szakertok`)
      return { ok: true, changed: data === true, message: data === true ? (req.active ? 'Újraaktiválva.' : 'Visszavonva.') : 'Nem történt változás.' }
    }
    case 'launch_mode': {
      // F39: a DB újraellenőrzi (is_admin, ismert mód, indoklás) és auditnaplóba ír; a mód csak szűkíti a vk_settings kapcsolókat
      const { data, error } = await supabase.rpc('vk_admin_set_launch_mode', { p_mode: req.mode, p_reason: req.reason })
      if (error) return { ok: false, error: mapAdminError(error.message) }
      revalidatePath(BASE)
      return { ok: true, changed: true, message: `Az adatbázis-üzemmód: ${LAUNCH_MODE_HU[(data as typeof req.mode) ?? req.mode] ?? req.mode}.` }
    }
  }
}
