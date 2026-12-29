/**
 * Védett Karrier – F12: szervezeti profil módosításainak lekérése (server-only, felhasználói munkamenet + RLS).
 * A tulajdonos csak a saját munkáltatójáét, az admin mindet látja (vk_employer_profile_* RLS); service_role nincs.
 */
import { createClient } from '../../supabase/server'

export interface ProfileRequestRow {
  id: string
  employer_id: string
  previous_organization_name: string
  previous_website_url: string | null
  proposed_organization_name: string
  proposed_website_url: string | null
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn'
  decision_reason: string | null
  decided_at: string | null
  created_at: string
}
export interface ProfileEventRow {
  id: number
  employer_id: string
  request_id: string | null
  actor_kind: 'owner' | 'admin'
  event: string
  changed_fields: string[]
  old_values: Record<string, string | null>
  new_values: Record<string, string | null>
  reason: string | null
  created_at: string
}

const REQ_COLS = 'id, employer_id, previous_organization_name, previous_website_url, proposed_organization_name, proposed_website_url, status, decision_reason, decided_at, created_at'

export async function getPendingProfileRequest(employerId: string): Promise<ProfileRequestRow | null> {
  const supabase = await createClient()
  const { data } = await supabase.from('vk_employer_profile_requests').select(REQ_COLS).eq('employer_id', employerId).eq('status', 'pending').maybeSingle()
  return (data as ProfileRequestRow | null) ?? null
}

export async function getProfileEvents(employerId: string, limit = 50): Promise<ProfileEventRow[]> {
  const supabase = await createClient()
  const { data } = await supabase.from('vk_employer_profile_events')
    .select('id, employer_id, request_id, actor_kind, event, changed_fields, old_values, new_values, reason, created_at')
    .eq('employer_id', employerId).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit)
  return (data ?? []) as ProfileEventRow[]
}

export interface AdminProfileRequestRow extends ProfileRequestRow { vk_employers: { organization_name: string; owner_user_id: string; status: string } | null }
/** Admin: függő ellenőrzési kérelmek (RLS: nem adminnak üres). */
export async function listPendingProfileRequestsForAdmin(): Promise<AdminProfileRequestRow[]> {
  const supabase = await createClient()
  const { data } = await supabase.from('vk_employer_profile_requests')
    .select(`${REQ_COLS}, vk_employers!inner(organization_name, owner_user_id, status)`)
    .eq('status', 'pending').order('created_at', { ascending: true }).limit(200)
  return (data ?? []) as unknown as AdminProfileRequestRow[]
}
