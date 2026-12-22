/**
 * Védett Karrier – F9 szakértői validáció: szerveroldali adatlekérés a felhasználói munkamenettel (RLS).
 * Nincs service_role: ha a hívó nem szakértő és nem admin, az RLS üres eredményt ad (fail-closed).
 */
import { createClient } from '../../supabase/server'
import type { ValidationItem, CurrentDecision } from './model'

export interface ValidationAccess { userId: string | null; isExpert: boolean; isAdmin: boolean }

export async function getValidationAccess(): Promise<ValidationAccess> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { userId: null, isExpert: false, isAdmin: false }
  const [{ data: ex }, { data: prof }] = await Promise.all([
    supabase.rpc('vk_is_validation_expert'),
    supabase.from('profiles').select('role').eq('id', user.id).maybeSingle(),
  ])
  return { userId: user.id, isExpert: ex === true, isAdmin: prof?.role === 'admin' }
}

export interface BatchRow { id: string; code: string; title_hu: string; dataset_id: string; dataset_version: string; package_sha256: string; status: 'open' | 'closed'; created_at: string }

export async function listBatches(): Promise<BatchRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('vk_validation_batches').select('id, code, title_hu, dataset_id, dataset_version, package_sha256, status, created_at').order('created_at', { ascending: false })
  return error ? [] : (data as BatchRow[])
}

const ITEM_COLS = 'id, item_key, item_type, job_family_slug, sub_dimension_code, skill_code, proposed_value, data_status, provenance_kind, source_id, source_element, source_value, transformation, uncertainty, method_category, notes, row_checksum'

export async function listItems(batchId: string): Promise<ValidationItem[]> {
  const supabase = await createClient()
  const out: ValidationItem[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('vk_validation_items').select(ITEM_COLS).eq('batch_id', batchId).order('item_key').range(from, from + 999)
    if (error || !data?.length) break
    out.push(...(data as ValidationItem[])); if (data.length < 1000) break
  }
  return out
}

/** A bejelentkezett szakértő aktuális (legutóbbi verziójú) döntései a csomagban. */
export async function myCurrentDecisions(batchId: string, userId: string): Promise<Map<string, CurrentDecision>> {
  const supabase = await createClient()
  const m = new Map<string, CurrentDecision>()
  const { data } = await supabase.from('vk_validation_current_decisions')
    .select('item_id, expert_user_id, decision, version, created_at, vk_validation_items!inner(batch_id)')
    .eq('expert_user_id', userId).eq('vk_validation_items.batch_id', batchId)
  for (const d of (data ?? []) as unknown as CurrentDecision[]) m.set(d.item_id, d)
  return m
}

export interface DecisionHistoryRow { decision: string; version: number; rationale: string | null; source_note: string | null; proposed_value: unknown; via_bulk: boolean; created_at: string; expert_user_id: string }

export async function itemHistory(itemId: string): Promise<DecisionHistoryRow[]> {
  const supabase = await createClient()
  const { data } = await supabase.from('vk_validation_decisions')
    .select('decision, version, rationale, source_note, proposed_value, via_bulk, created_at, expert_user_id')
    .eq('item_id', itemId).order('created_at', { ascending: false }).limit(50)
  return (data ?? []) as DecisionHistoryRow[]
}
