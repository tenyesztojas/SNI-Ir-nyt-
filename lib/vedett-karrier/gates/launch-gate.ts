/**
 * F39 – Védett Karrier központi funkciókapu (tiszta modul, fail-closed, mellékhatás nélkül).
 *
 * Üzemmódok (szűktől tágig; az EMERGENCY_RESTRICTED külön, csak szűkítő vészmód):
 *   CLOSED               – csak admin és a zárt körű szakértői felület (a validáció az indulás ELŐTT kell)
 *   PUBLIC_INFORMATION   – + nyilvános tájékoztató oldalak
 *   PUBLIC_BROWSE        – + nyilvános böngészés (munkakörcsaládok, lehetőségek)
 *   LIMITED_PILOT        – + álláskeresői személyes funkciók, preferencialap/megosztás, pilot, meglévő munkáltatók hirdetése
 *   PUBLIC_LAUNCH        – + új munkáltatói regisztráció (minden funkció)
 *   EMERGENCY_RESTRICTED – minden zárva a nyilvános tájékoztatón és az adminon kívül; a meglévő saját adatok
 *                          olvasása/törlése a jogosultnak megmarad (own_data_access)
 *
 * Szabályok:
 *   • ismeretlen / hiányzó / hibás módérték → CLOSED (parseLaunchMode);
 *   • a mód CSAK SZŰKÍT: a régi, képességenkénti kapcsolók (VK_PERSONAL_FEATURES_OPEN, VK_EMPLOYER_REGISTRATION_OPEN,
 *     adatbázisban vk_settings) továbbra is kötelezőek – a döntés: régi kapcsoló ÉS mód ÉS (production-plafon);
 *   • production (VERCEL_ENV=production): a mód legfeljebb PUBLIC_BROWSE lehet, és a régi kapcsolók productionben
 *     mindig zártak → a személyes funkciók, a munkáltatói regisztráció és a pilot productionben változatlanul zárt;
 *   • a mód forrása a szerveren: VK_LAUNCH_MODE. Ha nincs megadva: nem-production környezetben a régi kapcsolók
 *     (ha bármelyik 'true') PUBLIC_LAUNCH-plafont adnak – így a meglévő helyi/teszt indítás változatlan –,
 *     egyébként CLOSED. Productionben VK_LAUNCH_MODE nélkül CLOSED.
 * Az adatbázis-oldali párja: supabase/migrations/20261231000000_vedett_karrier_launch_mode.sql
 * (vk_launch_mode_allows – ugyanez a mátrix; a konzisztenciát a unit- és a DB-teszt ellenőrzi).
 */

export const LAUNCH_MODES = [
  'CLOSED',
  'PUBLIC_INFORMATION',
  'PUBLIC_BROWSE',
  'LIMITED_PILOT',
  'PUBLIC_LAUNCH',
  'EMERGENCY_RESTRICTED',
] as const
export type LaunchMode = (typeof LAUNCH_MODES)[number]

export const CAPABILITIES = [
  'public_information',
  'public_browse',
  'seeker_personal',
  'preference_sharing',
  'own_data_access',
  'employer_registration',
  'employer_posting',
  'expert_workspace',
  'pilot',
  'admin',
] as const
export type Capability = (typeof CAPABILITIES)[number]

const ALL_MODES_BUT_EMERGENCY: readonly LaunchMode[] = ['CLOSED', 'PUBLIC_INFORMATION', 'PUBLIC_BROWSE', 'LIMITED_PILOT', 'PUBLIC_LAUNCH']

