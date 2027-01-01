/**
 * Védett Karrier – nyilvános kezdőlap (W2 / F28)
 * /vedett-karrier
 *
 * Publikus (auth nélkül elérhető). Nem álláshirdetős portál — karrierprofilos rendszer.
 * Külön belépési út álláskeresőknek és munkáltatóknak; „Hogyan működik?”; mit NEM csinál a rendszer;
 * adatvédelmi összefoglaló; GYIK; segítség és kapcsolat.
 *
 * A személyes CTA a kapuállapothoz igazodik (isKarrierPersonalOpen): zárt kapunál őszintén jelzi, hogy a személyes
 * funkciók még nem nyíltak meg, és a nyilvános böngészésre visz. Bejelentkezett felhasználónak „Hol tartasz?”
 * áttekintés a folytatáshoz (anonim látogatónál semmilyen személyes lekérdezés nem fut).
 * A „Friss munkalehetőségek” blokk csak valódi, aktív nyilvános lehetőséget mutat; ha nincs, üres állapot.
 *
 * NEM: AI matching, alkalmassági pontszám, „legjobb találat", kitalált munkáltató / vélemény / statisztika.
 */

import Link from 'next/link'
import { Briefcase, UserRound, Mail, ShieldCheck, Ban } from 'lucide-react'
import { getCurrentUser } from '@/lib/vedett-karrier/discovery/session'
import { loadOnboardingProgress } from '@/lib/vedett-karrier/onboarding/data'
import { loadLatestPublicOpportunities } from '@/lib/vedett-karrier/landing/data'
import { currentLandingCta, HOW_IT_WORKS, NOT_DOING, PRIVACY_SUMMARY, FAQ, KARRIER_CONTACT_EMAIL } from '@/lib/vedett-karrier/landing/content'
import { karrierPublicMetadata } from '@/lib/vedett-karrier/seo'
import { getValidationAccess } from '@/lib/vedett-karrier/validation/data'
import OnboardingProgress from '@/components/vedett-karrier/OnboardingProgress'

export const dynamic = 'force-dynamic'

export const metadata = karrierPublicMetadata({
  title: 'Védett Karrier – milyen munkában tudsz jól működni?',
  absoluteTitle: true,
  description:
    'Nem állásportál. A Védett Karrier segít meghatározni, milyen munkakörnyezetben tudsz jól dolgozni – pontszám, rangsor és diagnózis nélkül. Munkáltatóknak: a munkakör valódi körülményeinek bemutatása.',
  path: '/vedett-karrier',
})

const card = 'rounded-2xl border border-gray-200 bg-white px-5 py-6 sm:px-6'
const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-900'

