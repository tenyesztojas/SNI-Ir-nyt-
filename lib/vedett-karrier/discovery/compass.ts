/**
 * Védett Karrier – F17 Karrieriránytű 2.0: tiszta (DB nélküli) nézetmodell-építés.
 *
 * Egy felfedezési eredményből (engine.ts) és a felhasználó saját adataiból felépíti, hogy a felület MIT és milyen
 * EREDETTEL mutasson:
 *   - 'reference'   dokumentált (validált) referenciaadat
 *   - 'preliminary' nem validált referenciaadat – mindig „előzetes”, nem tényként
 *   - 'own'         a felhasználó saját válasza
 *   - 'inference'   bizonytalan következtetés (a saját válasz és az általános referencia összevetéséből)
 *
 * KRITIKUS (nem alku tárgya):
 *   - nincs pontszám, százalék, rangsor, „legjobb találat”, alkalmassági minősítés, diagnózis;
 *   - a képességhiány NEM alkalmatlanság: a még nem jelölt képesség „fejleszthető” / „kapcsolódó”, soha nem „hiány”;
 *   - az ismeretlen adat NEM nehézség: külön, semleges „bizonytalan” blokkba kerül;
 *   - a felület nem ígér elhelyezkedést.
 */
import type { CareerDiscoveryResult, JobFamilyRow, SkillRow, UserSkillRow, FamilySkillSet } from '../types/discovery'
import type { VkmmSubDimension } from '../types/index'
import type { SavedDimensionRow } from '../profile/types'
import { resolveFamilySkills } from './engine.ts'

export type Provenance = 'reference' | 'preliminary' | 'own' | 'inference'

export const PROVENANCE_LABEL_HU: Record<Provenance, { short: string; long: string }> = {
  reference:   { short: 'Dokumentált adat', long: 'Ellenőrzött (validált) általános referenciaadat.' },
  preliminary: { short: 'Előzetes adat', long: 'Általános referenciaadat, amelyet szakértő még nem ellenőrzött. Ne kezeld tényként.' },
  own:         { short: 'A te válaszod', long: 'Ezt te adtad meg a Munkaprofilban, a Képességtérképen vagy az érdeklődésednél.' },
  inference:   { short: 'Bizonytalan következtetés', long: 'A válaszaid és az általános adatok összevetéséből készült feltételezés. Tévedhet.' },
}

export interface SkillItem { code: string; name: string; provenance: Provenance; enjoys?: boolean }
export interface AlternativeItem { kind: 'role' | 'family'; name: string; slug?: string; provenance: Provenance; why?: string }

export interface CompassFamilyView {
  slug: string
  name: string
  summary: string
  typicalTasks: string[]
  /** A családleírás eredete (a családleírásoknak jelenleg nincs szakértői validációja → előzetes) */
  descriptionProvenance: Provenance
  whyShown: { text: string; provenance: Provenance }[]
  /** Erősségek: a felhasználó által megadott, ehhez a munkatípushoz kapcsolódó képességek */
  strengths: SkillItem[]
  /** Fejleszthető képességek: tanulható, még nem jelölt képességek (NEM hiány, NEM feltétel) */
  developable: SkillItem[]
  /** Kapcsolódó képességek: a munkatípushoz gyakran kötött, még nem jelölt képességek (tájékoztatás) */
  related: SkillItem[]
  skillProvenance: Provenance
  environment: null | {
    fits: string[]; mayBeHard: string[]; unknownCount: number
    provenance: Provenance; coverage: { withReference: number; total: number }
  }
  /** Bizonytalan információk – semleges, nem nehézség */
  uncertain: string[]
  /** Tisztázandó kérdések (egy konkrét munkahelyen érdemes megkérdezni) */
  questions: string[]
  alternatives: AlternativeItem[]
  nextSteps: string[]
  entryThreshold: string
  growthPaths: string[]
}

export interface CompassContext {
  families: JobFamilyRow[]
  skills: SkillRow[]
  userSkills: UserSkillRow[]
  savedRows: SavedDimensionRow[]
  subDimensions: VkmmSubDimension[]
  familySkillSets?: Record<string, FamilySkillSet>
}

