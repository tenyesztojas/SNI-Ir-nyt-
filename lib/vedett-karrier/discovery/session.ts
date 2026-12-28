/**
 * Védett Karrier – kérésen belül deduplikált bejelentkezett-felhasználó lekérés (React cache()).
 * A cache() csak EGY szerverkérés renderelésén belül érvényes (layout, page, generateMetadata, komponensek);
 * kérések között nincs megosztott állapot, így a hitelesítés minden kérésnél megtörténik (auth.getUser,
 * a GoTrue ellenőrzi a tokent – nem a sütiben lévő, ellenőrizetlen session).
 */
import { cache } from 'react'
import type { User } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'

export const getCurrentUser = cache(async (): Promise<User | null> => {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return user ?? null
})
