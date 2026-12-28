/**
 * Védett Karrier – Preferencialap oldal (Munkakörülményeim)
 * Sprint 6 → F19 Preferencialap 2.0
 *
 * Auth-only. A felhasználó témánként kiválasztja, mit tegyen a lapra, saját szöveget írhat, teljes előnézetet lát,
 * menti, majd – külön hozzájárulással – lejáró, visszavonható linkkel megoszthatja vagy PDF-ben letöltheti.
 *
 * KRITIKUS:
 * - Determinisztikus szöveg (NEM AI)
 * - Privát alapértelmezés (is_shared = false)
 * - Employer NEM fér hozzá (RLS backstop)
 * - User explicit dönt a megosztásról
 * - NEM önéletrajz, NEM alkalmassági dokumentum; diagnózis nem kerül bele automatikusan
 */

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../../lib/supabase/server'
import { loadSavedDimensions } from '../../../lib/vedett-karrier/profile/data'
import { VKMM_SUB_DIMENSIONS } from '../../../lib/vedett-karrier/seed/vkmm-seed'
import { getPreferenceDocumentsByUser } from '../../../lib/vedett-karrier/preferencialap/data'
import { buildTopicPreviews, TOPIC_CODES } from '../../../lib/vedett-karrier/preferencialap/sheet'
import PreferenceDocumentViewer from './PreferenceDocumentViewer'
import PreferenceSheetBuilder, { type BuilderInitial } from './PreferenceSheetBuilder'
import { requireKarrierPersonalization } from '@/lib/vedett-karrier/legal/consent'
import { KarrierFlowNav, KarrierNextStep, KarrierPrivacyNote, KarrierWhy } from '@/components/vedett-karrier/KarrierFlowNav'

export const dynamic = 'force-dynamic'
export const metadata = {
  title: 'Munkakörülményeim – Védett Karrier',
  robots: { index: false, follow: false },
}

export default async function PreferencialapPage(props: { searchParams: Promise<{ szerkeszt?: string; mentve?: string; link?: string }> }) {
  const searchParams = await props.searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/belepes?next=/vedett-karrier/preferencialap')
  await requireKarrierPersonalization(user.id, '/vedett-karrier/preferencialap')   // F5: hozzájárulás nélkül nincs személyre szabott adat

  const { data: profile } = await supabase
    .from('career_profiles')
    .select('id')
    .eq('user_id', user.id)
    .eq('is_active', true)
    .maybeSingle()

  const header = (
    <>
      <KarrierFlowNav current="preferencialap" />
      <h1 className="mb-1 text-2xl font-semibold text-gray-900">Munkakörülményeim</h1>
      <p className="mb-3 text-sm font-semibold text-teal-800">Mit szeretnék megosztani?</p>
      <div className="mb-4 space-y-2">
        <KarrierWhy step="preferencialap" />
        <p className="text-sm text-gray-600">Rövid összefoglaló arról, mi segít neked a munkában. Nincs benne AI: mindig a Munkaprofilod válaszaiból és a saját szövegedből készül.</p>
      </div>
      <KarrierPrivacyNote shareable />
    </>
  )

  if (!profile) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        {header}
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Ehhez először töltsd ki a <Link href="/vedett-karrier/munkaprofil" className="font-medium underline">Munkaprofilodat</Link>. Néhány kérdés is elég.
        </div>
        <KarrierNextStep from="preferencialap" extra={{ href: '/vedett-karrier/munkaprofil', label: 'Munkaprofil kitöltése' }} />
      </div>
    )
  }

  const [savedRows, existingDocs] = await Promise.all([
    loadSavedDimensions(profile.id).catch(() => []),
    getPreferenceDocumentsByUser(user.id).catch(() => null),
  ])
  const previews = buildTopicPreviews(savedRows, VKMM_SUB_DIMENSIONS.filter(s => s.is_active))
  const hasAnyData = previews.some(p => p.lines.length > 0)

  const editDoc = searchParams.szerkeszt ? existingDocs?.find(d => d.id === searchParams.szerkeszt) : undefined
  const initial: BuilderInitial | undefined = editDoc ? {
    id: editDoc.id,
    title: editDoc.title_hu,
    intro: editDoc.own_texts?.intro ?? '',
    topics: editDoc.template_version === 2 ? (editDoc.share_items ?? []) : TOPIC_CODES.slice(),
    ownTexts: Object.fromEntries(Object.entries(editDoc.own_texts ?? {}).filter(([k]) => k !== 'intro')),
    isShared: editDoc.is_shared,
  } : undefined

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      {header}

      {searchParams.mentve && (
        <div role="status" className="mb-4 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900">
          Mentve. A lapot alább találod: letöltheted PDF-ben, vagy ha szeretnéd, megoszthatod.
          {searchParams.link === 'megszunt' && ' A korábbi megosztási link megszűnt, mert módosítottad a tartalmat.'}
        </div>
      )}

      {existingDocs === null && (
        <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          A mentett lapjaidat most nem sikerült betölteni. Frissítsd az oldalt egy kis idő múlva.
        </p>
      )}

      {existingDocs && existingDocs.length > 0 && (
        <section aria-labelledby="pl-saved" className="mb-8">
          <h2 id="pl-saved" className="mb-3 text-lg font-semibold text-gray-900">Mentett lapjaid</h2>
          <ul className="space-y-3">
            {existingDocs.map(doc => (
              <PreferenceDocumentViewer key={doc.id} doc={doc} highlight={doc.id === searchParams.mentve} />
            ))}
          </ul>
        </section>
      )}

      <section id="szerkeszto" aria-labelledby="pl-new" className="scroll-mt-24">
        <h2 id="pl-new" className="mb-3 text-lg font-semibold text-gray-900">
          {initial ? 'Lap szerkesztése' : existingDocs && existingDocs.length ? 'Új lap készítése' : 'Első lapod elkészítése'}
        </h2>
        {!hasAnyData && (
          <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            A Munkaprofilodban még nincs olyan válasz, ami a lapra kerülhetne. <Link href="/vedett-karrier/munkaprofil" className="underline">Töltsd ki a Munkaprofilt</Link>,
            vagy írj saját szöveget a részletes nézetben.
          </p>
        )}
        <PreferenceSheetBuilder key={initial?.id ?? 'uj'} previews={previews} initial={initial} />
      </section>

      <KarrierNextStep from="preferencialap" extra={{ href: '/vedett-karrier/lehetosegek', label: 'Munkalehetőségek böngészése' }} />
    </div>
  )
}
