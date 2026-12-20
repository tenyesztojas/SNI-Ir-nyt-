'use server'
/**
 * Védett Karrier – munkáltatói adminisztráció (Server Actions)
 * F1 – önálló VK-adminisztráció
 *
 * Sorrend: 1. auth  2. admin-ellenőrzés  3. validáció  4. szabály-előellenőrzés
 * 5. vk_admin_set_employer_status() RPC – a DB újra ellenőrzi az admin jogot,
 *    az átmenetet, az indoklást, tiltja a saját fiókról döntést, és auditnaplót ír.
 * Nincs service_role: a döntés a bejelentkezett admin nevében, naplózottan történik.
 */

import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { createClient } from '../../supabase/server'
import { isCurrentUserAdmin } from './employers'
import {
  VK_ADMIN_TARGET_STATUSES,
  VK_MAX_STATUS_REASON_LENGTH,
  checkAdminDecision,
  mapEmployerRpcError,
} from '../employer/status'

const DecisionSchema = z
  .object({
    employerId: z.string().guid(),
    toStatus: z.enum(VK_ADMIN_TARGET_STATUSES),
    reason: z.string().max(VK_MAX_STATUS_REASON_LENGTH).optional(),
  })
  .strict()

type ActionResult = { ok: true } | { ok: false; error: string }

export async function adminSetVkEmployerStatus(raw: unknown): Promise<ActionResult> {
  const { userId, isAdmin } = await isCurrentUserAdmin()
  if (!userId) return { ok: false, error: mapEmployerRpcError('not_authenticated') }
  if (!isAdmin) return { ok: false, error: mapEmployerRpcError('not_admin') }

  const parsed = DecisionSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: 'Érvénytelen kérés.' }

  const supabase = await createClient()
  const { data: current, error: readError } = await supabase
    .from('vk_employers')
    .select('id, owner_user_id, status')
    .eq('id', parsed.data.employerId)
    .maybeSingle()
  if (readError || !current) return { ok: false, error: mapEmployerRpcError('employer_not_found') }

  const check = checkAdminDecision({
    fromStatus: current.status,
    toStatus: parsed.data.toStatus,
    reason: parsed.data.reason,
    actorUserId: userId,
    ownerUserId: current.owner_user_id,
  })
  if (!check.ok) return { ok: false, error: mapEmployerRpcError(check.code) }

  const { error } = await supabase.rpc('vk_admin_set_employer_status', {
    p_employer_id: parsed.data.employerId,
    p_new_status: parsed.data.toStatus,
    p_reason: parsed.data.reason?.trim() || null,
  })
  if (error) return { ok: false, error: mapEmployerRpcError(error.message) }

  revalidatePath('/admin/vedett-karrier/munkaltatok')
  return { ok: true }
}
