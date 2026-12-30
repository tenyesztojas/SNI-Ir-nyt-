/**
 * F5 – Védett Karrier belépési nyilatkozat és személyre szabási hozzájárulás (tervezet szövegek: 03-NYILATKOZATOK).
 * Nincs előre bejelölt mező; a rögzítés szerveroldali, verzióhoz kötött.
 */
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getKarrierConsentStatus, hasKarrierOwnDataToManage } from '@/lib/vedett-karrier/legal/consent'
import { KARRIER_PERSONAL_CLOSED_MESSAGE } from '@/lib/vedett-karrier/legal/gate'
import { sanitizeReturnTo } from '@/lib/vedett-karrier/returnTo'
import { TermsForm, PersonalizationForm, WithdrawForm } from './ConsentForms'
import OnboardingProgress from '@/components/vedett-karrier/OnboardingProgress'
import { loadOnboardingProgress } from '@/lib/vedett-karrier/onboarding/data'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Hozzájárulás – Védett Karrier', robots: { index: false, follow: false } }

export default async function HozzajarulasPage(props: { searchParams: Promise<{ next?: string; visszavonva?: string }> }) {
  const searchParams = await props.searchParams;
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const next = sanitizeReturnTo(searchParams.next ?? '')
  if (!user) redirect(`/belepes?next=${encodeURIComponent(`/vedett-karrier/hozzajarulas?next=${next}`)}`)
  // F16: nincs loading.tsx (a bejelentkezési 307-et 200-as meta-refresh-re rontotta) és Suspense sem: a nyilatkozat-űrlap
  // ugyanerre az oldalra irányít vissza, ami Suspense-határon belül nem mindig véglegesül (lásd lehetosegek/page.tsx)
  return (
    <div className="max-w-2xl mx-auto px-4 py-10 space-y-5">
      <h1 className="text-2xl font-bold text-gray-900">Védett Karrier – mielőtt elkezded</h1>
      <p className="text-sm text-gray-600">
        A Karrier segít megismerni, milyen munkakörnyezet lehet számodra kényelmes. Nem vizsgáztat és nem dönt arról, hogy alkalmas
        vagy-e egy állásra. Nem kell diagnózist megadnod. A saját profilodat a munkáltatók nem böngészhetik. Te döntesz, megosztasz-e
        egy preferencialapot. A link hét nap után lejár. A személyre szabást kikapcsolhatod és adataid törlését kérheted.
        Kérdés: kapcsolat@vedettsarok.hu.
      </p>
      <p className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
        A dokumentumok tervezetek (VK-ASZF-1.0, VK-PRIV-1.0); hatálybalépésük az éles jóváhagyáskor történik.
      </p>
      {searchParams.visszavonva && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-900">A hozzájárulást visszavontad, a Karrier-adataidat töröltük. A fiókod megmaradt; ha szeretnéd, később újra bekapcsolhatod a személyre szabást.</p>}
      <ConsentState userId={user.id} next={next} />
      <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        <li><Link href="/vedett-karrier/lehetosegek" className="inline-flex min-h-6 items-center underline">Nyilvános munkalehetőségek böngészése</Link></li>
        <li><Link href="/vedett-karrier/munkakorcsaladok" className="inline-flex min-h-6 items-center underline">Munkakörtípusok</Link></li>
        <li><Link href="/vedett-karrier" className="inline-flex min-h-6 items-center underline">Vissza a Védett Karrier kezdőoldalára</Link></li>
      </ul>
    </div>
  )
}

async function ConsentState({ userId, next }: { userId: string; next: string }) {
  const s = await getKarrierConsentStatus(userId)
  // F39: zárt személyes funkciók mellett (pl. vészhelyzeti mód) a meglévő adatok törlése elérhető marad
  const ownData = !s.open && (await hasKarrierOwnDataToManage(userId))
  return !s.open ? (
    <>
      <p className="text-sm text-gray-700">{KARRIER_PERSONAL_CLOSED_MESSAGE}</p>
      {ownData && (
        <>
          <p className="text-sm text-gray-700">A korábban megadott adataidat továbbra is törölheted a hozzájárulás visszavonásával.</p>
          <WithdrawForm />
        </>
      )}
    </>
  ) : !s.access ? (
    <TermsForm next={next} />
  ) : !s.personalization ? (
    <PersonalizationForm next={next} />
  ) : (
    <>
      <p className="text-sm text-gray-700">A személyre szabás be van kapcsolva. <Link className="underline" href={next}>Tovább</Link></p>
      <OnboardingProgress progress={await loadOnboardingProgress(userId)} />
      <div id="adataim" className="scroll-mt-20 space-y-2">
        <p className="text-sm text-gray-700">
          Adataid: a Munkaprofilodat, képességeidet és terveidet bármikor módosíthatod a saját oldalukon. Ha mindent törölni szeretnél, vond vissza a hozzájárulást.
        </p>
        <WithdrawForm />
      </div>
    </>
  )
}