const MAX_QUESTIONS = 5
const MAX_ALTERNATIVE_FAMILIES = 3
const MIN_SHARED_SKILLS_FOR_ALTERNATIVE = 2

const REASON_TEXT: Record<string, string> = {
  interest_match: 'Jelezted, hogy érdekel ez a munkatípus.',
  has_skills: 'Több általad megadott képesség kapcsolódik ehhez a munkatípushoz.',
  trainable_skills: 'Van olyan kapcsolódó képesség, amely tanulható.',
}

function skillName(skillByCode: Map<string, SkillRow>, code: string): string {
  return skillByCode.get(code)?.name_hu ?? code
}

/** Egy felfedezési eredmény → Karrieriránytű-kártya nézetmodellje. */
export function buildCompassFamilyView(result: CareerDiscoveryResult, ctx: CompassContext): CompassFamilyView {
  const family = result.jobFamily
  const skillByCode = new Map(ctx.skills.map(s => [s.code, s]))
  const subByCode = new Map(ctx.subDimensions.map(s => [s.code, s]))
  const userSkillByCode = new Map(ctx.userSkills.map(s => [s.skill_code, s]))
  const set = resolveFamilySkills(family, ctx.familySkillSets)
  const skillProvenance: Provenance = set.source === 'job_family_skills' ? 'reference' : 'preliminary'

  const strengths: SkillItem[] = result.matchedSkillCodes.map(code => ({
    code, name: userSkillByCode.get(code)?.skill_name_hu ?? skillName(skillByCode, code), provenance: 'own',
    enjoys: userSkillByCode.get(code)?.enjoys_it === true,
  }))
  const developable: SkillItem[] = result.trainableSkillCodes
    .filter(code => skillByCode.get(code)?.is_trainable !== false)
    .map(code => ({ code, name: skillName(skillByCode, code), provenance: skillProvenance }))
  const developableCodes = new Set(developable.map(d => d.code))
  const related: SkillItem[] = set.core
    .filter(code => !userSkillByCode.has(code) && !developableCodes.has(code))
    .map(code => ({ code, name: skillName(skillByCode, code), provenance: skillProvenance }))

  const whyShown = result.reason_codes
    .filter(c => REASON_TEXT[c])
    .map(c => ({ text: REASON_TEXT[c], provenance: (c === 'trainable_skills' ? skillProvenance : 'own') as Provenance }))

  // Környezet: általános, munkakörcsalád-szintű összevetés → mindig következtetés; előzetes, ha nem validált adat is van
  const env = result.envComparison
  const environment = env ? {
    fits: env.fits.map(c => subByCode.get(c)?.name_user_hu ?? c),
    mayBeHard: env.mayBeHard.map(c => subByCode.get(c)?.name_user_hu ?? c),
    unknownCount: env.unknown.length,
    provenance: (env.unvalidated.length > 0 ? 'preliminary' : 'reference') as Provenance,
    coverage: env.referenceCoverage,
  } : null

  // Bizonytalan információk (semleges)
  const uncertain: string[] = []
  if (!env) uncertain.push('Ehhez a munkatípushoz még nincs általános munkakörnyezeti adat, vagy még nem töltötted ki a Munkaprofilt.')
  else if (env.unknown.length > 0) uncertain.push(`${env.unknown.length} munkakörülményről nincs elég információ. Ez nem jelent nehézséget.`)
  if (env && env.unvalidated.length > 0) uncertain.push('A munkakörnyezeti adatok egy része előzetes, szakértő még nem ellenőrizte.')
  if (skillProvenance === 'preliminary') uncertain.push('A képességek és a munkatípus kapcsolata előzetes, még nem ellenőrzött adat.')
  const ownUnknown = ctx.savedRows.filter(r => r.is_unknown)
  if (ownUnknown.length > 0) uncertain.push(`${ownUnknown.length} kérdésnél azt válaszoltad, hogy nem tudod, vagy helyzettől függ. Ezeket nem számoljuk nehézségnek.`)

  // Tisztázandó kérdések: előbb a lehetséges nehézségek, aztán a saját „nem tudom / helyzettől függ” válaszok
  const questions: string[] = []
  const pushQ = (code: string) => {
    const q = subByCode.get(code)?.employer_question_hu
    if (q && !questions.includes(q) && questions.length < MAX_QUESTIONS) questions.push(q)
  }
  for (const c of env?.mayBeHard ?? []) pushQ(c)
  for (const r of ownUnknown) pushQ(r.sub_dimension_code)

  // Alternatívák: a család példamunkakörei + más családok, amelyekhez legalább 2 saját képesség kapcsolódik
  const alternatives: AlternativeItem[] = family.example_roles_json.slice(0, 5)
    .map(name => ({ kind: 'role' as const, name, provenance: 'preliminary' as Provenance }))
  const userCodes = new Set(ctx.userSkills.map(s => s.skill_code))
  const familyAll = new Set([...set.core, ...set.trainable])
  const altFamilies = ctx.families
    .filter(f => f.slug !== family.slug)
    .map(f => {
      const s = resolveFamilySkills(f, ctx.familySkillSets)
      const shared = [...new Set([...s.core, ...s.trainable])].filter(c => familyAll.has(c) && userCodes.has(c))
      return { f, shared }
    })
    .filter(x => x.shared.length >= MIN_SHARED_SKILLS_FOR_ALTERNATIVE)
    .sort((a, b) => a.f.display_order - b.f.display_order || a.f.slug.localeCompare(b.f.slug))   // nem rangsor: rögzített sorrend
    .slice(0, MAX_ALTERNATIVE_FAMILIES)
  for (const { f, shared } of altFamilies) {
    alternatives.push({ kind: 'family', name: f.name_hu, slug: f.slug, provenance: 'inference',
      why: `Ide is kapcsolódik: ${shared.slice(0, 3).map(c => skillName(skillByCode, c).toLowerCase()).join(', ')}.` })
  }

  const nextSteps: string[] = []
  nextSteps.push(`Olvasd el a(z) „${family.name_hu}” munkatípus leírását és tipikus feladatait.`)
  if (developable.length > 0) nextSteps.push(`Ha szeretnéd, kipróbálhatsz egy kis lépést ebben: ${developable[0].name.toLowerCase()}.`)
  if (questions.length > 0) nextSteps.push('Írd fel a tisztázandó kérdéseket, és kérdezd meg egy konkrét munkahelyen.')
  nextSteps.push('Nézd meg, van-e ilyen munkalehetőség a Munkalehetőségek között.')

  return {
    slug: family.slug, name: family.name_hu, summary: family.task_pattern_summary,
    typicalTasks: family.typical_tasks_json.slice(0, 4), descriptionProvenance: 'preliminary',
    whyShown, strengths, developable, related, skillProvenance, environment, uncertain, questions, alternatives, nextSteps,
    entryThreshold: family.entry_threshold_description, growthPaths: family.growth_paths_json.slice(0, 4),
  }
}