/** Képesség → azok a módok, amelyekben él. Ez az EGYETLEN igazságforrás (a DB-függvény ezzel azonos, tesztelve). */
export const CAPABILITY_MATRIX: Readonly<Record<Capability, readonly LaunchMode[]>> = Object.freeze({
  public_information: ['PUBLIC_INFORMATION', 'PUBLIC_BROWSE', 'LIMITED_PILOT', 'PUBLIC_LAUNCH', 'EMERGENCY_RESTRICTED'],
  public_browse: ['PUBLIC_BROWSE', 'LIMITED_PILOT', 'PUBLIC_LAUNCH'],
  seeker_personal: ['LIMITED_PILOT', 'PUBLIC_LAUNCH'],
  preference_sharing: ['LIMITED_PILOT', 'PUBLIC_LAUNCH'],
  own_data_access: ['LIMITED_PILOT', 'PUBLIC_LAUNCH', 'EMERGENCY_RESTRICTED'],
  employer_registration: ['PUBLIC_LAUNCH'],
  employer_posting: ['LIMITED_PILOT', 'PUBLIC_LAUNCH'],
  expert_workspace: ALL_MODES_BUT_EMERGENCY,
  pilot: ['LIMITED_PILOT', 'PUBLIC_LAUNCH'],
  admin: LAUNCH_MODES,
})

export const LAUNCH_MODE_HU: Readonly<Record<LaunchMode, string>> = Object.freeze({
  CLOSED: 'Zárva',
  PUBLIC_INFORMATION: 'Nyilvános tájékoztató',
  PUBLIC_BROWSE: 'Nyilvános böngészés',
  LIMITED_PILOT: 'Korlátozott pilot',
  PUBLIC_LAUNCH: 'Nyilvános indulás',
  EMERGENCY_RESTRICTED: 'Vészhelyzeti korlátozás',
})

export const CAPABILITY_HU: Readonly<Record<Capability, string>> = Object.freeze({
  public_information: 'Nyilvános tájékoztató',
  public_browse: 'Nyilvános böngészés',
  seeker_personal: 'Álláskeresői személyes funkciók',
  preference_sharing: 'Preferencialap megosztása',
  own_data_access: 'Saját adatok megtekintése és törlése',
  employer_registration: 'Új munkáltatói regisztráció',
  employer_posting: 'Munkáltatói hirdetés',
  expert_workspace: 'Szakértői felület',
  pilot: 'Pilot',
  admin: 'Admin',
})

/** Production-plafon: productionben legfeljebb ennyi engedhető meg kódváltoztatás (jogi jóváhagyás) nélkül. */
export const PRODUCTION_CEILING: LaunchMode = 'PUBLIC_BROWSE'

export function isLaunchMode(v: unknown): v is LaunchMode {
  return typeof v === 'string' && (LAUNCH_MODES as readonly string[]).includes(v)
}

/** Ismeretlen, hiányzó vagy hibás érték → CLOSED (szigorú: kis-/nagybetű és szóköz sem engedékeny). */
export function parseLaunchMode(v: unknown): LaunchMode {
  return isLaunchMode(v) ? v : 'CLOSED'
}

export function isCapability(v: unknown): v is Capability {
  return typeof v === 'string' && (CAPABILITIES as readonly string[]).includes(v)
}

/** Mátrix-lekérdezés; ismeretlen mód → CLOSED, ismeretlen képesség → false. */
export function modeAllows(mode: unknown, capability: unknown): boolean {
  if (!isCapability(capability)) return false
  return (CAPABILITY_MATRIX[capability] as readonly string[]).includes(parseLaunchMode(mode))
}

export function capabilitiesOf(mode: unknown): Capability[] {
  return CAPABILITIES.filter((c) => modeAllows(mode, c))
}

type Env = Record<string, string | undefined>

/** Régi, képességenkénti környezeti kapcsoló (productionben mindig zárt). Nincs régi kapcsoló → true (csak a mód dönt). */
export function legacyEnvSwitch(capability: Capability, env: Env = process.env): boolean {
  const prod = env.VERCEL_ENV === 'production'
  switch (capability) {
    case 'seeker_personal':
    case 'preference_sharing':
    case 'own_data_access':
    case 'pilot':
      return !prod && env.VK_PERSONAL_FEATURES_OPEN === 'true'
    case 'employer_registration':
      return !prod && env.VK_EMPLOYER_REGISTRATION_OPEN === 'true'
    default:
      return true
  }
}

