/**
 * Védett Karrier – Career Discovery data assembly (Sprint 3 → F17 Karrieriránytű 2.0)
 *
 * user_skills, career_interests, career_profiles(+dimensions): csak a felhasználóé
 * (tulajdonosi RLS + RESTRICTIVE hozzájárulási kapu). job_families, skills, job_family_env_profile,
 * job_family_skills: nyilvános referenciaadat.
 *
 * Teljesítmény (F17): minden lekérdezés EGY párhuzamos kötegben fut; a profil és a dimenziók egyetlen beágyazott
 * PostgREST-kérésben jönnek (korábban két egymás utáni kérés). A kérésen belüli ismétlést React cache() szünteti meg
 * (pl. a Karrieriránytű főoldala és az összehasonlítás ugyanazt az összeállítást használja). Az RLS változatlanul
 * érvényes: nincs service role, nincs SECURITY DEFINER megkerülés.
 */
import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'
import { VKMM_SUB_DIMENSIONS } from '../seed/vkmm-seed'
import { compareFamilyEnvironment } from './family-env'
import { buildFamilySkillSets, type DiscoveryInput } from './engine'
import type { FamilyEnvEntry, JobFamilyRow, SkillRow, UserSkillRow, CareerInterestRow } from '../types/discovery'
import type { SavedDimensionRow } from '../profile/types'

const APPROVED_SKILL_STATUSES = ['internally_reviewed', 'expert_validated']

const DIMENSION_COLUMNS = 'sub_dimension_code, importance_level, is_unknown, unknown_reason, preferred_max_value, acceptable_max_value, ' +
  'preferred_min_value, acceptable_min_value, preferred_categories_json, acceptable_categories_json, preferred_boolean, ' +
  'acceptable_boolean_json, preferred_min_frequency, preferred_max_frequency, acceptable_min_frequency, acceptable_max_frequency'

const arr = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : [])

export function normalizeFamilyRow(row: Record<string, unknown>): JobFamilyRow {
  return {
    ...(row as unknown as JobFamilyRow),
    typical_tasks_json: arr(row.typical_tasks_json),
    core_skills_json: arr(row.core_skills_json),
    trainable_skills_json: arr(row.trainable_skills_json),
    example_roles_json: arr(row.example_roles_json),
    growth_paths_json: arr(row.growth_paths_json),
  }
}

export interface CompassData {
  input: DiscoveryInput
  skills: SkillRow[]
  savedRows: SavedDimensionRow[]
  hasProfile: boolean
}

/** A Karrieriránytű teljes adatösszeállítása egyetlen párhuzamos kötegben (kérésen belül deduplikálva). */
export const loadCompassData = cache(async (userId: string): Promise<CompassData> => {
  const supabase = await createClient()
  const [famRes, skillRefRes, userSkillRes, interestRes, profileRes, envRes, jfsRes] = await Promise.all([
    supabase.from('job_families').select('*').eq('is_active', true).order('display_order'),
    supabase.from('skills').select('*').eq('is_active', true).order('display_order'),
    supabase.from('user_skills')
      .select('id, user_id, skill_id, proficiency, is_confident, enjoys_it, experience_years, acquisition_note, skills!inner(code, name_hu, category)')
      .eq('user_id', userId),
    supabase.from('career_interests')
      .select('id, user_id, job_family_id, interest_level, has_experience, job_families!inner(slug)')
      .eq('user_id', userId),
    supabase.from('career_profiles').select(`id, career_profile_dimensions(${DIMENSION_COLUMNS})`)
      .eq('user_id', userId).eq('is_active', true).maybeSingle(),
    supabase.from('job_family_env_profile').select('job_family_id, profile_entries'),
    supabase.from('job_family_skills').select('relevance, job_families!inner(slug), skills!inner(code)')
      .in('validation_status', APPROVED_SKILL_STATUSES),
  ])

  const families = (famRes.data ?? []).map(r => normalizeFamilyRow(r as Record<string, unknown>))
  const skills = (skillRefRes.data ?? []) as SkillRow[]
  type UserSkillDb = Omit<UserSkillRow, 'skill_code' | 'skill_name_hu' | 'skill_category'> & { skills: { code: string; name_hu: string; category: UserSkillRow['skill_category'] } }
  const userSkills: UserSkillRow[] = ((userSkillRes.data ?? []) as unknown as UserSkillDb[]).map(({ skills: s, ...row }) => ({
    ...row, skill_code: s.code, skill_name_hu: s.name_hu, skill_category: s.category,
  }))
  type InterestDb = Omit<CareerInterestRow, 'job_family_slug'> & { job_families: { slug: string } }
  const careerInterests: CareerInterestRow[] = ((interestRes.data ?? []) as unknown as InterestDb[]).map(({ job_families: f, ...row }) => ({
    ...row, job_family_slug: f.slug,
  }))
  const profile = profileRes.data as { id: string; career_profile_dimensions: Omit<SavedDimensionRow, 'user_note'>[] } | null
  const savedRows: SavedDimensionRow[] = (profile?.career_profile_dimensions ?? []).map(r => ({ ...r, unknown_reason: r.unknown_reason ?? null, user_note: null }))

  const envByFamilyId = new Map<string, FamilyEnvEntry[]>()
  for (const p of (envRes.data ?? []) as { job_family_id: string; profile_entries: unknown }[]) {
    envByFamilyId.set(p.job_family_id, Array.isArray(p.profile_entries) ? (p.profile_entries as FamilyEnvEntry[]) : [])
  }
  const familyEnvComparisons: NonNullable<DiscoveryInput['familyEnvComparisons']> = {}
  for (const family of families) {
    const entries = envByFamilyId.get(family.id)
    // Nincs profil vagy nincs felhasználói preferencia → nincs összevetés (nem 0, nem egyezés)
    if (!entries?.length || savedRows.length === 0) continue
    const { results: _r, ...summary } = compareFamilyEnvironment(savedRows, entries, VKMM_SUB_DIMENSIONS)
    familyEnvComparisons[family.slug] = summary
  }
  const familySkillSets = buildFamilySkillSets((jfsRes.data ?? []) as unknown as Parameters<typeof buildFamilySkillSets>[0])

  return {
    input: { families, userSkills, careerInterests, familyEnvComparisons, familySkillSets },
    skills, savedRows, hasProfile: !!profile,
  }
})

/** Visszafelé kompatibilis belépési pont (Sprint 3 API). */
export async function assembleDiscoveryInput(userId: string): Promise<DiscoveryInput> {
  return (await loadCompassData(userId)).input
}
