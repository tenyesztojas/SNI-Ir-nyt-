/**
 * Védett Karrier – W4/F35: a munkáltató saját elemeinek moderációs adatai (szerveroldali olvasás a munkamenettel).
 * Csak a tulajdonos látja (RLS: vk_mod_holds_owner_read, vk_mod_review_owner_read, vk_mod_events_owner_read).
 * Az admin személye nem olvasható ki (az előzmény csak a szerepet tárolja).
 */
import { createClient } from '../../supabase/server'
import type { OpportunityModeration } from './opportunity-lifecycle'

export type ModerationKind = 'job_role' | 'opportunity'

export interface ModerationEventRow { id: number; event: string; actor_role: string; reason: string | null; created_at: string }

/** Moderációs állapot elemenként (a nem szereplő azonosító = nincs zárolás, nincs kérelem). */
export async function getModerationStates(kind: ModerationKind, ids: string[]): Promise<Map<string, OpportunityModeration>> {
  const out = new Map<string, OpportunityModeration>()
  if (ids.length === 0) return out
  const supabase = await createClient()
  const [holds, reqs] = await Promise.all([
    supabase.from('vk_admin_moderation_holds').select('target_id, reason').eq('target_kind', kind).in('target_id', ids),
    supabase.from('vk_moderation_review_requests').select('target_id, requested_at').eq('target_kind', kind).in('target_id', ids),
  ])
  // fail-closed: olvasási hiba esetén nem mutatjuk közzétehetőnek (a DB-trigger amúgy is véd)
  if (holds.error) throw new Error(`getModerationStates(holds): ${holds.error.message}`)
  if (reqs.error) throw new Error(`getModerationStates(requests): ${reqs.error.message}`)
  const reqMap = new Map((reqs.data ?? []).map(r => [r.target_id as string, r.requested_at as string]))
  for (const h of holds.data ?? []) out.set(h.target_id as string, { holdReason: h.reason as string, reviewRequestedAt: reqMap.get(h.target_id as string) ?? null })
  return out
}

export async function getModerationState(kind: ModerationKind, id: string): Promise<OpportunityModeration | null> {
  return (await getModerationStates(kind, [id])).get(id) ?? null
}

export async function getModerationHistory(kind: ModerationKind, id: string, limit = 20): Promise<ModerationEventRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('vk_moderation_events').select('id, event, actor_role, reason, created_at')
    .eq('target_kind', kind).eq('target_id', id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit)
  if (error) throw new Error(`getModerationHistory: ${error.message}`)
  return (data ?? []) as ModerationEventRow[]
}
