'use server'
/**
 * Védett Karrier – W4/F35: a munkáltató visszaküldött (zárolt) elemét javítás után újra moderációra küldi.
 * Sorrend: auth → saját, jóváhagyott munkáltatói fiók → séma → RPC a munkamenettel (a DB újra ellenőrzi a tulajdont,
 * a jóváhagyást, a zárolás létezését; idempotens). A nyers DB-hiba nem jut ki.
 */
import { z } from 'zod'
import { createClient } from '../../supabase/server'
import { getEmployerByUserId, isEmployerApproved } from './data'
import { MODERATION_REVIEW_NOTE_MAX, mapReviewRpcError } from './opportunity-lifecycle'

const Schema = z.object({
  kind: z.enum(['job_role', 'opportunity']),
  targetId: z.string().uuid(),
  note: z.string().trim().max(MODERATION_REVIEW_NOTE_MAX).optional(),
}).strict()

export async function requestModerationReview(raw: unknown): Promise<{ ok: true; changed: boolean } | { ok: false; error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'A művelethez be kell jelentkezned.' }
  const employer = await getEmployerByUserId(user.id).catch(() => null)
  if (!employer || !isEmployerApproved(employer)) return { ok: false, error: 'Ehhez jóváhagyott munkáltatói fiók szükséges.' }
  const parsed = Schema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: parsed.error.issues.some(i => i.path[0] === 'note') ? `A megjegyzés legfeljebb ${MODERATION_REVIEW_NOTE_MAX} karakter lehet.` : 'Érvénytelen kérés.' }
  const { data, error } = await supabase.rpc('vk_employer_request_moderation_review', {
    p_kind: parsed.data.kind, p_target: parsed.data.targetId, p_note: parsed.data.note || null,
  })
  if (error) return { ok: false, error: mapReviewRpcError(error.message) }
  return { ok: true, changed: data === true }
}