export default async function VedettKarrierLanding(props: { searchParams?: Promise<{ mentve?: string }> }) {
  const sp = (await props.searchParams) ?? {}
  const cta = currentLandingCta()   // a kapuállapot (isKarrierPersonalOpen) csak a szöveget igazítja; az oldal nyilvános
  const open = cta.open
  const user = await getCurrentUser()
  const [progress, latest, validation] = await Promise.all([
    user && open ? loadOnboardingProgress(user.id) : Promise.resolve(null),
    loadLatestPublicOpportunities(3),
    // F32: a kijelölt szakértő a menüből is elérje a munkaterületét (ugyanaz a szerveroldali ellenőrzés + központi kapu, mint az oldalon)
    user ? getValidationAccess() : Promise.resolve(null),
  ])

  return (
    <div id="vk-landing" className="mx-auto max-w-4xl px-4 py-10 sm:px-6">

      {/* ── HERO ──────────────────────────────────────────────── */}
      <div className="rounded-3xl bg-gradient-to-br from-sni-brand-navy to-sni-brand-blue px-5 py-12 text-center text-white sm:px-8">
        <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-sni-brand-teal">Védett Karrier</p>
        <h1 className="text-3xl font-extrabold leading-tight sm:text-4xl">
          Találd meg, milyen munkában<br className="hidden sm:inline" /> tudsz jól működni.
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-blue-100">
          Nem állásportál. A Védett Karrier segít meghatározni, milyen munkakörnyezetben tudsz jól dolgozni,
          és megmutatja, milyen munkákat érdemes megnézned. A döntés mindig a tiéd.
        </p>
      </div>

      {sp.mentve === '1' && (
        <p role="status" className="mt-6 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
          Elmentettük a válaszaidat. Bármikor visszajöhetsz, és ott folytathatod, ahol abbahagytad.
        </p>
      )}

      {validation?.isExpert && (
        <nav aria-label="Szakértői munkaterület" className="mt-6 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
          Kijelölt szakértőként: <Link href="/vedett-karrier/szakertoi-validacio" className="font-semibold text-teal-800 underline">Szakértői validáció</Link>
        </nav>
      )}

      {/* ── KÉT BELÉPÉSI ÚT ───────────────────────────────────── */}
      <div className="mt-6 grid gap-4 md:grid-cols-2">
        <section aria-labelledby="vk-for-seekers" className={card}>
          <h2 id="vk-for-seekers" className="flex items-center gap-2 text-lg font-bold text-sni-brand-navy">
            <UserRound size={20} aria-hidden="true" focusable="false" /> Álláskeresőknek
          </h2>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-gray-700">
            <li>Megfogalmazhatod, milyen munkakörülmények jók neked.</li>
            <li>Ötleteket kapsz munkatípusokra, indoklással.</li>
            <li>Konkrét munkák körülményeit vetheted össze a saját igényeiddel.</li>
          </ul>
          {cta.seekerNote && (
            <p role="note" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{cta.seekerNote}</p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href={cta.seekerPrimary.href} className={`inline-flex min-h-[44px] items-center rounded-full bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 ${focus}`}>
              {cta.seekerPrimary.label}
            </Link>
            <Link href="/vedett-karrier/munkakorcsaladok" className={`inline-flex min-h-[44px] items-center rounded-full border border-teal-700 px-5 py-2 text-sm font-semibold text-teal-800 hover:bg-teal-50 ${focus}`}>
              Felfedezem a munkaköröket
            </Link>
          </div>
        </section>

        <section aria-labelledby="vk-for-employers" className={card}>
          <h2 id="vk-for-employers" className="flex items-center gap-2 text-lg font-bold text-sni-brand-navy">
            <Briefcase size={20} aria-hidden="true" focusable="false" /> Munkáltatóknak
          </h2>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-gray-700">
            <li>Nem hirdetést adsz fel: bemutatod a munkakör tényleges körülményeit.</li>
            <li>Ahol valamit nem tudsz, jelölheted: „nem tudjuk” vagy „helyzettől függ”.</li>
            <li>Az álláskeresők így tájékozottan döntenek. Jelöltrangsort és profilböngészést nem kapsz.</li>
          </ul>
          <div className="mt-4">
            <Link href="/vedett-karrier/munkaltato" className={`inline-flex min-h-[44px] items-center rounded-full bg-sni-brand-navy px-5 py-2 text-sm font-semibold text-white hover:opacity-90 ${focus}`}>
              Munkáltatóként belépek
            </Link>
          </div>
        </section>
      </div>

      {/* ── SZEMÉLYES ÁTTEKINTÉS (csak bejelentkezve, nyitott kapunál) ── */}
      {progress && <div className="mt-8"><OnboardingProgress progress={progress} /></div>}

      {/* ── JOGI DISZKLÉMER ──────────────────────────────────── */}
      <div className="mt-8 rounded-2xl border border-amber-100 bg-amber-50 px-5 py-4 text-sm leading-relaxed text-amber-900">
        <strong>Fontos tudni:</strong> A Védett Karrier nem munkaközvetítő.
        Nem garantál munkát, választ, interjút vagy munkaviszonyt.
        Nem vizsga és nem diagnózis. A rendszer csak segít a döntésedben.
      </div>

      {/* ── HOGYAN MŰKÖDIK ───────────────────────────────────── */}
      <section aria-labelledby="vk-how" className="mt-12">
        <h2 id="vk-how" className="text-xl font-extrabold text-sni-brand-navy">Hogyan működik?</h2>
        <p className="mt-1 text-sm text-gray-700">Öt lépés. Mindegyik kihagyható, és bármilyen sorrendben megnyitható.</p>
        <ol className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {HOW_IT_WORKS.map((s, i) => (
            <li key={s.title} className="rounded-2xl border border-gray-200 bg-white p-4">
              <p className="flex items-center gap-2 font-bold text-gray-900">
                <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sni-brand-teal text-sm font-bold text-sni-brand-navy">{i + 1}</span>
                <span><span className="sr-only">{i + 1}. lépés: </span>{s.title}</span>
              </p>
              <p className="mt-1 text-sm leading-relaxed text-gray-700">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* ── ONBOARDING: első lépések ─────────────────────────── */}
      <section aria-labelledby="vk-onboarding" className="mt-10 rounded-2xl border border-teal-200 bg-white px-5 py-6 sm:px-6">
        <h2 id="vk-onboarding" className="text-lg font-bold text-sni-brand-navy">Hogyan kezdj hozzá?</h2>
        <p className="mt-1 text-sm text-gray-700">
          Az első három lépés együtt kb. 15–20 perc. Bármikor abbahagyhatod: a válaszaid mentődnek, és később folytathatod.
          A lépéseket bármilyen sorrendben megnyithatod, egyik sem kötelező.
        </p>
        {!open && <p className="mt-2 text-sm font-semibold text-amber-900">{cta.seekerNote}</p>}
        <ol className="mt-4 space-y-3 text-sm text-gray-800">
          <li className="flex gap-3">
            <span aria-hidden="true" className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white">1</span>
            <span>
              <Link href="/vedett-karrier/hozzajarulas?next=/vedett-karrier/munkaprofil" className="font-semibold text-teal-800 underline">Bejelentkezés és hozzájárulás</Link>
              {' '}– elolvasod a feltételeket, és eldöntöd, bekapcsolod-e a személyre szabást. Bármikor visszavonhatod.
            </span>
          </li>
          <li className="flex gap-3">
            <span aria-hidden="true" className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white">2</span>
            <span>
              <Link href="/vedett-karrier/munkaprofil" className="font-semibold text-teal-800 underline">Munkaprofilom</Link>
              {' '}és <Link href="/vedett-karrier/kepessegek" className="font-semibold text-teal-800 underline">Képességtérkép</Link>
              {' '}– milyen munkakörülmények jók neked, és mit tudsz megcsinálni. Nem vizsga.
            </span>
          </li>
          <li className="flex gap-3">
            <span aria-hidden="true" className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white">3</span>
            <span>
              <Link href="/vedett-karrier/karrieriranytu" className="font-semibold text-teal-800 underline">Karrieriránytű</Link>
              {' '}és <Link href="/vedett-karrier/lehetosegek" className="font-semibold text-teal-800 underline">munkalehetőségek</Link>
              {' '}– ötletek, mentés, összehasonlítás. Ha szeretnéd, a végén egy rövid összefoglalót készíthetsz a munkakörülményeidről.
            </span>
          </li>
        </ol>
        <p className="mt-4 text-xs text-gray-700">
          Munkákat bejelentkezés nélkül is böngészhetsz. A személyes lépésekhez bejelentkezés és hozzájárulás kell.
        </p>
      </section>

      {/* ── MIT NEM CSINÁL ───────────────────────────────────── */}
      <section aria-labelledby="vk-not-doing" className={`mt-10 ${card}`}>
        <h2 id="vk-not-doing" className="flex items-center gap-2 text-lg font-bold text-sni-brand-navy">
          <Ban size={20} aria-hidden="true" focusable="false" /> Mit NEM csinál a Védett Karrier?
        </h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-gray-800">
          {NOT_DOING.map(t => <li key={t}>{t}</li>)}
        </ul>
      </section>

      {/* ── FRISS LEHETŐSÉGEK (valódi adat vagy üres állapot) ─ */}
      <section aria-labelledby="vk-latest" className="mt-10">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="vk-latest" className="text-lg font-bold text-sni-brand-navy">Friss munkalehetőségek</h2>
          <Link href="/vedett-karrier/lehetosegek" className="inline-flex min-h-6 items-center text-sm font-medium text-teal-800 underline">Összes lehetőség</Link>
        </div>
        {latest.length === 0 ? (
          <div data-testid="vk-landing-empty" className="mt-3 rounded-2xl border border-dashed border-gray-300 bg-white px-5 py-5 text-sm text-gray-700">
            <p className="font-semibold text-gray-900">Jelenleg nincs nyilvános munkalehetőség.</p>
            <p className="mt-1">
              Amint egy jóváhagyott munkáltató feltölt egyet, itt megjelenik. Addig is megnézheted a{' '}
              <Link href="/vedett-karrier/munkakorcsaladok" className="font-medium text-teal-800 underline">munkakörtípusokat</Link>.
            </p>
          </div>
        ) : (
          <>
            <p className="mt-1 text-sm text-gray-700">
              Munkáltatók által feltöltött lehetőségek, a feltöltés sorrendjében (nem rangsor). A Kompatibilitási Térképhez töltsd ki a Munkaprofilodat.
            </p>
            <ul data-testid="vk-landing-latest" className="mt-3 grid gap-3 sm:grid-cols-3">
              {latest.map(o => (
                <li key={o.id} className="rounded-2xl border border-gray-200 bg-white p-4">
                  <Link href={`/vedett-karrier/lehetosegek/${o.id}`} className="inline-flex min-h-6 items-center font-semibold text-gray-900 underline decoration-teal-700 underline-offset-2 hover:text-teal-800 [overflow-wrap:anywhere]">{o.title}</Link>
                  {o.familyName && <p className="mt-1 text-xs text-gray-700">Munkatípus: {o.familyName}</p>}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {/* ── ADATVÉDELEM RÖVIDEN ──────────────────────────────── */}
      <section aria-labelledby="vk-privacy" className={`mt-10 ${card}`}>
        <h2 id="vk-privacy" className="flex items-center gap-2 text-lg font-bold text-sni-brand-navy">
          <ShieldCheck size={20} aria-hidden="true" focusable="false" /> Adatvédelem röviden
        </h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-gray-800">
          {PRIVACY_SUMMARY.map(t => <li key={t}>{t}</li>)}
        </ul>
        <p className="mt-3 text-sm text-gray-700">
          Részletesen: <Link href="/adatkezelesi-tajekoztato#vedett-karrier" className="font-medium text-teal-800 underline">Adatkezelési tájékoztató (Védett Karrier)</Link>
          {' '}és <Link href="/aszf#vedett-karrier" className="font-medium text-teal-800 underline">felhasználási feltételek</Link>. A dokumentumok jelenleg tervezetek.
        </p>
      </section>

      {/* ── GYIK ─────────────────────────────────────────────── */}
      <section aria-labelledby="vk-faq" className="mt-10">
        <h2 id="vk-faq" className="text-lg font-bold text-sni-brand-navy">Gyakori kérdések</h2>
        <div className="mt-3 space-y-2">
          {FAQ.map(f => (
            <details key={f.q} className="rounded-xl border border-gray-200 bg-white px-4 py-3">
              <summary className={`flex min-h-6 cursor-pointer items-center text-sm font-semibold text-gray-900 ${focus}`}>{f.q}</summary>
              <p className="mt-2 text-sm leading-relaxed text-gray-700">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ── SEGÍTSÉG ÉS KAPCSOLAT ────────────────────────────── */}
      <section aria-labelledby="vk-help" className={`mt-10 ${card}`}>
        <h2 id="vk-help" className="flex items-center gap-2 text-lg font-bold text-sni-brand-navy">
          <Mail size={20} aria-hidden="true" focusable="false" /> Segítség és kapcsolat
        </h2>
        <p className="mt-2 text-sm text-gray-700">
          Elakadtál, vagy kérdésed van? Írj nekünk: <a href={`mailto:${KARRIER_CONTACT_EMAIL}`} className="font-medium text-teal-800 underline">{KARRIER_CONTACT_EMAIL}</a>,
          vagy használd a <Link href="/kapcsolat" className="font-medium text-teal-800 underline">kapcsolatfelvételi űrlapot</Link>.
          Kérdezhetsz egyszerű szavakkal is; nem kell megindokolnod, miért kérdezel.
        </p>
      </section>

    </div>
  )
}
