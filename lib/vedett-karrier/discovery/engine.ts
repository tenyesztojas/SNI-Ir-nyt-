/**
 * Védett Karrier – Career Discovery Engine
 * Sprint 3
 *
 * KRITIKUS:
 * - NEM suitability ranking
 * - NEM fit score
 * - NEM percentage
 * - Nincs score / rank / suitability mező a public output-ban
 * - displayPriorityTuple ephemeral belső logika — nem DB, nem employer
 *
 * Input: user_skills + career_interests + (opcionálisan) career_profile_dimensions
 * Output: 3–5 CareerDiscoveryResult, vagy hasEnoughData=false
 */

import type {
  CareerDiscoveryResult,
  CareerInterestRow,
  DiscoveryOutput,
  DiscoveryReasonCode,
  DisplayPriorityTuple,
  FamilySkillSet,
  JobFamilyRow,
  UserSkillRow,
} from '../types/discovery'

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const MIN_SKILLS_FOR_FAMILY_CANDIDATE = 2
const MIN_OUTPUT = 3
const MAX_OUTPUT = 5
/** Number of signal types needed to consider data "sufficient" */
const MIN_SIGNALS_FOR_SUFFICIENT = 1

// ─────────────────────────────────────────────────────────────────────────────
// Discovery input
// ─────────────────────────────────────────────────────────────────────────────

export interface DiscoveryInput {
  families: JobFamilyRow[]
  userSkills: UserSkillRow[]
  careerInterests: CareerInterestRow[]
  /**
   * Munkakörcsaládonkénti tényleges VKMM-összevetés (family-env.ts). Hiányzó kulcs = nincs adat.
   * Korábban itt a profilbejegyzések SZÁMA állt, ami több adatot jobb egyezésnek mutatott (javítva).
   */
  familyEnvComparisons?: Record<string, CareerDiscoveryResult['envComparison']>
  /** Munkakörcsaládonkénti képességkészlet egyetlen forrásból; hiányzó kulcs → átmeneti core_skills_json */
  familySkillSets?: Record<string, FamilySkillSet>
}

/**
 * Jóváhagyott job_family_skills sorok → családonkénti képességkészlet. Csak azoknál a családoknál
 * jön létre bejegyzés, ahol van jóváhagyott sor; a többinél a motor az átmeneti core_skills_json-t
 * használja (egyetlen forrás családonként – nincs kettős beszámítás). A hiányzó kapcsolat nem jelenti,
 * hogy a képesség szükségtelen.
 */
export function buildFamilySkillSets(
  rows: { relevance: string; job_families: { slug: string } | null; skills: { code: string } | null }[],
): Record<string, FamilySkillSet> {
  const sets: Record<string, FamilySkillSet> = {}
  for (const r of rows) {
    const slug = r.job_families?.slug, code = r.skills?.code
    if (!slug || !code) continue
    const set = (sets[slug] ??= { core: [], trainable: [], source: 'job_family_skills' })
    const list = r.relevance === 'trainable' ? set.trainable : set.core
    if (!list.includes(code)) list.push(code)
  }
  return sets
}

/** Átmeneti forrás: a saját job_families JSON-mezői, ha nincs jóváhagyott job_family_skills sor. */
export function resolveFamilySkills(family: JobFamilyRow, sets?: Record<string, FamilySkillSet>): FamilySkillSet {
  return sets?.[family.slug] ?? { core: family.core_skills_json, trainable: family.trainable_skills_json, source: 'family_json_interim' }
}

// ─────────────────────────────────────────────────────────────────────────────
// Sufficient data check
// ─────────────────────────────────────────────────────────────────────────────

export function hasEnoughDiscoveryData(input: Omit<DiscoveryInput, 'families'>): boolean {
  const hasSkills   = input.userSkills.length >= MIN_SKILLS_FOR_FAMILY_CANDIDATE
  const hasInterest = input.careerInterests.some(
    i => i.interest_level === 'interested' || i.interest_level === 'strong'
  )
  return hasSkills || hasInterest
}

// ─────────────────────────────────────────────────────────────────────────────
// Candidate evaluation
// ─────────────────────────────────────────────────────────────────────────────

interface FamilyCandidate {
  family: JobFamilyRow
  reasons: Set<DiscoveryReasonCode>
  matchedSkillCodes: string[]
  trainableSkillCodes: string[]
  env?: CareerDiscoveryResult['envComparison']
  skillSource?: FamilySkillSet['source']
  /** Internal only – not exposed in public result */
  _priority: DisplayPriorityTuple
}

