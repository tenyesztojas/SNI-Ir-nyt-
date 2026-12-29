import { fileURLToPath } from 'node:url'
/** @type {import('next').NextConfig} */

// ─────────────────────────────────────────────────────────────────────────────
// Content-Security-Policy → MIDDLEWARE-BE KÖLTÖZÖTT (middleware.ts)
//
// A CSP requestenként egyedi nonce-t tartalmaz (script-src 'nonce-...' + 'strict-dynamic').
// Statikus next.config.mjs headerekben nonce nem alkalmazható.
// A middleware minden kérésre beállítja a CSP headert.
//
// A többi biztonsági header itt marad (nem igényel per-request adatot).
// Duplikáció elkerülése: a middleware is beállítja ezeket, de next.config.mjs
// fallback-ként megőrzi – ez redundáns de nem ütköző.
// ─────────────────────────────────────────────────────────────────────────────

const securityHeaders = [
  // Clickjacking ellen
  { key: "X-Frame-Options", value: "DENY" },
  // MIME-sniffing ellen
  { key: "X-Content-Type-Options", value: "nosniff" },
  // XSS védelem (régi böngészőknek)
  { key: "X-XSS-Protection", value: "1; mode=block" },
  // Referrer szivárgás ellen (share-token route miatt különösen fontos)
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // HTTPS kényszer (1 év, aldomainek is)
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains; preload" },
  // Felesleges böngészőfunkciók tiltása
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(self), interest-cohort=()",
  },
  // CSP NEM KERÜL IDE – a middleware.ts kezeli nonce-alapon
];

// /vedettkarrier/* → /vedettmunka/* átirányítás (publikus névváltozás)
const VEDETTKARRIER_REDIRECTS = [
  "allasok",
  "allasok/:id*",
  "munkaltatok",
  "munkaltatoi-regisztracio",
  "hirdetes-feladas",
  "oneletrajz",
  "oneletrajz/szerkeszto",
  "ertesito",
  "karrieriranytu",
  "jelentkezes/:jobId*",
  "munkaprofil",
  "admin/:path*",
].map((path) => ({
  source: `/vedettkarrier/${path}`,
  destination: `/vedettmunka/${path}`,
  permanent: false,
}));

// F2 – a régi VédettMunka oldalai megszűntek (lib/vedettmunka/closure.ts). Funkcionálisan megfelelő
// Védett Karrier oldalra irányítunk; ahol nincs megfelelő új funkció, a megszűnési tájékoztatóra.
// Ideiglenes (307) átirányítás, hogy a kivezetés visszaállítható maradjon.
const VK_HOME = "/vedett-karrier";
const VK_SUNSET = "/vedett-karrier/vedettmunka-megszunt";
const LEGACY_VEDETTMUNKA_REDIRECTS = [
  ["/vedettmunka", VK_HOME],
  ["/vedettmunka/allasok", "/vedett-karrier/lehetosegek"],
  ["/vedettmunka/allasok/:id*", "/vedett-karrier/lehetosegek"],
  ["/vedettmunka/karrieriranytu", "/vedett-karrier/karrieriranytu"],
  ["/vedettmunka/munkaprofil", "/vedett-karrier/munkaprofil"],
  ["/vedettmunka/munkaltatok", "/vedett-karrier/munkaltato"],
  ["/vedettmunka/munkaltatoi-regisztracio", "/vedett-karrier/munkaltato/regisztracio"],
  ["/vedettmunka/hirdetes-feladas/:path*", "/vedett-karrier/munkaltato"],
  ["/vedettmunka/oneletrajz/:path*", VK_SUNSET],
  ["/vedettmunka/ertesito", VK_SUNSET],
  ["/vedettmunka/jelentkezes/:path*", VK_SUNSET],
  ["/vedettmunka/:path*", VK_SUNSET],
  ["/admin/vedettmunka/:path*", "/admin/vedett-karrier/munkaltatok"],
  ["/vedettkarrier", VK_HOME],
].map(([source, destination]) => ({ source, destination, permanent: false }));

// F25.6: a workspace-gyökér rögzítése a projekt mappájára. Egy beágyazott, izolált worktree-ben (a master runner
// .vk-test-env\wt-master mappája) a Next különben a szülő repó package-lock.json-ját találná meg, és azt választaná
// gyökérnek (nem izolált build). Vercelen és normál checkoutban ez azonos az alapértelmezéssel (egyetlen lockfile).
const projectRoot = fileURLToPath(new URL('.', import.meta.url))

const nextConfig = {
  outputFileTracingRoot: projectRoot,
  async redirects() {
    return [
      ...LEGACY_VEDETTMUNKA_REDIRECTS,
      // /vedettkarrier/* → /vedettmunka/* → (fenti szabályok) Védett Karrier
      ...VEDETTKARRIER_REDIRECTS,
    ];
  },

  async headers() {
    return [
      {
        // Minden oldalra alkalmazzuk
        source: "/(.*)",
        headers: securityHeaders,
      },
      // F5 – Védett Karrier személyes és megosztási oldalak: nem gyorsítótárazható, nem indexelhető,
      // nem küld hivatkozót (a token ne szivárogjon Referer fejlécben).
      ...["/vedett-karrier/preferencialap/:path*", "/vedett-karrier/munkaprofil", "/vedett-karrier/kepessegek",
          "/vedett-karrier/karrieriranytu", "/vedett-karrier/kompatibilitas/:path*", "/vedett-karrier/hozzajarulas"].map((source) => ({
        source,
        headers: [
          { key: "Cache-Control", value: "no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      })),
    ];
  },
};

export default nextConfig;
