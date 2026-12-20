/**
 * Védett Karrier – munkáltatói adminisztráció: adatlekérés (server-only)
 * F1 – önálló VK-adminisztráció
 *
 * Csak admin hívhatja (a hívó oldal és az RLS is ellenőrzi). A felhasználói
 * kliens (anon kulcs + munkamenet) olvas, service_role nélkül: ha a hívó nem admin,
 * az RLS üres eredményt ad (fail-closed).
 * Clean-room: a régi /admin/vedettmunka felületet és employers táblát nem használja.
 */

import { createClient } from '../../supabase/server'
import type { EmployerRow } from '../types/employer'

export interface VkEmployerStatusEvent {
  id: number
  employer_id: string | null
  actor_user_id: string
  actor_kind: 'admin' | 'owner'
  from_status: string
  to_status: string
  reason: string | null
  created_at: string
}

/** Igaz, ha a bejelentkezett felhasználó admin (profiles.role). Hiba esetén hamis. */
export async function isCurrentUserAdmin(): Promise<{ userId: string | null; isAdmin: boolean }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { userId: null, isAdmin: false }
  const { data, error } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle()
  if (error || !data) return { userId: user.id, isAdmin: false }
  return { userId: user.id, isAdmin: data.role === 'admin' }
}

export async function listVkEmployersForAdmin(): Promise<EmployerRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_employers')
    .select('id, owner_user_id, organization_name, contact_email, website_url, status, status_reason, status_changed_at, created_at, updated_at')
    .order('created_at', { ascending: true })
  if (error) throw new Error(`listVkEmployersForAdmin: ${error.message}`)
  return (data ?? []) as EmployerRow[]
}

export async function listVkEmployerStatusEvents(limit = 100): Promise<VkEmployerStatusEvent[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_employer_status_events')
    .select('id, employer_id, actor_user_id, actor_kind, from_status, to_status, reason, created_at')
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 500))
  if (error) throw new Error(`listVkEmployerStatusEvents: ${error.message}`)
  return (data ?? []) as VkEmployerStatusEvent[]
}