function evaluateFamily(
  family: JobFamilyRow,
  userSkillCodes: Set<string>,
  interestMap: Map<string, CareerInterestRow>,
  envFits: number,
  skills: FamilySkillSet
): FamilyCandidate | null {
  const reasons = new Set<DiscoveryReasonCode>()
  const matchedSkillCodes: string[] = []
  const trainableSkillCodes: string[] = []

  // 1. Explicit interest
  const interest = interestMap.get(family.slug)
  const isExplicitInterest =
    interest?.interest_level === 'interested' ||
    interest?.interest_level === 'strong'
  if (isExplicitInterest) reasons.add('interest_match')

  // 2. Skill connection: user has ≥2 skills in the family's skill set (egyetlen forrás, kettős beszámítás nélkül)
  const familyCoreCodes = new Set<string>(skills.core)
  const familyTrainableCodes = new Set<string>(skills.trainable)

  for (const code of userSkillCodes) {
    if (familyCoreCodes.has(code) || familyTrainableCodes.has(code)) {
      matchedSkillCodes.push(code)
    }
  }

  if (matchedSkillCodes.length >= MIN_SKILLS_FOR_FAMILY_CANDIDATE) {
    reasons.add('has_skills')
  }

  // trainable skills user does NOT have yet
  for (const code of familyTrainableCodes) {
    if (!userSkillCodes.has(code)) {
      trainableSkillCodes.push(code)
    }
  }
  if (trainableSkillCodes.length > 0) reasons.add('trainable_skills')

  // 3. Environment overlap: a meglévő küszöb (3 – a Sprint 3 óta, szakmai indoklás nincs dokumentálva; a
  //    specifikáció csak „több jellemző” egyezést ír), most a TÉNYLEGESEN illeszkedő, validált aldimenziókra.
  const ENV_OVERLAP_THRESHOLD = 3
  if (envFits >= ENV_OVERLAP_THRESHOLD) {
    reasons.add('env_overlap')
  }

  // Must have at least one qualifying reason for candidacy
  const isCandidate = isExplicitInterest ||
    matchedSkillCodes.length >= MIN_SKILLS_FOR_FAMILY_CANDIDATE ||
    envFits >= ENV_OVERLAP_THRESHOLD

  if (!isCandidate) return null

  // Internal priority tuple (not exposed):
  // tier 0 = explicit interest, 1 = skills, 2 = env only
  const tier = isExplicitInterest ? 0 : matchedSkillCodes.length >= MIN_SKILLS_FOR_FAMILY_CANDIDATE ? 1 : 2
  const _priority: DisplayPriorityTuple = [
    tier,
    -matchedSkillCodes.length,
    0, // a környezeti adat mennyisége nem rangsorol (forrás nélküli súly lenne)
    family.slug,
  ]

  return { family, reasons, matchedSkillCodes, trainableSkillCodes, _priority }
}

// ─────────────────────────────────────────────────────────────────────────────
// Diversity filter
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Prevent showing 5 near-identical task-pattern families.
 * Groups by task_pattern_summary prefix (first 20 chars) and limits per group.
 */
function applyDiversityFilter(candidates: FamilyCandidate[]): FamilyCandidate[] {
  const MAX_PER_PATTERN_PREFIX = 2
  const seen = new Map<string, number>()
  const result: FamilyCandidate[] = []

  for (const c of candidates) {
    const prefix = c.family.task_pattern_summary.slice(0, 20)
    const count = seen.get(prefix) ?? 0
    if (count < MAX_PER_PATTERN_PREFIX) {
      seen.set(prefix, count + 1)
      result.push(c)
    }
    if (result.length >= MAX_OUTPUT) break
  }
  return result
}

// ─────────────────────────────────────────────────────────────────────────────
// Stable sort by displayPriorityTuple
// ─────────────────────────────────────────────────────────────────────────────

function comparePriority(a: DisplayPriorityTuple, b: DisplayPriorityTuple): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1
    if (a[i] > b[i]) return 1
  }
  return 0
}

// ─────────────────────────────────────────────────────────────────────────────
// Main engine
// ─────────────────────────────────────────────────────────────────────────────

export function runCareerDiscovery(input: DiscoveryInput): DiscoveryOutput {
  const { families, userSkills, careerInterests } = input

  // Data sufficiency check
  if (!hasEnoughDiscoveryData({ userSkills, careerInterests })) {
    return { hasEnoughData: false, results: [] }
  }

  const userSkillCodes = new Set(userSkills.map(s => s.skill_code))
  const interestMap = new Map(careerInterests.map(i => [i.job_family_slug, i]))

  // Evaluate all families
  const candidates: FamilyCandidate[] = []
  for (const family of families) {
    const env = input.familyEnvComparisons?.[family.slug] ?? null
    const skills = resolveFamilySkills(family, input.familySkillSets)
    // Csak validált referencián alapuló egyezés számít a besoroláshoz; az előzetes adat csak megjelenik.
    // Hiány vagy „nehézséget jelenthet” nem zár ki és nem minősít negatívan (nem szerepel a besorolásban).
    const validatedFits = env ? env.fits.filter(c => !env.unvalidated.includes(c)).length : 0
    const candidate = evaluateFamily(family, userSkillCodes, interestMap, validatedFits, skills)
    if (candidate) candidates.push({ ...candidate, env, skillSource: skills.source })
  }

  // Sort by priority (stable: display_order then slug as tie-breaker)
  candidates.sort((a, b) => comparePriority(a._priority, b._priority))

  // Diversity filter then trim to MAX_OUTPUT
  const diverse = applyDiversityFilter(candidates)
  const selected = diverse.slice(0, MAX_OUTPUT)

  if (selected.length < MIN_OUTPUT) {
    // Not enough candidates — treat as insufficient data
    return { hasEnoughData: false, results: [] }
  }

  // Map to public result — NO score/percentage/rank
  const results: CareerDiscoveryResult[] = selected.map(c => ({
    jobFamily: c.family,
    reason_codes: Array.from(c.reasons),
    matchedSkillCodes: c.matchedSkillCodes,
    trainableSkillCodes: c.trainableSkillCodes,
    envComparison: c.env ?? null,
    skillSource: c.skillSource,
  }))

  return { hasEnoughData: true, results }
}
