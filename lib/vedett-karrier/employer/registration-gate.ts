/**
 * Védett Karrier – munkáltatói regisztráció nyitottsága (tiszta modul, fail-closed)
 * F1.3
 *
 * Tulajdonosi döntés (2026-12-11): éles munkáltatói regisztráció addig nem nyitható meg,
 * amíg a VK munkáltatói ÁSZF és adatkezelési tájékoztató el nem készül, és az elfogadás
 * dokumentálása meg nem valósul. Ezért:
 *   • production (VERCEL_ENV=production) környezetben a regisztráció MINDIG zárt;
 *   • más környezetben csak VK_EMPLOYER_REGISTRATION_OPEN=true mellett nyitott
 *     (pl. elkülönített teszt- vagy E2E-környezet).
 * A jogi fázis után ezt a modult kell bővíteni (feltételverzió + elfogadás rögzítése).
 */

// F39: a döntést a központi kapu hozza (régi kapcsoló ÉS üzemmód ÉS production-plafon); API változatlan.
import { isKarrierCapabilityOpen } from '../gates/launch-gate.ts'

type Env = Record<string, string | undefined>

export function isEmployerRegistrationOpen(env: Env = process.env): boolean {
  if (env.VERCEL_ENV === 'production') return false   // védelmi mélység: a központi kapu is zár, ez a sor kódszinten is rögzíti
  return isKarrierCapabilityOpen('employer_registration', env)
}

export const EMPLOYER_REGISTRATION_CLOSED_MESSAGE =
  'A munkáltatói regisztráció még nem nyílt meg. Hamarosan elérhető lesz.'
