/**
 * F19 – saját preferencialap PDF-ben (csak a tulajdonosnak, élő személyre szabási hozzájárulással; RLS-backstop).
 * GET /vedett-karrier/preferencialap/pdf/<dokumentum-azonosító>[?megnyitas=1]
 */
import { createClient } from '@/lib/supabase/server'
import { getKarrierConsentStatus } from '@/lib/vedett-karrier/legal/consent'
import { getPreferenceDocumentById } from '@/lib/vedett-karrier/preferencialap/data'
import { pdfError, pdfResponse, preferencePdfBytes } from '@/lib/vedett-karrier/pdf/response'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return pdfError(404, 'Nem található.')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return pdfError(401, 'Bejelentkezés szükséges.')
  const consent = await getKarrierConsentStatus(user.id)
  if (!consent.personalization) return pdfError(403, 'A személyre szabás nincs bekapcsolva.')
  const doc = await getPreferenceDocumentById(id, user.id).catch(() => null)
  if (!doc || !doc.generated_text_hu) return pdfError(404, 'Nem található.')
  const inline = new URL(req.url).searchParams.get('megnyitas') === '1'
  return pdfResponse(preferencePdfBytes(doc.generated_text_hu), inline)
}
