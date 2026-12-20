/**
 * F5 – szerveroldali hozzájárulási kapu (a valódi védelem az adatbázis RESTRICTIVE RLS-e, ez a felületi réteg).
 */
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { isKarrierPersonalOpen } from './gate'

export interface KarrierConsentStatus { open: boolean; access: boolean; personalization: boolean }

export async function getKarrierConsentStatus(userId: string): Promise<KarrierConsentStatus> {
  if (!isKarrierPersonalOpen()) return { open: false, access: false, personalization: false }
  const supabase = await createClient()
  const [a, p] = await Promise.all([
    supabase.rpc('vk_karrier_access_ok', { p_user: userId }),
    supabase.rpc('vk_personalization_active', { p_user: userId }),
  ])
  return { open: true, access: a.data === true, personalization: p.data === true }
}

/** Személyre szabott oldal elején: hozzájárulás nélkül a hozzájárulási oldalra irányít (fail-closed). */
export async function requireKarrierPersonalization(userId: string, next: string): Promise<void> {
  const s = await getKarrierConsentStatus(userId)
  if (!s.personalization) redirect(`/vedett-karrier/hozzajarulas?next=${encodeURIComponent(next)}`)
}
