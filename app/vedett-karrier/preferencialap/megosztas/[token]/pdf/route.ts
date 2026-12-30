/**
 * F19 – megosztott preferencialap PDF-ben. Ugyanaz a szabály, mint a megosztott oldalon: csak érvényes, nem lejárt,
 * nem visszavont token és a tulajdonos élő hozzájárulása mellett (vk_get_shared_preference_document); minden más 404.
 * A middleware a megosztási útvonalat sebességkorlátozza.
 */
import { getSharedPreferenceDocument, getSharedPreferenceStatus } from '@/lib/vedett-karrier/preferencialap/data'
import { pdfError, pdfResponse, preferencePdfBytes } from '@/lib/vedett-karrier/pdf/response'
import { isKarrierPersonalOpen } from '@/lib/vedett-karrier/legal/gate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, props: { params: Promise<{ token: string }> }) {
  const { token } = await props.params
  // F21 (integráció): zárt alkalmazás-kapunál a megosztott PDF sem érhető el – azonos szabály a megosztott oldallal
  if (!isKarrierPersonalOpen()) return pdfError(404, 'A link lejárt, visszavonták, vagy nem létezik.')
  const doc = await getSharedPreferenceDocument(token).catch(() => null)
  if (!doc) {
    // W3/F34: megszűnt (lejárt / visszavont) link → 410, ismeretlen → 404; az ok nem különböztethető meg
    const status = await getSharedPreferenceStatus(token).catch(() => 'unknown' as const)
    return status === 'gone' ? pdfError(410, 'Ez a link már nem érvényes. Kérj új linket attól, aki küldte.') : pdfError(404, 'A link lejárt, visszavonták, vagy nem létezik.')
  }
  return pdfResponse(preferencePdfBytes(doc.generated_text_hu, true), false)
}
