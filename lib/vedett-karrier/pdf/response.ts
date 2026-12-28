/**
 * F19 – a preferencialap-PDF HTTP-válasza: no-store, noindex, általános fájlnév, nincs hivatkozó-szivárgás.
 */
import { renderPreferencePdf, textToBlocks } from './preference-pdf.ts'
import { SHEET_HEADINGS } from '../preferencialap/sheet.ts'

export const PDF_SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}

export function preferencePdfBytes(text: string, shared = false): Buffer {
  return renderPreferencePdf(textToBlocks(text, SHEET_HEADINGS), {
    footer: shared
      ? 'Védett Karrier – megosztott összefoglaló. Nem alkalmassági értékelés, nem diagnózis.'
      : 'Védett Karrier – Munkakörülményeim. Nem alkalmassági értékelés, nem diagnózis.',
  })
}

export function pdfResponse(bytes: Buffer, inline: boolean): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      ...PDF_SECURITY_HEADERS,
      'Content-Type': 'application/pdf',
      'Content-Length': String(bytes.length),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="munkakorulmenyeim.pdf"`,
    },
  })
}

export function pdfError(status: number, message: string): Response {
  return new Response(message, { status, headers: { ...PDF_SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } })
}
