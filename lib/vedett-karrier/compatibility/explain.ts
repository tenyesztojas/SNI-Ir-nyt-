/**
 * Védett Karrier – F10 bizonytalanságtudatos, magyarázható kompatibilitási megjelenítés.
 *
 * A meglévő motor (engine.ts, handlers.ts) eredményét NEM számolja újra és nem súlyozza: aldimenziónként
 * felhasználói kategóriára képezi le, és visszavezeti a megállapítást
 *   (1) a felhasználó preferenciájára, (2) a környezeti adat eredetére (munkáltató / referencia, validált-e),
 *   (3) az összehasonlítási szabályra, (4) a bizonyíték minőségére.
 *
 * Nincs összesített pontszám, százalék, rangsor vagy alkalmassági minősítés. Ismeretlen ≠ alkalmatlanság.
 * A „munkáltatói adat hiányzik” (ismeretlen körülmény) és a „felhasználói preferencia hiányzik / nem tudom”
 * (elégtelen információ) külön kategória; az „egyeztetést igényel” külön a „lehetséges nehézség”-től.
 */
import type { CompatibilityResult, VkmmSubDimension } from '../types/index'
import { ExplKey } from './handlers.ts'

export type UserFacingCategory =
  | 'APPEARS_SUITABLE'      // megfelelőnek tűnő körülmény
  | 'ADAPTABLE'             // alkalmazkodással kezelhető eltérés
  | 'NEEDS_DISCUSSION'      // egyeztetést igénylő körülmény
  | 'POSSIBLE_DIFFICULTY'   // lehetséges nehézség
  | 'UNKNOWN_CONDITION'     // ismeretlen körülmény (nincs környezeti adat)
  | 'INSUFFICIENT_INFO'     // elégtelen információ (a felhasználó nem adott meg / nem tudja)

export const CATEGORY_ORDER: UserFacingCategory[] = ['APPEARS_SUITABLE', 'ADAPTABLE', 'NEEDS_DISCUSSION', 'POSSIBLE_DIFFICULTY', 'UNKNOWN_CONDITION', 'INSUFFICIENT_INFO']

export const CATEGORY_LABEL_HU: Record<UserFacingCategory, { title: string; simple: string }> = {
  APPEARS_SUITABLE:    { title: 'Megfelelőnek tűnik', simple: 'Ez illik ahhoz, amit megadtál.' },
  ADAPTABLE:           { title: 'Kis eltérés, kezelhető lehet', simple: 'Nem pont az, amit szeretnél, de belefér abba, amit még elfogadhatónak jelöltél.' },
  NEEDS_DISCUSSION:    { title: 'Érdemes megbeszélni', simple: 'Ezt fontosnak jelölted, és nem a legjobb tartományban van. Kérdezz rá.' },
  POSSIBLE_DIFFICULTY: { title: 'Nehézséget okozhat', simple: 'Ez kívül esik azon, amit elfogadhatónak jelöltél.' },
  UNKNOWN_CONDITION:   { title: 'Erről nincs adat', simple: 'Nem tudjuk, milyen ez ezen a munkahelyen. Ez nem jelent rosszat.' },
  INSUFFICIENT_INFO:   { title: 'Ehhez nem adtál meg igényt', simple: 'Ha szeretnéd, megadhatod később a profilodban.' },
}

export type EnvironmentSource = 'employer' | 'reference'
export type EnvironmentBasis =
  | 'employer_confirmed' | 'employer_self_reported'
  | 'reference_validated' | 'reference_unvalidated'
  | 'none'
export type EvidenceQuality = 'stronger' | 'moderate' | 'preliminary' | 'none'

export interface ExplainContext {
  source: EnvironmentSource
  /** csak source = 'reference' esetén: aldimenzió → validált-e a referenciaérték */
  validatedReference?: ReadonlySet<string>
  /** F11: a munkáltató tudatosan jelezte, hogy nem tudja / helyzettől függ (konkrét munkahelyi adat, nem referencia) */
  employerUnknown?: ReadonlyMap<string, EmployerUnknownReason>
  /** F11: a felhasználó bizonytalan válaszának oka (csak magyarázathoz; az eredményt nem befolyásolja) */
  userUnknownReason?: ReadonlyMap<string, 'dont_know' | 'depends' | 'prefer_not'>
}

export type EmployerUnknownReason = 'dont_know' | 'varies'

export interface ExplainedFinding {
  subDimensionCode: string
  category: UserFacingCategory
  basis: {
    preference: 'user_preference' | 'user_unknown' | 'none'
    environment: EnvironmentBasis
    rule: VkmmSubDimension['comparison_type']
    evidence: EvidenceQuality
  }
  /** Csak tájékoztató kérdés-kulcs (a seed clarification_key-e), ha érdemes rákérdezni */
  questionKey?: string
  /** true: a megállapítás nem validált referenciára épül → nem tényként jelenítendő meg */
  preliminary: boolean
  /** F11: miért nincs adat – csak tájékoztatás, sosem negatív megállapítás */
  unknownMark?: { side: 'employer'; reason: EmployerUnknownReason } | { side: 'user'; reason: 'dont_know' | 'depends' | 'prefer_not' }
}

