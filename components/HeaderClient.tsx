"use client";

import Link from "next/link";
import { useState, useRef, useEffect } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { Menu, X, LogOut, ChevronDown, BookOpen, MapPin } from "lucide-react";
import { signOutAction } from "@/lib/actions/auth";
import AccessibilityButton from "@/components/accessibility/AccessibilityButton";

// ── Védett Helyek dropdown ──────────────────────────────────────────────────
const VEDETT_HELYEK = [
  { href: "/helyek",    label: "Helyek keresése" },
  { href: "/uj-hely",  label: "Hely beküldése" },
  { href: "/kedvencek", label: "Kedvenceim" },
];

// ── Tudásbázis dropdown ─────────────────────────────────────────────────────
const TUDASBAZIS = [
  { href: "/tudasbazis/autizmus",              label: "Mi az autizmus?" },
  { href: "/tudasbazis/adhd",                  label: "Mi az ADHD?" },
  { href: "/tudasbazis/emelt-csaladi-potlek",  label: "Emelt családi pótlék igénylése" },
  { href: "/tudasbazis/mak-kartya",            label: "MÁK-kártya igénylése" },
  { href: "/tudasbazis/gyod",                  label: "GYOD igénylése" },
  { href: "/tudasbazis/sni-tajekoztato",       label: "SNI tájékoztató" },
  { href: "/tudasbazis/iranytu-szolgaltatoknak", label: "Iránytű szolgáltatóknak" },
];

// ── Egyszerű top-level linkek ───────────────────────────────────────────────
const TOP_LINKS = [
  { href: "/kozosseg", label: "Közösség", newTab: false },
];

// Pilot/pre-launch linkek — adminnak mindig látható, teszternek ha hozzáférése van.
// key értékek: 'vedett-jelzes' | 'vedett-partner' | 'vedettmunka' | 'vedett_route_beta'
//
// PUBLIKUS, REGISZTRÁLT FELHASZNÁLÓI BÉTA (2026-09-09, korábbi zárt béta
// szakasz után): a "Védett Útvonal" bejegyzés `requiresFeatureFlag: true`
// -vel van megjelölve, mert ezt EGY TOVÁBBI globális kill switch is védi
// (VEDETT_ROUTE_ENABLED, lásd lib/vedett-route/config.ts
// isVedettRouteFeatureEnabled()) — a másik három pilot modulnak nincs ilyen
// globális flagje. A "Védett Útvonal" menüpont láthatósága ETTŐL A PONTTÓL
// KEZDVE NEM az admin/pilot_access grant-tól függ (lásd
// visiblePilotLinks lent, ahol a "vedett_route_beta" kulcs saját, admin-
// és grant-független szabályt kap) — csak a globális flagtől ÉS attól,
// hogy a felhasználó bejelentkezett-e. A grant-alapú `requiresFeatureFlag`
// mechanizmus és a `badge` mező a másik pilot modulokra és a jövőbeli
// visszaállásra (rollback) miatt megmarad. A menüpont sosem csak CSS-sel
// van elrejtve — a link elem maga nem is renderelődik le, ha nem látható.
// Round 9, "Béta megjelölés eltávolítása" kör: a `badge` mező mostantól
// EXPLICIT, opcionális típusként van deklarálva (nem a tömb-literálból
// inferáltan) — miután a "vedett_route_beta" bejegyzés badge: "BÉTA" mezője
// megszűnt, a négy bejegyzés shape-je azonossá vált, és TypeScript emiatt
// már NEM inferálna `badge?: string`-et a tömb elem-típusára (structural
// widening csak akkor ad opcionális mezőt, ha legalább egy elemen tényleg
// szerepel a mező) — a lenti `{ link.badge && (...) }` renderelő kód viszont
// VÁLTOZATLANUL hivatkozik rá a másik három pilot modul jövőbeli/esetleges
// badge-igénye miatt, ezért kell az explicit interfész.
interface PilotLink {
  key: string;
  href: string;
  label: string;
  requiresFeatureFlag: boolean;
  badge?: string;
}
const PILOT_LINKS: PilotLink[] = [
  { key: "vedett-jelzes",     href: "/vedett-jelzes",            label: "Védett Jelzés",  requiresFeatureFlag: false },
  { key: "vedett-partner",    href: "/szolgaltato/regisztracio", label: "Védett Partner", requiresFeatureFlag: false },
  { key: "vedettmunka",       href: "/vedett-karrier",           label: "Védett Karrier",  requiresFeatureFlag: false },
  { key: "vedett_route_beta", href: "/vedett-utvonal",           label: "Védett Útvonal", requiresFeatureFlag: true },
];

