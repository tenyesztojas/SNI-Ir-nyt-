export const dynamic = "force-dynamic";

import Link from "next/link";
import { MapPin, HeartHandshake, ArrowRight, CalendarDays, ExternalLink, Compass, ShieldCheck, CheckCircle2, XCircle, Flag } from "lucide-react";
import { getCategories, getApprovedPlaces, citiesFromPlaces, countriesFromPlaces, getCurrentUserAndProfile } from "@/lib/data";
import { getUnreadNotificationCount } from "@/lib/community/data";
import { createClient } from "@/lib/supabase/server";
import { isVedettRouteFeatureEnabled } from "@/lib/vedett-route/config";
import HeroSearchForm from "@/components/HeroSearchForm";
import NearbyPlacesPanel from "@/components/NearbyPlacesPanel";
import AppDownloadBadges from "@/components/vedett-utvonal/AppDownloadBadges";

export default async function HomePage() {
  const supabase = await createClient();
  const [categories, places, programsResult, { user }, communityUnread] = await Promise.all([
    getCategories(),
    getApprovedPlaces(),
    supabase
      .from("programs")
      .select("id, name, location, event_date, description, url")
      .eq("status", "approved")
      .order("created_at", { ascending: false })
      .limit(3),
    getCurrentUserAndProfile(),
    getUnreadNotificationCount(),
  ]);
  const programs = programsResult.data ?? [];
  const cities = citiesFromPlaces(places);
  const countries = countriesFromPlaces(places);
  // A főoldali Védett Útvonal hero UGYANAZT a globális VEDETT_ROUTE_ENABLED
  // kill switch-et veszi figyelembe, mint a menüpont és az API route-ok
  // (lásd lib/vedett-route/config.ts) — nincs új, párhuzamos feature flag.
  const vedettRouteEnabled = isVedettRouteFeatureEnabled();

  return (
    <div>
      {/* HERO */}
      <section className="relative overflow-hidden bg-gradient-to-br from-sni-brand-navy via-[#195f80] to-sni-brand-teal">
        <div aria-hidden className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-white/5" />
        <div aria-hidden className="pointer-events-none absolute -left-24 bottom-0 h-64 w-64 rounded-full bg-white/5" />

        <div className="relative mx-auto max-w-4xl px-4 py-16 text-center sm:px-6 sm:py-24">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-1.5 text-sm font-semibold text-white">
            🏠 Biztonságos helyek minden családnak
          </div>
          <h1 className="text-3xl font-extrabold leading-tight text-white sm:text-5xl">
            VédettSarok —<br className="hidden sm:block" /> itt biztonságban vagy!
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base text-white/80 sm:text-lg">
            Autizmus- és ADHD-barát helyek, közösség és személyre szabott útvonaltervezés
            egyetlen, ingyenesen használható platformon.
          </p>

          <HeroSearchForm categories={categories} cities={cities} countries={countries} />

          {vedettRouteEnabled && (
            <div className="mt-3 flex justify-center">
              <Link
                href="/vedett-utvonal"
                className="inline-flex items-center gap-2 rounded-full border border-white/30 bg-white/10 px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-white/20"
              >
                <Compass size={16} aria-hidden="true" />
                Útvonalat tervezek
              </Link>
            </div>
          )}

          {/* Közelség gomb – csak bejelentkezett usernek */}
          {user && (
            <div className="mt-4 flex justify-center">
              <NearbyPlacesPanel places={places} categories={categories} />
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-white/70">
            <span>
              <strong className="font-bold text-white">{Math.floor(places.length / 5) * 5}+</strong> hely az adatbázisban
            </span>
            <span className="hidden sm:inline">·</span>
            <span>
              <strong className="font-bold text-white">{categories.length}</strong> kategória
            </span>
            <span className="hidden sm:inline">·</span>
            <span>
              <strong className="font-bold text-white">Ingyenes</strong> használat
            </span>
          </div>
        </div>
      </section>

      {/* VÉDETT ÚTVONAL HERO (2026-09-09; Round 9 B) rész: előrébb
          helyezve a kategória-szekció ELÉ, lásd riport 4. pont; a "Béta"
          megjelölés a C) rész szerint eltávolítva, lásd riport 6. pont) —
          a globális VEDETT_ROUTE_ENABLED flag mögött. */}
      {vedettRouteEnabled && (
        <section className="mx-auto max-w-5xl px-4 pb-4 pt-8 sm:px-6 sm:pt-12">
          <div className="relative overflow-hidden rounded-3xl border border-sni-brand-teal/20 bg-gradient-to-br from-sni-brand-teal/5 via-white to-sni-brand-navy/5 p-6 sm:p-8">
            {/* Branding (2026-09-20): logó szöveg helyett. */}
            <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-sni-brand-teal/15 px-3 py-1.5">
              <img src="/vedett-utvonal-logo-icon.png" alt="" aria-hidden="true" className="h-[22px] w-auto" />
              <img src="/vedett-utvonal-wordmark.png" alt="Védett Útvonal" className="h-[15.4px] w-auto sm:h-[17.6px]" />
            </div>

            <h2 className="text-xl font-bold text-gray-900 sm:text-2xl">
              Ne csak azt nézd, merre gyorsabb.
              <br className="hidden sm:block" /> Nézd azt is, merre könnyebb az út.
            </h2>

            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-gray-600 sm:text-base">
              A Védett Útvonal autista és ADHD-s embereknek, valamint érintett családoknak
              segít olyan útvonalat választani — Budapesten és azon kívül is —, amelynél nem
              csak az érkezési idő számít.
            </p>

            {/* Round 9, B) rész — a képességlista desktopon " · "
                elválasztással, mobilon tördelhetően (flex-wrap, gap-y),
                "valós idejű forgalmi adatok" a korábbi "valós idejű
                BKK-adatok" helyett (a szövegezés általánosabb lett, hiszen
                a Bubi/Volán/MÁV adatok is idetartoznak — a mögötte álló
                logika/adatforrás VÁLTOZATLAN). */}
            <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs font-medium text-gray-500 sm:text-sm">
              <span>Szenzoros terhelés</span>
              <span aria-hidden="true">·</span>
              <span>kevesebb átszállás</span>
              <span aria-hidden="true">·</span>
              <span>kevesebb gyaloglás</span>
              <span aria-hidden="true">·</span>
              <span>valós idejű forgalmi adatok</span>
              <span aria-hidden="true">·</span>
              <span>pihenőpontok</span>
              <span aria-hidden="true">·</span>
              <span>lépcsőmentes útvonal</span>
            </div>

            {/* Alkalmazásletöltés (2026-10-09): a meglévő CTA változatlan,
                a letöltési jelzések mobilon alatta, desktopon mellette. */}
            <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <Link
                href="/vedett-utvonal"
                className="inline-flex w-fit items-center gap-2 rounded-full bg-sni-brand-teal px-5 py-2.5 text-sm font-bold text-white shadow-md transition-all hover:bg-sni-brand-blue hover:shadow-lg"
              >
                <Compass size={16} />
                Megtervezem az útvonalam
                <ArrowRight size={16} />
              </Link>
              <AppDownloadBadges testId="homepage-app-download-badges" />
            </div>

            {/* Round 9, B) rész — a lábsor a specifikáció szerinti pontos
                szöveg ("BKK, MÁV, Volánbusz és MOL Bubi – Próbáld ki, és
                segíts a visszajelzéseddel még jobbá tenni."), a korábbi
                "Budapest · BKK · nyilvános béta" szöveg helyett (a "béta"
                szó is ezzel eltűnt innen). */}
            <p className="mt-4 text-xs text-gray-400">
              BKK, MÁV, Volánbusz és MOL Bubi – Próbáld ki, és segíts a visszajelzéseddel még jobbá tenni.
            </p>
          </div>
        </section>
      )}

      {/* CATEGORIES — Round 9, B) rész: ELŐZŐLEG ez volt a Védett Útvonal
          blokk ELŐTT, most UTÁNA (lásd fentebb és a végső riport 4.
          pontját). A blokk saját tartalma/logikája VÁLTOZATLAN. */}
      <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
        <h2 className="text-xl font-bold text-gray-900">Böngéssz kategória szerint</h2>
        <p className="mt-1 text-sm text-gray-500">Válassz egy kategóriát a szűrt találatokhoz</p>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {categories.map((c) => (
            <Link
              key={c.slug}
              href={`/helyek?kategoria=${c.slug}`}
              className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-gray-100 bg-white px-2 py-5 text-center shadow-soft transition-all duration-200 hover:-translate-y-1 hover:border-sni-brand-teal/40 hover:shadow-softHover min-h-[110px]"
            >
              <span className="text-4xl leading-none" aria-hidden>{c.icon}</span>
              <span className="line-clamp-2 text-[11px] font-semibold leading-tight text-gray-700">{c.name}</span>
            </Link>
          ))}
        </div>
      </section>

      {/* PROGRAMAJÁNLÓ */}
      {programs && programs.length > 0 && (
        <section className="mx-auto max-w-5xl px-4 pb-4 pt-2 sm:px-6">
          <div className="rounded-3xl bg-gradient-to-br from-violet-50 to-indigo-50 border border-indigo-100 p-6 sm:p-8">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div>
                <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
                  <CalendarDays size={22} className="text-indigo-500" />
                  Programajánló
                </h2>
                <p className="mt-0.5 text-sm text-gray-500">Autizmus- és ADHD-barát közelgő programok</p>
              </div>
              <Link
                href="/programajanlok"
                target="_blank"
                className="flex items-center gap-1 text-sm font-bold text-indigo-600 hover:text-indigo-800 transition-colors"
              >
                Összes program <ArrowRight size={16} />
              </Link>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {programs.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-col gap-2 rounded-2xl bg-white border border-indigo-100 px-4 py-4 shadow-soft"
                >
                  <p className="font-bold text-gray-900 leading-snug">{p.name}</p>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-500">
                    <span className="flex items-center gap-1"><MapPin size={12} />{p.location}</span>
                    <span className="flex items-center gap-1"><CalendarDays size={12} />{p.event_date}</span>
                  </div>
                  <p className="text-sm text-gray-600 line-clamp-2">{p.description}</p>
                  {p.url && (
                    <a
                      href={p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-auto flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline"
                    >
                      <ExternalLink size={12} /> Részletek
                    </a>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* KÖZÖSSÉGI PLATFORM SZEKCIÓ */}
      <section className="bg-gradient-to-br from-[#e8f7f7] to-[#d0f0ec] py-16 sm:py-20">
        <div className="mx-auto max-w-3xl px-4 text-center sm:px-6">
          <h2 className="text-3xl font-extrabold leading-tight text-sni-brand-navy sm:text-4xl">
            Kapcsolódj olyan emberekhez,<br className="hidden sm:block" />{" "}
            akik értik, milyen, amikor túl sok a világ.
          </h2>
          <p className="mx-auto mt-5 max-w-2xl text-base text-gray-600 sm:text-lg">
            A VédettSarok Közösségben szülők, érintett felnőttek és szakemberek találhatnak egymásra.
            Létrehozhatsz egy közösségi profilt, megjelenhetsz város vagy kerület szinten a térképen,
            és kapcsolatba léphetsz másokkal.
          </p>
          {/* Feature kártyák — 2×2 */}
          <div className="mt-10 grid gap-4 text-left sm:grid-cols-2">
            <div className="rounded-2xl bg-white/80 p-5 shadow-sm">
              <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sni-brand-teal/10">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5 text-sni-brand-teal" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 10.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1 1 15 0Z" />
                </svg>
              </div>
              <p className="font-bold text-gray-900">Közösségi térkép</p>
              <p className="mt-1 text-sm text-gray-500">Nézd meg, kik vannak a közeledben — város vagy kerület szinten, pontos cím nélkül.</p>
              <Link href="/kozosseg/terkep" className="mt-3 inline-block text-sm font-semibold text-sni-brand-teal hover:underline">Térkép megnyitása →</Link>
            </div>
            <div className="rounded-2xl bg-white/80 p-5 shadow-sm">
              <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sni-brand-teal/10">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5 text-sni-brand-teal" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z" />
                </svg>
              </div>
              <p className="flex items-center gap-2 font-bold text-gray-900">
                Kapcsolatok és chat
                {communityUnread > 0 && (
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white leading-none">
                    {communityUnread > 99 ? "99+" : communityUnread}
                  </span>
                )}
              </p>
              <p className="mt-1 text-sm text-gray-500">Jelöld ismerősnek azokat, akikkel kapcsolódni szeretnél. Elfogadás után privát chatben tudtok írni egymásnak.</p>
              <Link href="/kozosseg/kapcsolataim" className="mt-3 inline-block text-sm font-semibold text-sni-brand-teal hover:underline">Kapcsolataim →</Link>
            </div>
            <div className="rounded-2xl bg-white/80 p-5 shadow-sm">
              <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sni-brand-teal/10">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5 text-sni-brand-teal" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
                </svg>
              </div>
              <p className="font-bold text-gray-900">Tagok keresése</p>
              <p className="mt-1 text-sm text-gray-500">Keress szülőkre, érintett felnőttekre vagy szakemberekre — város, kerület vagy szerepkör szerint.</p>
              <Link href="/kozosseg/tagok" className="mt-3 inline-block text-sm font-semibold text-sni-brand-teal hover:underline">Tagok böngészése →</Link>
            </div>
            <div className="rounded-2xl bg-white/80 p-5 shadow-sm">
              <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sni-brand-teal/10">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5 text-sni-brand-teal" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487 18.549 2.8a1.875 1.875 0 1 1 2.651 2.651L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />
                </svg>
              </div>
              <p className="font-bold text-gray-900">Profilom szerkesztése</p>
              <p className="mt-1 text-sm text-gray-500">Állítsd be, mit osztasz meg magadról, és hogyan szeretnél megjelenni a közösségben.</p>
              <Link href="/kozosseg/profilom" className="mt-3 inline-block text-sm font-semibold text-sni-brand-teal hover:underline">Profilom →</Link>
            </div>
          </div>

          <div className="mx-auto mt-8 flex max-w-lg items-start gap-3 rounded-2xl bg-white/70 px-5 py-4 text-left text-sm text-gray-500 shadow-sm">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="mt-0.5 h-5 w-5 shrink-0 text-sni-brand-teal" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z" />
            </svg>
            <span>
              A közösségi profil teljesen önkéntes. Te döntöd el, mit osztasz meg, ki írhat neked,
              és szeretnél-e megjelenni a térképen. Pontos lakcímet nem jelenítünk meg.
            </span>
          </div>
        </div>
      </section>

      {/* BIZALOM / "Hogyan működik?" — az /ertekelesi-rendszer oldal rövid,
          főoldali összefoglalója (a teljes, jogilag pontos szöveg ott
          olvasható). Csak azt állítjuk, amit a rendszer ténylegesen tud:
          a helyeket közösségi tapasztalatok alapján ajánlják, ez NEM
          garancia arra, hogy egy hely mindenki számára megfelelő. */}
      <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
        <div className="rounded-3xl border border-gray-100 bg-white p-6 shadow-soft sm:p-8">
          <div className="flex items-center gap-2">
            <ShieldCheck className="text-sni-brand-teal" size={24} aria-hidden="true" />
            <h2 className="text-xl font-bold text-gray-900">Hogyan működik az értékelés?</h2>
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <div className="flex items-start gap-2 text-sm text-gray-600">
              <CheckCircle2 className="mt-0.5 shrink-0 text-sni-brand-teal" size={18} aria-hidden="true" />
              <span>A helyeket regisztrált felhasználók közösségi, valós tapasztalatai alapján ajánljuk — nem szerkesztői minősítés.</span>
            </div>
            <div className="flex items-start gap-2 text-sm text-gray-600">
              <XCircle className="mt-0.5 shrink-0 text-gray-400" size={18} aria-hidden="true" />
              <span>Egy hely szereplése NEM jelenti azt, hogy garantáltan autizmusbarát vagy mindenki számára megfelelő.</span>
            </div>
            <div className="flex items-start gap-2 text-sm text-gray-600">
              <Flag className="mt-0.5 shrink-0 text-sni-brand-teal" size={18} aria-hidden="true" />
              <span>Ha valamit hibásnak vagy problémásnak találsz, bármelyik hely oldaláról jelezheted.</span>
            </div>
          </div>
          <Link href="/ertekelesi-rendszer" className="mt-5 inline-block text-sm font-semibold text-sni-brand-teal hover:underline">
            Az értékelési rendszer részletei →
          </Link>
        </div>
      </section>

      {/* CTA */}
      <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-sni-brand-navy to-sni-brand-blue p-8 text-center sm:p-12">
          <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-white/5" />
          <HeartHandshake className="mx-auto text-sni-brand-teal" size={44} />
          <h2 className="mt-4 text-2xl font-bold text-white sm:text-3xl">
            Ismersz egy barátságos helyet?
          </h2>
          <p className="mx-auto mt-3 max-w-md text-base text-white/80">
            Segíts más családoknak! Minden beküldött hely egy-egy útkeresőnek könnyíti meg a mindennapokat.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <Link href="/uj-hely" className="inline-flex items-center gap-2 rounded-full bg-sni-brand-teal px-8 py-3.5 font-bold text-white transition-all hover:bg-white hover:text-sni-brand-navy">
              <MapPin size={18} /> Hely beküldése
            </Link>
            <Link href="/helyek" className="inline-flex items-center gap-2 rounded-full border-2 border-white/30 px-8 py-3.5 font-bold text-white transition-all hover:bg-white/10">
              Helyek böngészése
            </Link>
          </div>
        </div>
      </section>

      {/* PARTNER */}
      <section className="mx-auto max-w-5xl px-4 pb-12 pt-2 sm:px-6">
        <div className="flex flex-col items-center gap-4 rounded-3xl border border-gray-100 bg-white px-6 py-8 shadow-soft sm:flex-row sm:justify-center sm:gap-8">
          <p className="text-sm font-semibold text-gray-500 whitespace-nowrap">Szakmai tanácsadó partnerünk:</p>
          <a
            href="https://www.vadaskertiskola.hu/"
            target="_blank"
            rel="noopener noreferrer"
            className="transition-opacity hover:opacity-75"
          >
            <img
              src="https://files.site.forpsi.com/8f/e1/8fe1f8dc-27e2-4b90-8fbe-c37cb77711d6.png"
              alt="Vadaskert Általános Iskola"
              className="h-12 w-auto object-contain"
            />
          </a>
        </div>
      </section>
    </div>
  );
}
