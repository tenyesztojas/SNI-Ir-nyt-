# Next.js 14.2.35 → 15.5.31 – hatáselemzés (release candidate)

Commitok: `c9d248c` (függőség + hivatalos codemod + átmeneti réteg), `00900c9` (gyökér-layout async), `0b05298` (7 lint-hiba).
Üzleti logika, adatbázis és útvonal-tervezés nem változott. A Védett Család, a Védett Útvonal és a többi modul fájljai kizárólag
keretrendszer-kompatibilitási (mechanikus) változást kaptak.

## Változástípusok

| Típus | Mit | Hol |
|---|---|---|
| T1 – async route-paraméterek | `params`/`searchParams` Promise, `await`/`use()` (hivatalos `@next/codemod@15.5.31 next-async-request-api`) | 44 fájl, lásd alább |
| T2 – átmeneti szinkron réteg | `lib/next-compat/sync-request.ts`: `cookies()`/`headers()` szinkron elérése (`UnsafeUnwrapped*`, a Next 15-ben támogatott, elavult) | `lib/supabase/server.ts`, `lib/actions/auth.ts`, `app/api/account/delete/route.ts`, `components/vedett-utvonal/AppDownloadBadges.tsx` |
| T3 – valódi async | `await headers()` / `await cookies()` | `app/layout.tsx` (CSP-nonce, natív app jelölő) |
| T4 – `ssr:false` kliens-wrapperben | a Next 15 szerverkomponensben tiltja | `components/PlaceDetailMap.tsx` ← `app/helyek/[slug]/page.tsx` |
| T5 – lint (`no-html-link-for-pages`) | más útvonalra `next/link`; szűrőtörlés: natív GET-űrlap / `location.assign` (teljes újratöltés marad, a szűrőállapot nem ragad be) | 6 fájl |

## Modulonként (T1 fájlok)

| Modul | Fájl | Üzleti viselkedés | Igazoló teszt |
|---|---|---|---|
| Védett Karrier | 9 oldal (`hozzajarulas`, `kompatibilitas/[jobRoleId]`, `lehetosegek/[id]`, `munkakorcsaladok/[slug]`, munkáltatói `lehetosegek/[id]`, `lehetosegek/new`, `munkakorok/[id]`, `…/szerkesztes`, `preferencialap/megosztas/[token]`) | nem változott | Karrier 529/529, böngészős E2E (Windows, NOT_RUN) |
| Védett Útvonal / Helyek | `vedett-utvonal/page.tsx`, `helyek/*` (3), `admin/helyek/[id]/szerkesztes`, `PlaceDetailMap`, `AppDownloadBadges` | nem változott | Route 3146/3154 – a 8 hiba azonos a production `65ab770` 8 hibájával |
| Védett Család | `gyermek-meghivo/page.tsx` (`searchParams`) | nem változott | family 32/32 |
| Akadémia | 8 oldal (`admin/akademia/kurzusok/[id]/*`, `akademia/igazolas/[code]`, `akademia/meghivo/[token]/*`) | nem változott | build + tsc |
| Közösség | 6 oldal (`kozosseg/*`, `admin/kozosseg/felhasznaloi-jelentesek`) | nem változott | build + tsc |
| VédettMunka (lezárt) | 7 oldal | nem változott (élesben átirányítva) | Karrier legacy-sunset tesztek |
| Közös platform | `belepes`, `ertekeles/[placeId]`, `vedett-jelzes/*` (4), `admin/vedett-jelzes/[termek]`, `api/admin/programok/[id]`, `api/vedett-jelzes/qr/[token]`, `api/account/delete` | nem változott | security 18/18, hooks 5/5, rest-points 27/27 |

## Ellenőrizve

tsc 0 hiba · `next lint` 0 hiba (26 figyelmeztetés, mind korábbi) · `next build` PASS (lint és típusellenőrzés bekapcsolva) ·
React: az App Router a Next beépített React 19-ét használja; a telepített `react@18.3.1` a Pages-részekhez marad (peer-tartomány rendben).
Vercel: a `next.config.mjs`, a middleware (CSP-nonce, rate limit) és a Node-motor változatlan.

## Nyitott (nem blokkoló) technikai adósság

- T2 réteg: a Next 16 előtt modulonként valódi `await`-re cserélendő (a 4 hívási hely).
- Két közös teszt elvárása igazodott (`5b66c59`): `analytics-consent` (a Karrier F5 szándékos `send_page_view` változása – ez volt a
  9. Route-eltérés, a `65ab770` és a `8f3a4ed` között keletkezett), `map-rendering-fix` (a MapLibre 5 támogatja az adatvezérelt
  `line-dasharray`-t; a kód továbbra is statikus tömböt használ).
