/**
 * W2 / F29 – Védett Karrier álláskeresői onboarding: tiszta (I/O nélküli) logika.
 *
 * A „haladás” itt kizárólag azt írja le, hogy a felhasználó mely lépéseket nyitotta meg / töltötte ki. Nem pontszám,
 * nem rangsor, nem minősítés: egyetlen lépés sem kötelező, bármelyik bármikor megnyitható és kihagyható.
 * A „Nem tudom / helyzettől függ” válasz kitöltött válasznak számít (nem hiány, nem hátrány).
 */

export type OnboardingStepKey = 'hozzajarulas' | 'munkaprofil' | 'kepessegek' | 'karrieriranytu'
/** done: megvan · started: elkezdted · ready: megnyitható (van miből dolgozni) · todo: még nem kezdted el */
export type OnboardingStepState = 'done' | 'started' | 'ready' | 'todo'

export interface OnboardingInput {
  /** Érvényes személyre szabási hozzájárulás (a belépési nyilatkozattal együtt). */
  consent: boolean
  /** Megválaszolt munkaprofil-kérdések száma (a „nem tudom” is válasz). */
  profileAnswered: number
  /** Az összes munkaprofil-kérdés száma. */
  profileTotal: number
  /** Megjelölt képességek száma. */
  skillCount: number
  /** Megjelölt érdeklődések száma. */
  interestCount: number
}

export interface OnboardingStep {
  key: OnboardingStepKey
  label: string
  href: string
  state: OnboardingStepState
  /** Rövid, ítélet nélküli állapotleírás. */
  detail: string
}

export interface OnboardingProgress {
  steps: OnboardingStep[]
  /** A javasolt folytatás (az első nem kész lépés); null, ha minden megvan. */
  next: { key: OnboardingStepKey; href: string; label: string } | null
  /** Hány lépés van „kész” állapotban (csak tájékoztatás, nem pontszám). */
  doneCount: number
}

export const ONBOARDING_STATE_LABEL_HU: Record<OnboardingStepState, string> = {
  done: 'Megvan',
  started: 'Elkezdted',
  ready: 'Megnézhető',
  todo: 'Még nem kezdted el',
}

const nonNeg = (n: number) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)

export function computeOnboardingProgress(input: OnboardingInput): OnboardingProgress {
  const answered = nonNeg(input.profileAnswered), total = nonNeg(input.profileTotal)
  const skills = nonNeg(input.skillCount), interests = nonNeg(input.interestCount)

  const profileState: OnboardingStepState = !input.consent ? 'todo'
    : answered === 0 ? 'todo' : total > 0 && answered >= total ? 'done' : 'started'
  const skillState: OnboardingStepState = !input.consent ? 'todo' : skills > 0 || interests > 0 ? 'done' : 'todo'
  const compassState: OnboardingStepState = !input.consent ? 'todo' : skills > 0 || interests > 0 ? 'ready' : 'todo'

  const steps: OnboardingStep[] = [
    { key: 'hozzajarulas', label: 'Hozzájárulás', href: '/vedett-karrier/hozzajarulas',
      state: input.consent ? 'done' : 'todo',
      detail: input.consent ? 'A személyre szabás be van kapcsolva. Bármikor visszavonhatod.' : 'A személyes lépésekhez szükséges. Enélkül is böngészhetsz.' },
    { key: 'munkaprofil', label: 'Munkaprofil', href: '/vedett-karrier/munkaprofil', state: profileState,
      detail: profileState === 'todo' ? 'Milyen munkakörülmények jók neked?'
        : profileState === 'done' ? 'Minden kérdésre válaszoltál. Bármikor módosíthatod.'
        : `${answered} kérdésre válaszoltál${total ? ` a ${total}-ból` : ''}. Ott folytathatod, ahol abbahagytad.` },
    { key: 'kepessegek', label: 'Képességek és érdeklődés', href: '/vedett-karrier/kepessegek', state: skillState,
      detail: skillState === 'todo' ? 'Mit tudsz megcsinálni, és mi érdekel?'
        : `${skills} képességet és ${interests} érdeklődést jelöltél. Bármikor bővítheted.` },
    { key: 'karrieriranytu', label: 'Karrieriránytű', href: '/vedett-karrier/karrieriranytu', state: compassState,
      detail: compassState === 'ready' ? 'Megnézheted, milyen munkatípusokat érdemes felfedezned.'
        : 'Ha megjelölsz néhány képességet vagy érdeklődést, ötleteket mutat.' },
  ]

  // A folytatás: az első lépés, amely még nincs kész; a munkaprofil után a képességek, utána az Iránytű („megnézhető”).
  const firstOpen = steps.find(s => s.state === 'todo' || s.state === 'started')
  const next = firstOpen
    ? { key: firstOpen.key, href: firstOpen.key === 'hozzajarulas' ? '/vedett-karrier/hozzajarulas?next=/vedett-karrier/munkaprofil' : firstOpen.href,
        label: firstOpen.state === 'started' ? `Folytatom: ${firstOpen.label}` : `Tovább: ${firstOpen.label}` }
    : compassState === 'ready' ? { key: 'karrieriranytu' as const, href: '/vedett-karrier/karrieriranytu', label: 'Megnézem a Karrieriránytűt' } : null

  return { steps, next, doneCount: steps.filter(s => s.state === 'done').length }
}

