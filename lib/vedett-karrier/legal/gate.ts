/**
 * F5 – Védett Karrier személyes adatos funkcióinak nyitottsága (tiszta modul, fail-closed).
 * A jogi dokumentumok (VK-ASZF-1.0, VK-PRIV-1.0) TERVEZETEK; a DPIA és a jogi jóváhagyás nyitott.
 *   • production (VERCEL_ENV=production): a személyre szabott funkciók MINDIG zártak;
 *   • más környezetben csak VK_PERSONAL_FEATURES_OPEN=true mellett nyitottak (helyi/teszt).
 * A nyilvános böngészés (munkakörcsaládok, lehetőségek) ettől független.
 * F39: a döntést a központi kapu (lib/vedett-karrier/gates/launch-gate.ts) hozza: régi kapcsoló ÉS üzemmód ÉS
 * production-plafon. A régi viselkedés (VK_LAUNCH_MODE nélkül) változatlan.
 */
import { isKarrierCapabilityOpen } from '../gates/launch-gate.ts'
type Env = Record<string, string | undefined>
export function isKarrierPersonalOpen(env: Env = process.env): boolean {
  if (env.VERCEL_ENV === 'production') return false   // védelmi mélység: a központi kapu is zár, ez a sor kódszinten is rögzíti
  return isKarrierCapabilityOpen('seeker_personal', env)
}
/** Preferencialap tokenes megosztásának megtekintése (vészmódban zárt). */
export function isKarrierSharingOpen(env: Env = process.env): boolean {
  return isKarrierCapabilityOpen('preference_sharing', env)
}
/** Saját meglévő adatok kezelése (hozzájárulás visszavonása = törlés) – vészhelyzeti módban is elérhető marad. */
export function isKarrierOwnDataAccessOpen(env: Env = process.env): boolean {
  return isKarrierCapabilityOpen('own_data_access', env)
}
/** Pilot-részvétel (régi személyes kapcsoló ÉS pilot-képesség). */
export function isKarrierPilotOpen(env: Env = process.env): boolean {
  return isKarrierCapabilityOpen('pilot', env)
}
export const KARRIER_PERSONAL_CLOSED_MESSAGE =
  'A Védett Karrier személyre szabott funkciói még nem nyíltak meg. A nyilvános munkalehetőségeket és munkakörcsaládokat addig is böngészheted.'
export const LEGAL_DOCS = { terms: { code: 'VK-ASZF', version: '1.0' }, privacy: { code: 'VK-PRIV', version: '1.0' } } as const