export function categorize(r: CompatibilityResult): UserFacingCategory {
  switch (r.status) {
    case 'STRONG_FIT': return 'APPEARS_SUITABLE'
    case 'ACCEPTABLE': return 'ADAPTABLE'
    case 'CLARIFY':    return 'NEEDS_DISCUSSION'
    case 'LOAD_POINT': return 'POSSIBLE_DIFFICULTY'
    case 'UNKNOWN':    return r.explanationKey === ExplKey.EMPLOYER_MISSING ? 'UNKNOWN_CONDITION' : 'INSUFFICIENT_INFO'
  }
}

function environmentBasis(r: CompatibilityResult, ctx: ExplainContext): EnvironmentBasis {
  if (r.employerValue === null || r.dataConfidence === 'MISSING') return 'none'
  if (ctx.source === 'reference') return ctx.validatedReference?.has(r.subDimensionCode) ? 'reference_validated' : 'reference_unvalidated'
  return r.dataConfidence === 'CONFIRMED' ? 'employer_confirmed' : 'employer_self_reported'
}

const EVIDENCE: Record<EnvironmentBasis, EvidenceQuality> = {
  employer_confirmed: 'stronger', employer_self_reported: 'moderate', reference_validated: 'moderate', reference_unvalidated: 'preliminary', none: 'none',
}

export function explainResult(r: CompatibilityResult, sub: VkmmSubDimension, ctx: ExplainContext): ExplainedFinding {
  const category = categorize(r)
  const environment = environmentBasis(r, ctx)
  const preference = r.explanationKey === ExplKey.USER_UNKNOWN ? 'user_unknown'
    : r.explanationKey === ExplKey.USER_PREF_MISSING ? 'none'
    : r.explanationKey === ExplKey.EMPLOYER_MISSING ? 'none' : 'user_preference'
  const ask = category === 'NEEDS_DISCUSSION' || category === 'POSSIBLE_DIFFICULTY' || category === 'UNKNOWN_CONDITION'
  return {
    subDimensionCode: r.subDimensionCode,
    category,
    basis: { preference, environment, rule: sub.comparison_type, evidence: EVIDENCE[environment] },
    questionKey: ask ? (r.clarificationKey ?? sub.clarification_key) : undefined,
    preliminary: environment === 'reference_unvalidated',
    ...unknownMarkFor(r, preference, environment, ctx),
  }
}

function unknownMarkFor(r: CompatibilityResult, preference: ExplainedFinding['basis']['preference'], environment: EnvironmentBasis, ctx: ExplainContext): Pick<ExplainedFinding, 'unknownMark'> {
  if (environment === 'none' && ctx.source !== 'reference') {
    const er = ctx.employerUnknown?.get(r.subDimensionCode)
    if (er) return { unknownMark: { side: 'employer', reason: er } }
  }
  if (preference === 'user_unknown') {
    const ur = ctx.userUnknownReason?.get(r.subDimensionCode)
    if (ur) return { unknownMark: { side: 'user', reason: ur } }
  }
  return {}
}

export const UNKNOWN_MARK_HU = {
  employer: { dont_know: 'A munkáltató jelezte, hogy erről most nem tud pontos választ adni. Érdemes rákérdezni.', varies: 'A munkáltató szerint ez helyzettől függ. Érdemes megkérdezni, mitől.' },
  user: { dont_know: 'Erről még nincs tapasztalatod, ezért itt nem vontunk le következtetést.', depends: 'Jelezted, hogy ez helyzettől függ, ezért itt nem vontunk le következtetést.', prefer_not: 'Erre nem válaszoltál. Ez nem hátrány, és nem vontunk le következtetést.' },
} as const

/** Mi hiányzik, és mit érdemes megkérdezni – darabszámok, NEM pontszám. */
export function missingInfo(o: ExplainedOverview) {
  return {
    userUnanswered: o.findings.filter(f => f.category === 'INSUFFICIENT_INFO').map(f => f.subDimensionCode),
    employerNoData: o.findings.filter(f => f.category === 'UNKNOWN_CONDITION' && !f.unknownMark).map(f => f.subDimensionCode),
    employerMarked: o.findings.filter(f => f.unknownMark?.side === 'employer').map(f => f.subDimensionCode),
    questionKeys: o.questionKeys,
  }
}

export interface ExplainedOverview {
  findings: ExplainedFinding[]
  /** Darabszám kategóriánként – NEM pontszám, NEM rangsor; összegezni vagy súlyozni tilos */
  counts: Record<UserFacingCategory, number>
  /** Munkáltatónak feltehető kérdések kulcsai, ismétlés nélkül, aldimenzió-sorrendben */
  questionKeys: string[]
  hasPreliminary: boolean
}

export function explainAll(results: CompatibilityResult[], subDimensions: VkmmSubDimension[], ctx: ExplainContext): ExplainedOverview {
  const subByCode = new Map(subDimensions.map(s => [s.code, s]))
  const findings: ExplainedFinding[] = []
  for (const r of results) { const s = subByCode.get(r.subDimensionCode); if (s) findings.push(explainResult(r, s, ctx)) }
  const counts = Object.fromEntries(CATEGORY_ORDER.map(c => [c, 0])) as Record<UserFacingCategory, number>
  for (const f of findings) counts[f.category]++
  const questionKeys = [...new Set(findings.map(f => f.questionKey).filter((k): k is string => !!k))]
  return { findings, counts, questionKeys, hasPreliminary: findings.some(f => f.preliminary) }
}