/** Összehasonlítás: 2–3 munkakörcsalád egymás mellett. Érvénytelen / ismeretlen / ismétlődő slug kiesik. */
export const COMPARE_MIN = 2
export const COMPARE_MAX = 3
export function parseCompareSlugs(raw: string | string[] | undefined, known: Set<string>): string[] {
  const parts = (Array.isArray(raw) ? raw : [raw ?? '']).flatMap(x => String(x).split(','))
  const out: string[] = []
  for (const p of parts) {
    const s = p.trim()
    if (s && known.has(s) && !out.includes(s)) out.push(s)
    if (out.length === COMPARE_MAX) break
  }
  return out
}

/** Munkakörnyezeti preferenciák emberi nyelven (a felhasználó saját válaszai). */
export function describePreference(sub: VkmmSubDimension, r: SavedDimensionRow): string | null {
  if (r.is_unknown) {
    return r.unknown_reason === 'depends' ? 'helyzettől függ' : r.unknown_reason === 'prefer_not' ? 'nem szeretnéd megadni' : 'még nem tudod'
  }
  switch (sub.value_type) {
    case 'ordinal': {
      const v = r.preferred_max_value ?? r.preferred_min_value
      if (v == null) return null
      const label = sub.ordinal_labels?.find(l => l.v === v)?.label
      const dir = sub.comparison_type === 'HIGHER_IS_MORE_DEMANDING' ? 'legfeljebb' : sub.comparison_type === 'RANGE_PREFERENCE' ? 'kb.' : 'legalább'
      return label ? `${dir}: ${label.toLowerCase()}` : null
    }
    case 'categorical': {
      const cats = r.preferred_categories_json ?? []
      if (cats.length === 0) return null
      return cats.map(c => sub.categorical_labels?.[c] ?? c).join(', ')
    }
    case 'boolean':
      return r.preferred_boolean == null ? null : r.preferred_boolean ? 'fontos, hogy legyen' : 'nem szükséges'
    case 'frequency': {
      const f = r.preferred_max_frequency ?? r.preferred_min_frequency
      return f ? (sub.frequency_labels?.[f] ?? f) : null
    }
  }
}

