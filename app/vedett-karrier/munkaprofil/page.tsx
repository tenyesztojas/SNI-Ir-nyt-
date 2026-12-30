import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { KarrierLoading } from '@/components/vedett-karrier/KarrierStatus'
import { createClient } from '@/lib/supabase/server'
import { getOrCreateCareerProfile, loadSavedDimensions } from '@/lib/vedett-karrier/profile/data'
import { VKMM_SEED } from '@/lib/vedett-karrier/seed/vkmm-seed'
import MunkaprofilWizard from '@/components/vedett-karrier/MunkaprofilWizard'
import type { WizardInitData } from '@/lib/vedett-karrier/profile/types'
import { isAnswered } from '@/lib/vedett-karrier/profile/completion'
import { parseStepParam, resumeDimensionIndex } from '@/lib/vedett-karrier/onboarding/progress'
import type { Metadata } from 'next'
import { requireKarrierPersonalization } from '@/lib/vedett-karrier/legal/consent'
import { KarrierFlowNav, KarrierNextStep, KarrierPrivacyNote, KarrierWhy } from '@/components/vedett-karrier/KarrierFlowNav'

export const metadata: Metadata = {
  title: 'Munkaprofilom – Védett Karrier',
  description: 'Add meg, milyen munkakörülmények jók neked. Nem teszt, nem diagnózis.',
  robots: { index: false, follow: false },
}

export const dynamic = 'force-dynamic'

export default async function MunkaprofilPage(props: { searchParams?: Promise<{ resz?: string }> }) {
  const sp = (await props.searchParams) ?? {}
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/belepes?next=/vedett-karrier/munkaprofil')
  }
  await requireKarrierPersonalization(user.id, '/vedett-karrier/munkaprofil')   // F5

  // F16: a kapu a Suspense ELŐTT dönt (valódi 307-es átirányítás); szegmensszintű loading.tsx ezt 200-as, meta-refresh-es
  // válasszá rontotta. A profil betöltése alatt oldalon belüli betöltési állapot látszik.
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <KarrierFlowNav current="munkaprofil" />
      <div className="mb-4">
        <h1 className="text-2xl font-bold text-gray-900">Munkaprofilom</h1>
        <p className="mt-1 text-sm font-semibold text-teal-800">Milyen munkakörülmények jók nekem?</p>
        <p className="mt-1 text-sm text-gray-600">
          Ez nem teszt, nem diagnózis és nem vizsga.
          Itt megadhatod, milyen munkakörülmények jók neked.
        </p>
        <div className="mt-2"><KarrierWhy step="munkaprofil" /></div>
      </div>
      <Suspense fallback={<KarrierLoading label="Munkaprofil betöltése…" />}>
        <MunkaprofilBody userId={user.id} resz={sp.resz} />
      </Suspense>
      <KarrierNextStep from="munkaprofil" extra={{ href: '/vedett-karrier/preferencialap', label: 'Munkakörülményeim összefoglaló' }} />
    </div>
  )
}

async function MunkaprofilBody({ userId, resz }: { userId: string; resz?: string }) {
  // Career profile lekérése/létrehozása
  const profile = await getOrCreateCareerProfile(userId)
  if (!profile) {
    // DB hiba esetén hibaoldal helyett egyszerű üzenet
    return (
      <div className="flex min-h-[40vh] items-center justify-center px-4">
        <div role="alert" className="max-w-md rounded-xl bg-white p-8 shadow text-center">
          <h2 className="text-xl font-bold text-gray-800 mb-2">Átmeneti hiba</h2>
          <p className="text-gray-700 text-sm">A profilod betöltése nem sikerült. A korábban mentett válaszaid megmaradtak. Frissítsd az oldalt egy kis idő múlva.</p>
          <p className="mt-4 text-sm"><a href="/vedett-karrier/munkaprofil" className="inline-flex min-h-6 items-center underline">Újrapróbálom</a> · <a href="/vedett-karrier" className="inline-flex min-h-6 items-center underline">Védett Karrier kezdőoldal</a></p>
        </div>
      </div>
    )
  }

  // Meglévő kitöltött dimenziók betöltése
  const savedRows = await loadSavedDimensions(profile.id)

  // F29: megszakítás utáni folytatás – a `?resz=` (a varázsló az URL-ben tartja az aktuális részt), különben az első
  // olyan rész, amelyben van még megválaszolatlan kérdés. Visszalépni bármikor lehet, adatvesztés nélkül.
  const fromUrl = parseStepParam(resz, VKMM_SEED.dimensions.length)
  const resume = resumeDimensionIndex(VKMM_SEED.dimensions.map(d => d.code), VKMM_SEED.subDimensions, savedRows.filter(isAnswered).map(r => r.sub_dimension_code))
  const initData: WizardInitData = {
    careerProfileId: profile.id,
    dimensions: VKMM_SEED.dimensions,
    subDimensions: VKMM_SEED.subDimensions,
    savedRows,
    completionPct: profile.completion_pct,
    initialDimIdx: fromUrl ?? resume.index,
    resumed: fromUrl == null && resume.resumed,
  }

  return (
    <>
      {savedRows.length === 0 && (
        <section aria-labelledby="mp-onboarding" className="mb-6 rounded-xl border border-teal-200 bg-teal-50 p-4 text-sm text-teal-950">
          <h2 id="mp-onboarding" className="font-semibold">Így működik</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>10 rész, mindegyikben néhány kérdés. Bármikor abbahagyhatod és később folytathatod.</li>
            <li>A válaszaid automatikusan mentődnek: pár másodperccel a változtatás után és amikor továbblépsz. A „Később folytatom” gombbal bármikor kiléphetsz.</li>
            <li>Minden kérdésnél választhatod: „Nem tudom”, „Ez helyzettől függ” vagy „Nem szeretnék válaszolni”. Ez nem számít hátránynak.</li>
            <li>Egyszerű nézetben kevesebb mezőt látsz. A részletes nézetben a fontosságot és saját megjegyzést is megadhatod.</li>
          </ul>
        </section>
      )}
      <KarrierPrivacyNote />
      <MunkaprofilWizard initData={initData} />
    </>
  )
}