export type LaunchModeSource = 'env' | 'legacy-env' | 'default-closed'
export interface ServerLaunchState {
  /** a beállított (forrásból olvasott) mód */
  configured: LaunchMode
  source: LaunchModeSource
  production: boolean
  /** productionben a plafon (PUBLIC_BROWSE), máshol null */
  ceiling: LaunchMode | null
  /** képességenként a végső szerveroldali döntés (régi kapcsoló ÉS mód ÉS plafon) */
  capabilities: Record<Capability, boolean>
}

export function resolveServerLaunchMode(env: Env = process.env): { mode: LaunchMode; source: LaunchModeSource } {
  const raw = env.VK_LAUNCH_MODE
  if (raw !== undefined && raw !== '') return { mode: parseLaunchMode(raw), source: 'env' }
  if (env.VERCEL_ENV !== 'production' && (env.VK_PERSONAL_FEATURES_OPEN === 'true' || env.VK_EMPLOYER_REGISTRATION_OPEN === 'true')) {
    return { mode: 'PUBLIC_LAUNCH', source: 'legacy-env' }
  }
  return { mode: 'CLOSED', source: 'default-closed' }
}

/** Végső szerveroldali döntés egy képességre: régi kapcsoló ÉS mód ÉS (productionben) plafon. */
export function isKarrierCapabilityOpen(capability: Capability, env: Env = process.env): boolean {
  if (!isCapability(capability)) return false
  const { mode } = resolveServerLaunchMode(env)
  if (!modeAllows(mode, capability)) return false
  if (env.VERCEL_ENV === 'production' && !modeAllows(PRODUCTION_CEILING, capability)) return false
  return legacyEnvSwitch(capability, env)
}

export function getServerLaunchState(env: Env = process.env): ServerLaunchState {
  const { mode, source } = resolveServerLaunchMode(env)
  const production = env.VERCEL_ENV === 'production'
  const capabilities = Object.fromEntries(CAPABILITIES.map((c) => [c, isKarrierCapabilityOpen(c, env)])) as Record<Capability, boolean>
  return { configured: mode, source, production, ceiling: production ? PRODUCTION_CEILING : null, capabilities }
}

/**
 * Az adatbázis vk_settings kulcsai → képesség (a DB-oldali vk_setting_enabled ugyanígy képez le; ismeretlen kulcs → false).
 */
export const SETTING_KEY_CAPABILITY: Readonly<Record<string, Capability>> = Object.freeze({
  personal_features_enabled: 'seeker_personal',
  employer_registration_enabled: 'employer_registration',
  pilot_enabled: 'pilot',
})

/** A DB-kapu tiszta modellje: vk_setting_enabled(key) = régi kapcsoló ÉS mód (a mód csak szűkít). */
export function dbSettingEnabled(key: string, rawEnabled: boolean | null | undefined, mode: unknown): boolean {
  const cap = Object.prototype.hasOwnProperty.call(SETTING_KEY_CAPABILITY, key) ? SETTING_KEY_CAPABILITY[key] : undefined
  if (!cap) return false
  return rawEnabled === true && modeAllows(mode, cap)
}

/** Admin módváltás ellenőrzése (a DB – vk_admin_set_launch_mode – újraellenőrzi): ismert cél, kötelező indoklás. */
export const LAUNCH_MODE_REASON_MIN = 10
export const LAUNCH_MODE_REASON_MAX = 500
export function validateLaunchModeChange(input: { target: unknown; current?: unknown; reason: unknown }):
  { ok: true; target: LaunchMode; reason: string } | { ok: false; error: string } {
  if (!isLaunchMode(input.target)) return { ok: false, error: 'Ismeretlen üzemmód.' }
  if (input.current !== undefined && input.target === input.current) return { ok: false, error: 'Ez már a jelenlegi üzemmód.' }
  const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
  if (reason.length < LAUNCH_MODE_REASON_MIN || reason.length > LAUNCH_MODE_REASON_MAX) {
    return { ok: false, error: `Adj meg ${LAUNCH_MODE_REASON_MIN}–${LAUNCH_MODE_REASON_MAX} karakteres indoklást.` }
  }
  return { ok: true, target: input.target, reason }
}
