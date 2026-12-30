/**
 * Védett Karrier – Megosztott Preferencialap (publikus nézet)
 * Sprint 6 → F19
 *
 * Anon is elérheti, ha a user explicit megosztotta (érvényes, nem lejárt, nem visszavont token + élő hozzájárulás).
 * W3/F34: a token csak lenyomatként tárolódik; megszűnt link → 410 (megszunt), ismeretlen → 404.
 * NEM mutat user_id-t, NEM mutat karrierprofil ID-t. Noindex, no-referrer, no-store (middleware + next.config).
 * Employer NEM kap automatikus hozzáférést – csak az a link alapján éri el, amelyet a user küldött neki.
 */

import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { Download } from 'lucide-react'
import { getSharedPreferenceDocument, getSharedPreferenceStatus } from '../../../../../lib/vedett-karrier/preferencialap/data'
import { SHARE_GONE_PATH } from '@/lib/vedett-karrier/preferencialap/share'
import { isKarrierPersonalOpen } from '@/lib/vedett-karrier/legal/gate'
import PreferenceSheetText from '@/components/vedett-karrier/PreferenceSheetText'

interface Props {
  params: Promise<{ token: string }>
}

export const dynamic = 'force-dynamic'

export async function generateMetadata() {
  // A cím szándékosan általános: a felhasználó által adott cím nem kerül a böngészőelőzménybe / fülcímbe.
  return {
    title: 'Megosztott munkakörülmény-összefoglaló – Védett Karrier',
    robots: { index: false, follow: false, nocache: true },
    referrer: 'no-referrer',
  }
}

const fmt = (iso: string) => new Date(iso).toLocaleDateString('hu-HU', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Europe/Budapest' })

export default async function SharedPreferenceDocPage(props: Props) {
  const params = await props.params
  // F21: zárt alkalmazás-kapunál a megosztott személyes tartalom sem jelenik meg (a DB-kapu mellett második védelmi réteg)
  if (!isKarrierPersonalOpen()) notFound()
  const doc = await getSharedPreferenceDocument(params.token).catch(() => null)
  if (!doc) {
    // W3/F34: valaha érvényes, de lejárt / visszavont link → 410 (tokenmentes URL-en); ismeretlen → 404
    const status = await getSharedPreferenceStatus(params.token).catch(() => 'unknown' as const)
    if (status === 'gone') redirect(SHARE_GONE_PATH)
    notFound()
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 print:max-w-none print:p-0">
      <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 print:hidden">
        Ezt az összefoglalót a készítője osztotta meg veled. Arról szól, milyen munkakörülmények segítik a munkában.
        Nem alkalmassági értékelés, nem diagnózis és nem rangsor.
      </div>

      <h1 className="mb-1 break-words text-2xl font-semibold text-gray-900">{doc.title_hu}</h1>
      <p className="mb-4 text-xs text-gray-600">
        Utoljára frissítve: {fmt(doc.updated_at)} · A link {fmt(doc.share_expires_at)}-ig érvényes.
      </p>

      <div className="rounded-lg border border-gray-200 bg-white p-4 print:border-0 print:p-0">
        <PreferenceSheetText text={doc.generated_text_hu} omitTitleIfEquals={doc.title_hu} />
      </div>

      <p className="mt-6 print:hidden">
        <a href={`/vedett-karrier/preferencialap/megosztas/${params.token}/pdf`} rel="nofollow noreferrer" download
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-gray-300 bg-white px-4 py-2 text-sm text-gray-800 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700">
          <Download size={16} aria-hidden="true" focusable="false" /> Letöltés PDF-ben
        </a>
      </p>

      <div className="mt-8 text-xs text-gray-600 print:hidden">
        Készült a <Link href="/vedett-karrier" className="underline">Védett Karrier</Link> rendszerben.
      </div>
    </div>
  )
}
