/**
 * Védett Karrier – W3/F34: a preferencialap-megosztás tiszta (DB nélküli) szabályai.
 *
 * - A token UUID-formájú (122 bit véletlen); az adatbázis CSAK a SHA-256 lenyomatát tárolja (vk_pref_share_links).
 * - A lejárat kötelező: alapértelmezés 7 nap, legfeljebb 7 nap (az adatbázis is kikényszeríti: CHECK + RPC).
 * - Megszűnt (lejárt / visszavont) link: 410, ismeretlen: 404. Egyik válasz sem mondja meg, hogy lejárt-e vagy
 *   visszavonták, kié volt, mikor jött létre – csak azt, hogy a link már nem működik, és mit lehet tenni.
 * - Minden válasz: no-store, noindex, no-referrer (a token se gyorsítótárba, se Referer-fejlécbe ne kerüljön).
 */

export const SHARE_TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const SHARE_EXPIRY_DAYS = { default: 7, min: 1, max: 7, options: [1, 3, 7] } as const

export type SharedLinkStatus = 'active' | 'gone' | 'unknown'

/** Lejárat (nap) a kliens kéréséből: érvénytelen / hiányzó → alapértelmezés; a tartományon kívül → elutasítás (null). */
export function parseShareDays(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return SHARE_EXPIRY_DAYS.default
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isInteger(n) || n < SHARE_EXPIRY_DAYS.min || n > SHARE_EXPIRY_DAYS.max) return null
  return n
}

export const SHARE_SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Pragma': 'no-cache',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}

export const SHARE_GONE_PATH = '/vedett-karrier/preferencialap/megosztas/megszunt'

export const SHARE_GONE_TEXT = {
  title: 'Ez a link már nem érvényes',
  body: 'A megosztási link lejárt, vagy a készítője visszavonta. A linkek legfeljebb 7 napig érvényesek. '
    + 'Ha szükséged van az összefoglalóra, kérj új linket attól, aki küldte.',
} as const

/** A 410-es válasz önálló HTML-je: nincs szkript, nincs inline stílus (CSP), nincs token, nincs külső erőforrás. */
export function shareGoneHtml(): string {
  return `<!DOCTYPE html>
<html lang="hu">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${SHARE_GONE_TEXT.title} – Védett Karrier</title>
</head>
<body>
<main>
<h1>${SHARE_GONE_TEXT.title}</h1>
<p>${SHARE_GONE_TEXT.body}</p>
<p><a href="/vedett-karrier">A Védett Karrierről</a></p>
</main>
</body>
</html>
`
}

export function shareGoneResponse(): Response {
  return new Response(shareGoneHtml(), { status: 410, headers: { ...SHARE_SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8' } })
}
