/**
 * Védett Karrier – W3/F32: munkalehetőség bejelentése (moderációs jelzés) – tiszta validáció és címkék.
 *
 * A bejelentés a hirdetés TARTALMÁRA vonatkozik (félrevezető, diszkriminatív, lejárt, gyanús, indokolatlan
 * személyesadat-kérés). Nem értékel embert, nem rangsorol, és nem zárol automatikusan: a döntés az adminé.
 * A bejelentő személye a munkáltatónak nem, az adminnak sem jelenik meg.
 */
export const REPORT_REASONS = ['misleading', 'discriminatory', 'expired', 'scam', 'personal_data', 'other'] as const
export type ReportReason = (typeof REPORT_REASONS)[number]

export const REPORT_REASON_HU: Record<ReportReason, string> = {
  misleading: 'Félrevezető vagy valótlan tartalom',
  discriminatory: 'Diszkriminatív vagy sértő tartalom',
  expired: 'A lehetőség már nem érvényes',
  scam: 'Gyanús, csalásra utal (például pénzt kér)',
  personal_data: 'Indokolatlanul kér személyes vagy egészségügyi adatot',
  other: 'Egyéb probléma',
}

export const REPORT_DETAILS_MAX = 1000
/** a DB-ben kikényszerített korlát, itt csak a felületi szöveghez */
export const REPORT_DAILY_LIMIT = 5

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ParsedReport =
  | { ok: true; data: { opportunityId: string; reason: ReportReason; details: string | null } }
  | { ok: false; error: string }

export function parseReport(input: { opportunityId?: unknown; reason?: unknown; details?: unknown }): ParsedReport {
  const id = typeof input.opportunityId === 'string' ? input.opportunityId : ''
  if (!UUID.test(id)) return { ok: false, error: 'Ismeretlen lehetőség.' }
  const reason = typeof input.reason === 'string' ? input.reason : ''
  if (!(REPORT_REASONS as readonly string[]).includes(reason)) return { ok: false, error: 'Válaszd ki, mi a probléma a hirdetéssel.' }
  const details = typeof input.details === 'string' ? input.details.trim() : ''
  if (details.length > REPORT_DETAILS_MAX) return { ok: false, error: `A leírás legfeljebb ${REPORT_DETAILS_MAX} karakter lehet.` }
  if (reason === 'other' && details.length < 10) return { ok: false, error: 'Az „Egyéb” oknál írd le röviden (legalább 10 karakter), mi a probléma.' }
  return { ok: true, data: { opportunityId: id.toLowerCase(), reason: reason as ReportReason, details: details || null } }
}

export type ReportOutcome = 'kuldve' | 'mar-jelezted' | 'korlat' | 'hiba' | 'nem-talalhato'

/** RPC-eredmény / hiba → visszajelzés kódja (a nyers DB-üzenet nem jut ki). */
export function reportOutcomeOf(data: unknown, errorMessage: string | null | undefined): ReportOutcome {
  if (errorMessage) {
    if (/rate_limited/.test(errorMessage)) return 'korlat'
    if (/not_found/.test(errorMessage)) return 'nem-talalhato'
    return 'hiba'
  }
  if (data === 'created') return 'kuldve'
  if (data === 'duplicate') return 'mar-jelezted'
  return 'hiba'
}

export const REPORT_OUTCOME_HU: Record<ReportOutcome, { text: string; ok: boolean }> = {
  'kuldve': { text: 'Köszönjük, a bejelentést megkaptuk. Egy moderátor átnézi. A munkáltató nem tudja meg, ki jelezte.', ok: true },
  'mar-jelezted': { text: 'Ezt a hirdetést már bejelentetted. Amíg a moderátor át nem nézi, nem kell újra jelezned.', ok: true },
  'korlat': { text: `Egy nap alatt legfeljebb ${REPORT_DAILY_LIMIT} bejelentést küldhetsz. Holnap újra próbálhatod.`, ok: false },
  'nem-talalhato': { text: 'Ez a lehetőség már nem nyilvános, ezért nem jelenthető be.', ok: false },
  'hiba': { text: 'A bejelentést nem sikerült elküldeni. Próbáld újra később.', ok: false },
}
