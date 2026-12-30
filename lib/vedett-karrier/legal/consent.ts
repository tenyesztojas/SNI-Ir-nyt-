/**
 * F5 – szerveroldali hozzájárulási kapu (a valódi védelem az adatbázis RESTRICTIVE RLS-e, ez a felületi réteg).
 */
import { cache } from 'react'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { isKarrierOwnDataAccessOpen, isKarrierPersonalOpen } from './gate'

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

/**
 * Érvényes személyre szabási hozzájárulás (fail-closed). A vk_personalization_active a belépési feltételeket
 * (vk__access_ok) is magában foglalja, ezért egyetlen RPC elég. Kérésen belül React cache()-sel deduplikálva
 * (layout + page + metadata ugyanazt a választ kapja; kérések között NINCS gyorsítótár).
 */
export const isKarrierPersonalizationActive = cache(async (userId: string): Promise<boolean> => {
  if (!isKarrierPersonalOpen()) return false
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_personalization_active', { p_user: userId })
  return !error && data === true
})

/** Személyre szabott oldal elején: hozzájárulás nélkül a hozzájárulási oldalra irányít (fail-closed). */
export async function requireKarrierPersonalization(userId: string, next: string): Promise<void> {
  if (!(await isKarrierPersonalizationActive(userId))) redirect(`/vedett-karrier/hozzajarulas?next=${encodeURIComponent(next)}`)
}

/**
 * F39 – vészhelyzeti módban (EMERGENCY_RESTRICTED) a személyes funkciók zártak, de a jogosult a meglévő adatait
 * továbbra is kezelheti (hozzájárulás visszavonása = törlés). Csak akkor true, ha az own_data_access képesség nyitott
 * ÉS a DB szerint van élő személyre szabás (a DB az RLS-ben ugyanígy dönt).
 */
export async function hasKarrierOwnDataToManage(userId: string): Promise<boolean> {
  if (!isKarrierOwnDataAccessOpen()) return false
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_personalization_active', { p_user: userId })
  return !error && data === true
}
