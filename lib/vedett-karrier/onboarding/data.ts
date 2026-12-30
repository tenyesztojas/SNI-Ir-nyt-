/**
 * W2 / F29 – onboarding-haladás betöltése (szerveroldali, a felhasználó saját kliensével, RLS + hozzájárulási kapu alatt;
 * service role nincs). Hozzájárulás nélkül semmilyen személyes tábla nem kerül lekérdezésre.
 * Csak darabszámok és a megválaszolt kérdéskódok jönnek le – a válaszok tartalma nem.
 */
import { createClient } from '@/lib/supabase/server'
import { isKarrierPersonalizationActive } from '@/lib/vedett-karrier/legal/consent'
import { isAnswered } from '@/lib/vedett-karrier/profile/completion'
import { VKMM_SUB_DIMENSIONS } from '@/lib/vedett-karrier/seed/vkmm-seed'
import type { SavedDimensionRow } from '@/lib/vedett-karrier/profile/types'
import { computeOnboardingProgress, type OnboardingProgress } from './progress'

const ACTIVE_SUB_CODES = new Set(VKMM_SUB_DIMENSIONS.filter(s => s.is_active !== false).map(s => s.code))
const ANSWER_COLUMNS = 'sub_dimension_code, is_unknown, preferred_max_value, preferred_min_value, preferred_categories_json, acceptable_categories_json, preferred_boolean, acceptable_boolean_json, preferred_min_frequency, preferred_max_frequency'

export async function loadOnboardingProgress(userId: string): Promise<OnboardingProgress> {
  const consent = await isKarrierPersonalizationActive(userId)
  if (!consent) return computeOnboardingProgress({ consent: false, profileAnswered: 0, profileTotal: ACTIVE_SUB_CODES.size, skillCount: 0, interestCount: 0 })
  const supabase = await createClient()
  const [profRes, skillRes, intRes] = await Promise.all([
    supabase.from('career_profiles').select('id').eq('user_id', userId).eq('is_active', true).limit(1).maybeSingle(),
    supabase.from('user_skills').select('skill_id', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.from('career_interests').select('id', { count: 'exact', head: true }).eq('user_id', userId),
  ])
  let answered = 0
  const profileId = (profRes.data as { id: string } | null)?.id
  if (profileId) {
    const { data } = await supabase.from('career_profile_dimensions').select(ANSWER_COLUMNS).eq('career_profile_id', profileId)
    answered = ((data ?? []) as unknown as SavedDimensionRow[]).filter(r => ACTIVE_SUB_CODES.has(r.sub_dimension_code) && isAnswered(r)).length
  }
  return computeOnboardingProgress({
    consent: true, profileAnswered: answered, profileTotal: ACTIVE_SUB_CODES.size,
    skillCount: skillRes.count ?? 0, interestCount: intRes.count ?? 0,
  })
}
