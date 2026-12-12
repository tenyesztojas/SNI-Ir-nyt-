/**
 * F5 – Védett Karrier személyes adatos funkcióinak nyitottsága (tiszta modul, fail-closed).
 * A jogi dokumentumok (VK-ASZF-1.0, VK-PRIV-1.0) TERVEZETEK; a DPIA és a jogi jóváhagyás nyitott.
 *   • production (VERCEL_ENV=production): a személyre szabott funkciók MINDIG zártak;
 *   • más környezetben csak VK_PERSONAL_FEATURES_OPEN=true mellett nyitottak (helyi/teszt).
 * A nyilvános böngészés (munkakörcsaládok, lehetőségek) ettől független.
 */
type Env = Record<string, string | undefined>
export function isKarrierPersonalOpen(env: Env = process.env): boolean {
  if (env.VERCEL_ENV === 'production') return false
  return env.VK_PERSONAL_FEATURES_OPEN === 'true'
}
export const KARRIER_PERSONAL_CLOSED_MESSAGE =
  'A Védett Karrier személyre szabott funkciói még nem nyíltak meg. A nyilvános munkalehetőségeket és munkakörcsaládokat addig is böngészheted.'
export const LEGAL_DOCS = { terms: { code: 'VK-ASZF', version: '1.0' }, privacy: { code: 'VK-PRIV', version: '1.0' } } as const
