/**
 * Azonos eredetű űrlapküldés ellenőrzése (CSRF-védelem a POST route handlerekhez).
 * Modern böngésző: Sec-Fetch-Site (a no-referrer policy nem érinti; ilyenkor az Origin értéke „null”).
 * Ennek hiányában: Origin, majd Referer hostja = a kérés hostja. Minden más elutasítva (fail-closed).
 */
export function isSameOriginRequest(headers: { get(name: string): string | null }): boolean {
  const sfs = headers.get('sec-fetch-site')
  if (sfs) return sfs === 'same-origin'
  const host = headers.get('host')
  const src = headers.get('origin') ?? headers.get('referer')
  if (!host || !src) return false
  try { return new URL(src).host === host } catch { return false }
}
