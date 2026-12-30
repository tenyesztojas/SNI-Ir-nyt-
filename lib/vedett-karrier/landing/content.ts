/**
 * W2 / F28 – a nyilvános Védett Karrier kezdőlap tartalma és a kapuállapothoz igazodó CTA (tiszta modul, I/O nélkül).
 * Nincs kitalált munkáltató, állás, vélemény, statisztika vagy eredményszám; minden állítás a rendszer tényleges működését írja le.
 */
import { KARRIER_PERSONAL_CLOSED_MESSAGE, isKarrierPersonalOpen } from '../legal/gate.ts'

export const KARRIER_CONTACT_EMAIL = 'kapcsolat@vedettsarok.hu'

export interface LandingCta {
  open: boolean
  /** Az álláskereső elsődleges gombja (zárt kapunál a nyilvános böngészésre visz – őszintén jelezve). */
  seekerPrimary: { href: string; label: string }
  /** Kiegészítő magyarázat a gomb mellett (zárt kapunál a zárt állapot pontos szövege). */
  seekerNote: string | null
}

export function landingCta(open: boolean): LandingCta {
  return open
    ? { open, seekerPrimary: { href: '/vedett-karrier/munkaprofil', label: 'Elkészítem a Munkaprofilomat' }, seekerNote: null }
    : { open, seekerPrimary: { href: '/vedett-karrier/lehetosegek', label: 'Nyilvános munkalehetőségek böngészése' }, seekerNote: KARRIER_PERSONAL_CLOSED_MESSAGE }
}

/**
 * A kezdőlap CTA-ja az aktuális környezet kapuállapota szerint. A kezdőlap NYILVÁNOS marad: a kapu itt csak a szöveget
 * és a gomb célját igazítja (zárt kapunál nem ígér elérhetetlen funkciót), hozzáférést nem korlátoz.
 */
export function currentLandingCta(env: Record<string, string | undefined> = process.env): LandingCta {
  return landingCta(isKarrierPersonalOpen(env))
}

export const HOW_IT_WORKS = [
  { title: 'Hozzájárulás', text: 'Elolvasod a feltételeket, és eldöntöd, bekapcsolod-e a személyre szabást. Bármikor visszavonhatod.' },
  { title: 'Munkaprofil', text: 'Megadod, milyen munkakörülmények jók neked: például zaj, munkarend, kommunikáció. A „nem tudom” is jó válasz.' },
  { title: 'Képességek és érdeklődés', text: 'Megjelölöd, mit tudsz megcsinálni, és mi érdekel. Ez nem vizsga, nincs jó vagy rossz válasz.' },
  { title: 'Karrieriránytű', text: 'Munkatípusokat mutat, amelyeket érdemes lehet megnézned, és megírja, miért mutatja őket.' },
  { title: 'Lehetőségek', text: 'Konkrét munkák körülményeit vetheted össze a Munkaprofiloddal. Jelentkezni a munkáltatónál tudsz.' },
] as const

/** Amit a rendszer NEM csinál – kötelező, egyértelmű kijelentések. */
export const NOT_DOING = [
  'Nem ad pontszámot rólad, és nem mondja meg, mennyire vagy „alkalmas”.',
  'Nem rangsorol embereket, és a munkáltatók nem böngészhetik a profilodat.',
  'Nem állít fel diagnózist, és nem kell diagnózist vagy egészségügyi adatot megadnod.',
  'Nem hoz helyetted döntést: nincs automatikus kiválasztás vagy elutasítás.',
  'Nem munkaközvetítő: nem garantál munkát, választ, interjút vagy munkaviszonyt.',
] as const

export const PRIVACY_SUMMARY = [
  'A személyes lépésekhez bejelentkezés és kifejezett hozzájárulás kell. Nincs előre bejelölt mező.',
  'A Munkaprofilodat, képességeidet és terveidet alapból csak te látod.',
  'Megosztani csak te tudsz: előtte látod, mi kerül bele; a link 7 nap után lejár, és bármikor visszavonhatod.',
  'A hozzájárulás visszavonásakor a Karrier-adataid törlődnek. A fiókod és a többi szolgáltatás adatai megmaradnak.',
] as const

export const FAQ = [
  { q: 'Mennyi ideig tart?', a: 'Az első lépések együtt kb. 15–20 perc. Bármikor abbahagyhatod: a válaszaid mentődnek, és később ott folytathatod, ahol tartottál.' },
  { q: 'Meg kell adnom a diagnózisomat?', a: 'Nem. A rendszer munkakörülményekről kérdez (például zaj, munkarend), nem egészségi állapotról. Diagnózist nem kérünk és nem állítunk fel.' },
  { q: 'Látja a munkáltató, amit megadok?', a: 'Nem. A munkáltatók nem böngészhetik a profilodat, és nem tudják, ki mentette el a lehetőségüket. Csak az jut el hozzájuk, amit te magad megosztasz.' },
  { q: 'Mi történik, ha egy kérdésre nem tudok válaszolni?', a: 'Választhatod a „Nem tudom”, az „Ez helyzettől függ” vagy a „Nem szeretnék válaszolni” lehetőséget. Ez nem számít hátránynak, és nem lesz belőle „rossz” eredmény.' },
  { q: 'Hogyan törölhetem az adataimat?', a: 'A Hozzájárulás oldalon visszavonhatod a személyre szabást: ekkor a Karrier-adataid (munkaprofil, képességek, érdeklődés, tervek, mentett lehetőségek, összefoglalók) törlődnek.' },
  { q: 'Munkáltató vagyok. Hogyan tudok lehetőséget feltölteni?', a: 'A Munkáltatói felületen láthatod, hogyan és mikor regisztrálhatsz. A szervezet jóváhagyása után feltöltheted a munkakör tényleges körülményeit és a lehetőséget.' },
] as const
