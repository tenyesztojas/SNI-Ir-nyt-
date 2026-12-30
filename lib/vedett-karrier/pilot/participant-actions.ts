'use server'
/**
 * Védett Karrier – F13 pilot résztvevői műveletek (Server Action).
 * Kapu: a személyes funkciók zárt kapuja (isKarrierPersonalOpen – productionben mindig zárt) ÉS bejelentkezés.
 * A DB a végső döntéshozó: vk_pilot_redeem (aktív pilot, lejárat, egyszeri használat, limit, zárolás),
 * vk_pilot_feedback_guard (csak aktív pilot aktív résztvevője; szerző = auth.uid(); gyakoriságkorlát), vk_pilot_leave.
 * A pilot-tagság semmilyen további jogot nem ad (jogi és munkáltatói kapuk változatlanok).
 */
import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { createClient } from '../../supabase/server'
import { isKarrierPersonalOpen, isKarrierPilotOpen, KARRIER_PERSONAL_CLOSED_MESSAGE } from '../legal/gate'
import { BugReportSchema, FeedbackSchema, RedeemSchema, mapPilotError } from './model'

type Result = { ok: true; message: string } | { ok: false; error: string }
const PATH = '/vedett-karrier/pilot'

async function authed() {
  if (!isKarrierPersonalOpen() || !isKarrierPilotOpen()) return { error: KARRIER_PERSONAL_CLOSED_MESSAGE } as const
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'A művelethez be kell jelentkezned.' } as const
  return { supabase, user } as const
}

export async function redeemPilotInvitation(raw: unknown): Promise<Result> {
  const a = await authed(); if ('error' in a) return { ok: false, error: a.error as string }
  const p = RedeemSchema.safeParse(raw)
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Érvénytelen meghívókód.' }
  const { error } = await a.supabase.rpc('vk_pilot_redeem', { p_token: p.data.token.toLowerCase() })
  if (error) return { ok: false, error: mapPilotError(error.message) }
  revalidatePath(PATH)
  return { ok: true, message: 'Sikeresen csatlakoztál a pilothoz.' }
}

export async function sendPilotFeedback(raw: unknown): Promise<Result> {
  const a = await authed(); if ('error' in a) return { ok: false, error: a.error as string }
  const p = FeedbackSchema.safeParse(raw)
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Érvénytelen visszajelzés.' }
  const { error } = await a.supabase.from('vk_pilot_feedback').insert({
    program_id: p.data.programId, page_key: p.data.pageKey, kind: 'feedback',
    rating: p.data.rating ?? null, difficulty: p.data.difficulty ?? null, comment: p.data.comment || null,
  })
  if (error) return { ok: false, error: mapPilotError(error.message) }
  return { ok: true, message: 'Köszönjük a visszajelzést!' }
}

export async function sendPilotBugReport(raw: unknown): Promise<Result> {
  const a = await authed(); if ('error' in a) return { ok: false, error: a.error as string }
  const p = BugReportSchema.safeParse(raw)
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Érvénytelen hibajelzés.' }
  const { error } = await a.supabase.from('vk_pilot_feedback').insert({
    program_id: p.data.programId, page_key: p.data.pageKey, kind: 'bug',
    bug_category: p.data.category, severity: p.data.severity, comment: p.data.comment || null,
  })
  if (error) return { ok: false, error: mapPilotError(error.message) }
  return { ok: true, message: 'Köszönjük, a hibajelzést rögzítettük.' }
}

export async function leavePilot(raw: unknown): Promise<Result> {
  const a = await authed(); if ('error' in a) return { ok: false, error: a.error as string }
  const p = z.object({ programId: z.string().uuid() }).strict().safeParse(raw)
  if (!p.success) return { ok: false, error: 'Érvénytelen kérés.' }
  const { error } = await a.supabase.rpc('vk_pilot_leave', { p_program: p.data.programId })
  if (error) return { ok: false, error: mapPilotError(error.message) }
  revalidatePath(PATH)
  return { ok: true, message: 'Kiléptél a pilotból. A visszajelzéseidet töröltük.' }
}