export interface PreferenceSummaryItem { code: string; name: string; text: string; important: boolean; unknown: boolean }

/** A Munkaprofil válaszainak rövid összefoglalója: előbb a fontosnak jelöltek, aztán a bizonytalanok. */
export function summarizePreferences(savedRows: SavedDimensionRow[], subDimensions: VkmmSubDimension[], limit = 8): PreferenceSummaryItem[] {
  const subByCode = new Map(subDimensions.map(s => [s.code, s]))
  const items: PreferenceSummaryItem[] = []
  for (const r of savedRows) {
    const sub = subByCode.get(r.sub_dimension_code)
    if (!sub) continue
    const text = describePreference(sub, r)
    if (!text) continue
    items.push({ code: sub.code, name: sub.name_user_hu, text, important: r.importance_level === 'high' || r.importance_level === 'essential', unknown: r.is_unknown })
  }
  const order = (i: PreferenceSummaryItem) => (i.important && !i.unknown ? 0 : i.unknown ? 2 : 1)
  const display = new Map(subDimensions.map(s => [s.code, s.display_order]))
  return items.sort((a, b) => order(a) - order(b) || (display.get(a.code) ?? 0) - (display.get(b.code) ?? 0)).slice(0, limit)
}

/** Érdeklődés-alapú és képesség-alapú csoportosítás (felfedezési nézetek). Egy család mindkettőben szerepelhet. */
export function groupByDiscoveryBasis(results: CareerDiscoveryResult[]): { byInterest: CareerDiscoveryResult[]; bySkills: CareerDiscoveryResult[] } {
  return {
    byInterest: results.filter(r => r.reason_codes.includes('interest_match')),
    bySkills: results.filter(r => r.reason_codes.includes('has_skills')),
  }
}

/**
 * Tetszőleges (nem feltétlenül javasolt) munkakörcsalád nézet-bemenete az összehasonlításhoz: ugyanazzal a
 * logikával, mint a felfedezési motor (egyetlen képességforrás családonként; nincs pontszám, nincs rangsor).
 */
export function resultForFamily(
  family: JobFamilyRow,
  input: { userSkills: UserSkillRow[]; careerInterests: { job_family_slug: string; interest_level: string }[]; familySkillSets?: Record<string, FamilySkillSet>; familyEnvComparisons?: Record<string, CareerDiscoveryResult['envComparison']> },
): CareerDiscoveryResult {
  const set = resolveFamilySkills(family, input.familySkillSets)
  const userCodes = new Set(input.userSkills.map(s => s.skill_code))
  const all = new Set([...set.core, ...set.trainable])
  const matched = [...userCodes].filter(c => all.has(c))
  const trainable = set.trainable.filter(c => !userCodes.has(c))
  const reasons: CareerDiscoveryResult['reason_codes'] = []
  const interest = input.careerInterests.find(i => i.job_family_slug === family.slug)
  if (interest && (interest.interest_level === 'interested' || interest.interest_level === 'strong')) reasons.push('interest_match')
  if (matched.length >= 2) reasons.push('has_skills')
  if (trainable.length > 0) reasons.push('trainable_skills')
  return { jobFamily: family, reason_codes: reasons, matchedSkillCodes: matched, trainableSkillCodes: trainable,
    envComparison: input.familyEnvComparisons?.[family.slug] ?? null, skillSource: set.source }
}