/**
 * Munkaprofil: melyik résznél folytassa a felhasználó? Az első olyan rész (fődimenzió), amelyben van még
 * megválaszolatlan kérdés. Ha minden megvan, az első rész (áttekintéshez). Az aktív kérdéseket a hívó adja.
 */
export function resumeDimensionIndex(
  dimensionCodes: string[],
  subDimensions: { code: string; dimension_code: string }[],
  answeredCodes: Iterable<string>,
): { index: number; resumed: boolean; allAnswered: boolean } {
  const answered = new Set(answeredCodes)
  if (answered.size === 0) return { index: 0, resumed: false, allAnswered: false }
  const idx = dimensionCodes.findIndex(d => subDimensions.some(s => s.dimension_code === d && !answered.has(s.code)))
  if (idx < 0) return { index: 0, resumed: false, allAnswered: true }
  return { index: idx, resumed: idx > 0, allAnswered: false }
}

/** `?resz=N` (1-alapú) → 0-alapú index; érvénytelen / tartományon kívüli érték esetén null. */
export function parseStepParam(raw: string | string[] | undefined | null, count: number): number | null {
  const v = Array.isArray(raw) ? raw[0] : raw
  if (typeof v !== 'string' || !/^\d{1,3}$/.test(v)) return null
  const n = Number(v)
  return n >= 1 && n <= count ? n - 1 : null
}

/** Egy rész (fődimenzió) minden kérdése megválaszolt-e (a lépésjelző pipájához). */
export function dimensionAnswered(dimensionCode: string, subDimensions: { code: string; dimension_code: string }[], answeredCodes: Set<string>): boolean {
  const subs = subDimensions.filter(s => s.dimension_code === dimensionCode)
  return subs.length > 0 && subs.every(s => answeredCodes.has(s.code))
}

/** A hozzájárulás visszavonásakor törlődő Karrier-adatok (a felületi tájékoztatás és a teszt közös forrása). */
export const WITHDRAW_DELETES_HU = [
  'a Munkaprofilod válaszai',
  'a megjelölt képességeid és érdeklődéseid',
  'a Kompatibilitási Térkép mentett eredményei',
  'a Munkakörülményeim összefoglalóid és a megosztási linkjeik',
  'a fejlődési terved lépései',
  'a mentett munkalehetőségeid és a hozzájuk írt megjegyzéseid',
] as const

/** Ami a visszavonás után megmarad (őszinte tájékoztatás). */
export const WITHDRAW_KEEPS_HU = [
  'a VédettSarok-fiókod és a többi szolgáltatás (például Védett Helyek, Védett Család) adatai',
  'a hozzájárulásaid és visszavonásaid naplója (bizonyítékként őrizzük; a válaszaidból semmi nincs benne)',
  'ha részt veszel egy pilotprogramban, az ott adott visszajelzéseid – ezek a pilotból való kilépéssel törlődnek',
] as const
