/**
 * Védett Karrier – Career Discovery data assembly
 * Sprint 3
 *
 * Assembles DiscoveryInput from DB for a given user.
 * user_skills and career_interests: user-only (RLS enforced).
 * job_families and job_family_env_profile: public reference data.
 */

import { createClient } from '@/lib/supabase/server'
import { getAllJobFamilies } from '../families/data'
import { loadUserSkills } from '../skills/data'
import { loadCareerInterests } from '../interests/data'
import { loadSavedDimensions } from '../profile/data'
import { VKMM_SUB_DIMENSIONS } from '../seed/vkmm-seed'
import { compareFamilyEnvironment } from './family-env'
import { buildFamilySkillSets, type DiscoveryInput } from './engine'
import type { FamilyEnvEntry } from '../types/discovery'

const APPROVED_SKILL_STATUSES = ['internally_reviewed', 'expert_validated']

/** Assembles all discovery input for a user (valódi VKMM-összevetés, egyetlen képességforrás). */
export async function assembleDiscoveryInput(userId: string): Promise<DiscoveryInput> {
  const supabase = await createClient()
  const [families, userSkills, careerInterests, profileRes, envRes, skillRes] = await Promise.all([
    getAllJobFamilies(),
    loadUserSkills(userId),
    loadCareerInterests(userId),
    supabase.from('career_profiles').select('id').eq('user_id', userId).eq('is_active', true).maybeSingle(),
    supabase.from('job_family_env_profile').select('job_family_id, profile_entries'),
    supabase.from('job_family_skills').select('relevance, job_families!inner(slug), skills!inner(code)')
      .in('validation_status', APPROVED_SKILL_STATUSES),
  ])

  const savedRows = profileRes.data?.id ? await loadSavedDimensions(profileRes.data.id) : []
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

  const familySkillSets = buildFamilySkillSets((skillRes.data ?? []) as unknown as Parameters<typeof buildFamilySkillSets>[0])
  return { families, userSkills, careerInterests, familyEnvComparisons, familySkillSets }
}
