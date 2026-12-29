'use server'
/**
 * Védett Karrier – F12: szervezeti profil szerkesztése (Server Actions)
 *
 * Sorrend: 1. auth  2. strict validáció (státusz/tulajdonos/admin-mező nem küldhető)  3. RPC a felhasználó nevében
 * (vk_employer_update_profile / vk_employer_withdraw_profile_request / vk_admin_review_employer_profile_request).
 * A jogosultságot, a státuszt (felfüggesztett nem szerkeszthet), a jelentős módosítás adminisztrátori ellenőrzését és a
 * naplózást az adatbázis kényszeríti ki. Nincs service_role.
 */
import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { createClient } from '../../supabase/server'
import { isCurrentUserAdmin } from '../admin/employers'
import { parseEmployerProfile, mapProfileRpcError, PROFILE_MIN_REJECT_REASON } from './profile'

export type ProfileActionResult =
  | { ok: true; contactUpdated: boolean; reviewRequested: boolean; reviewWithdrawn: boolean }
  | { ok: false; error: string }

export async function updateVkEmployerProfile(raw: unknown): Promise<ProfileActionResult> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: mapProfileRpcError('not_authenticated') }
  const parsed = parseEmployerProfile(raw)
  if (!parsed.ok) return parsed
  const { data, error } = await supabase.rpc('vk_employer_update_profile', {
    p_organization_name: parsed.data.organization_name,
    p_contact_email: parsed.data.contact_email,
    p_website_url: parsed.data.website_url,
  })
  if (error) return { ok: false, error: mapProfileRpcError(error.message) }
  const r = (data ?? {}) as { contact_updated?: boolean; review_requested?: boolean; review_withdrawn?: boolean }
  revalidatePath('/vedett-karrier/munkaltato')
  revalidatePath('/vedett-karrier/munkaltato/profil')
  return { ok: true, contactUpdated: !!r.contact_updated, reviewRequested: !!r.review_requested, reviewWithdrawn: !!r.review_withdrawn }
}

export async function withdrawVkEmployerProfileRequest(): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: mapProfileRpcError('not_authenticated') }
  const { error } = await supabase.rpc('vk_employer_withdraw_profile_request')
  if (error) return { ok: false, error: mapProfileRpcError(error.message) }
  revalidatePath('/vedett-karrier/munkaltato')
  revalidatePath('/vedett-karrier/munkaltato/profil')
  return { ok: true }
}

const ReviewSchema = z.object({
  requestId: z.string().guid(),
  approve: z.boolean(),
  reason: z.string().max(1000).optional(),
}).strict()

export async function adminReviewVkEmployerProfileRequest(raw: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const { userId, isAdmin } = await isCurrentUserAdmin()
  if (!userId) return { ok: false, error: mapProfileRpcError('not_authenticated') }
  if (!isAdmin) return { ok: false, error: mapProfileRpcError('not_admin') }
  const parsed = ReviewSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: 'Érvénytelen kérés.' }
  const reason = parsed.data.reason?.trim() || undefined
  if (!parsed.data.approve && (reason?.length ?? 0) < PROFILE_MIN_REJECT_REASON) return { ok: false, error: mapProfileRpcError('reason_required') }
  const supabase = await createClient()
  const { error } = await supabase.rpc('vk_admin_review_employer_profile_request', {
    p_request_id: parsed.data.requestId, p_approve: parsed.data.approve, p_reason: reason ?? null,
  })
  if (error) return { ok: false, error: mapProfileRpcError(error.message) }
  revalidatePath('/admin/vedett-karrier/munkaltatok')
  return { ok: true }
}