export default function HeaderClient({
  isLoggedIn,
  displayName,
  isAdmin,
  communityUnread = 0,
  pilotAccess = [],
  vedettRouteEnabled = false,
}: {
  isLoggedIn: boolean;
  displayName?: string | null;
  isAdmin: boolean;
  communityUnread?: number;
  pilotAccess?: string[];
  vedettRouteEnabled?: boolean;
}) {
  const visiblePilotLinks = PILOT_LINKS.filter((l) => {
    if (l.key === "vedett_route_beta") {
      // PUBLIKUS, REGISZTRÁLT FELHASZNÁLÓI BÉTA (2026-09-09): a korábbi
      // zárt béta szakasz admin/pilot_access grant-ellenőrzése itt lezárult
      // — mostantól MINDENKINEK látszik (bejelentkezve VAGY kijelentkezve
      // is), ha a globális kill switch be van kapcsolva: a Védett Útvonal
      // publikus bemutatóoldalt kapott (lásd app/vedett-utvonal/page.tsx),
      // a tényleges keresés/navigáció pedig továbbra is csak bejelentkezve
      // érhető el — ezt a menüpont láthatósága nem befolyásolja, az API/
      // route-szintű auth (lib/vedett-route/access.ts) attól függetlenül
      // érvényesül. A grant megjelenése (a lenti isAdmin ||
      // pilotAccess.includes(...) ág) NEM vonatkozik rá többé — az
      // "vedett_route_beta" pilot_access kulcs továbbra is létezik és
      // működik (backwards compatibility, admin/tesztelők kezelőfelülete),
      // de a menüpont láthatóságát már nem ez dönti el.
      return vedettRouteEnabled;
    }
    if (l.requiresFeatureFlag && !vedettRouteEnabled) return false;
    return isAdmin || pilotAccess.includes(l.key);
  });
  const [mobileOpen,    setMobileOpen]    = useState(false);
  const [vhDesktopOpen, setVhDesktopOpen] = useState(false);
  const [vhMobileOpen,  setVhMobileOpen]  = useState(false);
  const [tbDesktopOpen, setTbDesktopOpen] = useState(false);
  const [tbMobileOpen,  setTbMobileOpen]  = useState(false);

  const vhRef = useRef<HTMLDivElement>(null);
  const tbRef = useRef<HTMLDivElement>(null);

  // Kattintáson kívül zárja be a desktop dropdownokat
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (vhRef.current && !vhRef.current.contains(e.target as Node)) setVhDesktopOpen(false);
      if (tbRef.current && !tbRef.current.contains(e.target as Node)) setTbDesktopOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Escape billentyű — mindkét dropdown bezárul
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") { setVhDesktopOpen(false); setTbDesktopOpen(false); }
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, []);

  const closeMobile = () => setMobileOpen(false);

  // VÉDETT ÚTVONAL NAVIGATION-ONLY PWA sprint (2026-09-21), 7. pont —
  // VédettSarok PWA -> Védett Útvonal handoff. Szabványos, megbízható
  // jelzést használ (display-mode: standalone / iOS navigator.standalone),
  // NEM egy "másik PWA telepítve van-e" hacket. Ha a felhasználó éppen a
  // telepített VédettSarok PWA-ban van, a "Védett Útvonal" pilot linkre
  // kattintva a dedikált PWA shellre (/vedett-utvonal/app) irányítjuk;
  // egyébként (normál böngésző tab) a href VÁLTOZATLANUL a normál
  // /vedett-utvonal oldalra visz.
  function handlePilotLinkClick(e: ReactMouseEvent<HTMLAnchorElement>, linkKey: string) {
    if (linkKey !== "vedett_route_beta") return;
    if (typeof window === "undefined") return;
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (!standalone) return;
    e.preventDefault();
    (window as Window & { gtag?: (...args: unknown[]) => void }).gtag?.(
      "event",
      "vedettsarok_pwa_to_vedett_utvonal_handoff",
      { source_surface: "vedettsarok_pwa", target_surface: "vedett_utvonal" },
    );
    window.location.href = "/vedett-utvonal/app";
  }

  return (
    <header className="sticky top-0 z-40 bg-white shadow-md">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">

        {/* Logó */}
        <Link href="/" className="flex shrink-0 items-center" onClick={closeMobile}>
          <img src="/logo.png" alt="VédettSarok" className="h-10 w-auto" />
        </Link>

        {/* ── DESKTOP navigáció ──────────────────────────────────────── */}
        {/* Megjelenítési javítás (F11/B-10, 2026-12-29): a teljes vízszintes menü csak lg (1024 CSS px) felett
            jelenik meg, és ott is tördelhető (flex-wrap) – 200%-os nagyításnál (pl. 1280 px → 640 CSS px) és
            tableten a mobilmenü látszik, így a fejléc nem lóg túl. Üzleti logika (láthatóság, linkek) változatlan. */}
        <nav aria-label="Fő navigáció" className="hidden min-w-0 flex-wrap items-center justify-end gap-1 whitespace-nowrap lg:flex">

          {/* 1. Védett Helyek dropdown */}
          <div className="relative" ref={vhRef}>
            <button
              onClick={() => setVhDesktopOpen((v) => !v)}
              aria-expanded={vhDesktopOpen}
              aria-controls="vh-dropdown"
              className="flex items-center gap-1 rounded-full px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 hover:text-sni-brand-blue"
            >
              <MapPin size={15} />
              Védett Helyek
              <ChevronDown
                size={14}
                className={`transition-transform duration-200 ${vhDesktopOpen ? "rotate-180" : ""}`}
              />
            </button>
            {vhDesktopOpen && (
              <div
                id="vh-dropdown"
                role="menu"
                className="absolute left-0 top-full z-50 mt-2 w-52 whitespace-normal rounded-2xl border border-gray-100 bg-white py-2 shadow-xl"
              >
                {VEDETT_HELYEK.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    role="menuitem"
                    onClick={() => setVhDesktopOpen(false)}
                    className="block px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 hover:text-sni-brand-blue focus:outline-none focus:bg-gray-50"
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            )}
          </div>

          {/* 2. Pilot linkek — adminnak mindig, teszternek ha van hozzáférése */}
          {visiblePilotLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={(e) => handlePilotLinkClick(e, link.key)}
              className="relative flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold text-teal-800 transition-colors hover:bg-sni-brand-teal/10"
            >
              {link.label}
              {link.badge && (
                <span className="rounded bg-sni-brand-teal/15 px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none text-teal-900">
                  {link.badge}
                </span>
              )}
            </Link>
          ))}

          {/* 3. Közösség, Programajánló */}
          {TOP_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              target={link.newTab ? "_blank" : undefined}
              rel={link.newTab ? "noopener noreferrer" : undefined}
              className="relative rounded-full px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 hover:text-sni-brand-blue"
            >
              {link.label}
              {link.href === "/kozosseg" && communityUnread > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white leading-none">
                  {communityUnread > 99 ? "99+" : communityUnread}
                </span>
              )}
            </Link>
          ))}

          {/* 4. Tudásbázis dropdown */}
          <div className="relative" ref={tbRef}>
            <button
              onClick={() => setTbDesktopOpen((v) => !v)}
              aria-expanded={tbDesktopOpen}
              aria-controls="tb-dropdown"
              className="flex items-center gap-1 rounded-full px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 hover:text-sni-brand-blue"
            >
              <BookOpen size={15} />
              Tudásbázis
              <ChevronDown
                size={14}
                className={`transition-transform duration-200 ${tbDesktopOpen ? "rotate-180" : ""}`}
              />
            </button>
            {tbDesktopOpen && (
              <div
                id="tb-dropdown"
                role="menu"
                className="absolute right-0 top-full z-50 mt-2 w-64 whitespace-normal rounded-2xl border border-gray-100 bg-white py-2 shadow-xl"
              >
                {TUDASBAZIS.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    role="menuitem"
                    onClick={() => setTbDesktopOpen(false)}
                    className="block px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 hover:text-sni-brand-blue focus:outline-none focus:bg-gray-50"
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            )}
          </div>

          {/* 5. Auth: profil név → Admin (ha admin) → kilépés VAGY belépés */}
          {isLoggedIn ? (
            <>
              <Link
                href="/profil"
                className="ml-1 rounded-full px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 hover:text-sni-brand-blue"
              >
                {displayName ?? "Profilom"}
              </Link>
              {isAdmin && (
                <Link
                  href="/admin"
                  className="rounded-full px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 hover:text-sni-brand-blue"
                >
                  Admin
                </Link>
              )}
              <form action={signOutAction}>
                <button
                  type="submit"
                  className="ml-1 inline-flex items-center gap-1.5 rounded-full border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-50"
                >
                  <LogOut size={15} /> Kilépés
                </button>
              </form>
            </>
          ) : (
            <Link
              href="/belepes"
              className="ml-2 inline-flex items-center rounded-full bg-sni-brand-teal px-5 py-2 text-sm font-bold text-sni-brand-navy shadow-md transition-all hover:bg-sni-brand-navy hover:text-white hover:shadow-lg"
            >
              Belépés
            </Link>
          )}

          {/* Akadálymentességi gomb */}
          <div className="ml-2">
            <AccessibilityButton />
          </div>
        </nav>

        {/* ── Hamburger + akadálymentességi gomb — mobil ────────────── */}
        <div className="flex shrink-0 items-center gap-2 lg:hidden">
          <AccessibilityButton />
          <div className="relative">
            <button
              className="rounded-full p-2 text-gray-700 transition hover:bg-gray-100"
              aria-label={mobileOpen ? "Menü bezárása" : "Menü megnyitása"}
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen((v) => !v)}
            >
              {mobileOpen ? <X size={24} /> : <Menu size={24} />}
            </button>
            {!mobileOpen && communityUnread > 0 && (
              <span className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-bold text-white leading-none">
                {communityUnread > 99 ? "99+" : communityUnread}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* ── MOBIL menü ─────────────────────────────────────────────────── */}
      {mobileOpen && (
        <nav aria-label="Mobil navigáció" className="max-h-[calc(100dvh-5.5rem)] overflow-y-auto overscroll-contain border-t border-gray-100 bg-white px-4 pb-4 lg:hidden">
          <div className="flex flex-col gap-1 pt-2">

            {/* Védett Helyek accordion */}
            <div>
              <button
                onClick={() => setVhMobileOpen((v) => !v)}
                aria-expanded={vhMobileOpen}
                aria-controls="vh-mobile"
                className="flex w-full items-center justify-between rounded-xl px-4 py-3 text-base font-semibold text-gray-700 hover:bg-gray-50"
              >
                <span className="flex items-center gap-2">
                  <MapPin size={18} className="text-sni-brand-teal" />
                  Védett Helyek
                </span>
                <ChevronDown
                  size={18}
                  className={`text-gray-400 transition-transform duration-200 ${vhMobileOpen ? "rotate-180" : ""}`}
                />
              </button>
              {vhMobileOpen && (
                <div id="vh-mobile" className="ml-4 flex flex-col gap-0.5 border-l-2 border-sni-brand-teal/30 pl-3">
                  {VEDETT_HELYEK.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={closeMobile}
                      className="rounded-lg px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 hover:text-sni-brand-blue"
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* Top-level linkek */}
            {TOP_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                target={link.newTab ? "_blank" : undefined}
                rel={link.newTab ? "noopener noreferrer" : undefined}
                onClick={closeMobile}
                className="relative flex items-center justify-between rounded-xl px-4 py-3 text-base font-semibold text-gray-700 hover:bg-gray-50 hover:text-sni-brand-blue"
              >
                {link.label}
                {link.href === "/kozosseg" && communityUnread > 0 && (
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white leading-none">
                    {communityUnread > 99 ? "99+" : communityUnread}
                  </span>
                )}
              </Link>
            ))}

            {/* Pilot linkek — adminnak mindig, teszternek ha van hozzáférése */}
            {visiblePilotLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={(e) => { handlePilotLinkClick(e, link.key); closeMobile(); }}
                className="flex items-center gap-1.5 rounded-xl px-4 py-3 text-base font-semibold text-teal-800 hover:bg-sni-brand-teal/10"
              >
                {link.label}
                {link.badge && (
                  <span className="rounded bg-sni-brand-teal/15 px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none text-teal-900">
                    {link.badge}
                  </span>
                )}
              </Link>
            ))}

            {/* Tudásbázis accordion */}
            <div>
              <button
                onClick={() => setTbMobileOpen((v) => !v)}
                aria-expanded={tbMobileOpen}
                aria-controls="tb-mobile"
                className="flex w-full items-center justify-between rounded-xl px-4 py-3 text-base font-semibold text-gray-700 hover:bg-gray-50"
              >
                <span className="flex items-center gap-2">
                  <BookOpen size={18} className="text-sni-brand-teal" />
                  Tudásbázis
                </span>
                <ChevronDown
                  size={18}
                  className={`text-gray-400 transition-transform duration-200 ${tbMobileOpen ? "rotate-180" : ""}`}
                />
              </button>
              {tbMobileOpen && (
                <div id="tb-mobile" className="ml-4 flex flex-col gap-0.5 border-l-2 border-sni-brand-teal/30 pl-3">
                  {TUDASBAZIS.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => { closeMobile(); setTbMobileOpen(false); }}
                      className="rounded-lg px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 hover:text-sni-brand-blue"
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* Auth mobil: profil → Admin (ha admin) → Kilépés */}
            {isLoggedIn ? (
              <>
                <Link
                  href="/profil"
                  onClick={closeMobile}
                  className="rounded-xl px-4 py-3 text-base font-semibold text-sni-brand-navy"
                >
                  {displayName ?? "Profilom"}
                </Link>
                {isAdmin && (
                  <Link
                    href="/admin"
                    onClick={closeMobile}
                    className="rounded-xl px-4 py-3 text-base font-semibold text-gray-700 hover:bg-gray-50"
                  >
                    Admin
                  </Link>
                )}
                <form action={signOutAction}>
                  <button
                    type="submit"
                    className="w-full rounded-xl px-4 py-3 text-left text-base font-semibold text-red-700"
                  >
                    Kijelentkezés
                  </button>
                </form>
              </>
            ) : (
              <Link
                href="/belepes"
                onClick={closeMobile}
                className="mt-2 flex items-center justify-center rounded-full bg-sni-brand-teal py-3 text-base font-bold text-sni-brand-navy"
              >
                Belépés / Regisztráció
              </Link>
            )}
          </div>
        </nav>
      )}
    </header>
  );
}
