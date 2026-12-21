# Önálló platformbiztonsági release-jelölt – `security/next15-standalone`

Alap: production `65ab770`. Tartalom: Next.js 15 (biztonsági frissítés), React 19, a közös async request API-javítás
(`cookies()`/`headers()` valódi `await`-tel, a szinkron shim nélkül), MapLibre 5-, Zod 4-kompatibilitás. **Nincs benne Karrier
adatbázis-migráció és új Karrier-funkció**; a Karrier jogi élesítésétől független.

## Bizonyítékok (2026-12-21, Linux konténer, helyi Docker – LOCAL-DOCKER, nem hosztolt, nem Windows)

| Ellenőrzés | Eredmény |
|---|---|
| npm ci · tsc · lint · production build | PASS · 0 hiba · 0 hiba · PASS |
| Teljes unit-készlet | 3615/3623 – a 8 hiba név szerint azonos a production-alapvonallal (65ab770), új regresszió nincs |
| Production függőségi audit | 0 critical, 0 high, 3 moderate, 4 low |
| Platformséma (izolált, `run-platform-local.sh`) | a repó `schema.sql` + 54 migrációs fájl, 54/54 (függőségtudatos, 2 menet), PG 17.6.1.127 |
| Böngészős platform-smoke (asztali + mobil, `next start`) | **34 PASS, 0 FAIL, 6 BLOCKED** (2026-12-22: +OAuth-indítás PKCE-vel); szervernapló: 0 × 5xx, 0 × „should be awaited” |
| MapLibre 5.24.2 + éles CSP harness (`maplibre-csp-harness.mjs`, asztali + mobil) | **16 PASS, 0 FAIL**; negatív kontroll (nonce nélkül): 12 FAIL – a harness valóban jelez |

Smoke-tételek: főoldal 200 (5xx/böngészőhiba nélkül) · CSP, X-Frame-Options, nosniff · belépés helyi GoTrue-val, auth-cookie
(path=/, SameSite=Lax) · nem admin kizárva az adminból · admin eléri · érzékeny útvonal privát cache · Védett Útvonal munkafelület ·
Védett Család oldal · Közösség, Akadémia, Helyek, Tudásbázis · session-frissítés lejárt (30 mp-es) access tokennel · kijelentkezés
(cookie törlődik) · OAuth callback érvénytelen kóddal kezelt · Zod 4 magyar hibaüzenet (admin útvonal-API).

**A hat korábbi BLOCKED tétel (3 × asztali + mobil) állapota 2026-12-22-én:**

| Tétel | Helyben (0 Ft) | Ami marad |
|---|---|---|
| OAuth | **PASS**: a Google-gomb PKCE-s `/auth/v1/authorize` kérést indít (`provider=google`, `code_challenge`, S256, `redirect_to=/auth/callback`), a code-verifier süti létrejön; érvénytelen callback-kód kezelt | valódi Google-visszairányítás → **postflight** (a Google bejelentkező oldaláig, fiók nélkül); teljes belépés valódi fiókkal: tulajdonosi kézi próba |
| MapLibre-renderelés | **PASS** (izolált harness): MapLibre 5 az éles CSP-vel (nonce + strict-dynamic), Web Worker, WebGL, az alkalmazás vezérlői | az alkalmazáson belüli térkép admin geokódolás után jelenik meg → tulajdonosi kézi próba adminként |
| Térképcsempék / útvonaltervező | NOT_RUN: a külső hosztok ebből a környezetből nem érhetők el | **postflight**: style.json + TileJSON, letöltés az oldal CSP-je alatt |

Mindhárom marad BLOCKED-ként a smoke-ban (nem minősül PASS-nak); a fenti helyi bizonyíték külön kategória (LOCAL-HARNESS).
**NOT_RUN**: Windows-futtatás; hosztolt teszt; e-mail-küldés.

Helyi kapcsolók (csak a tesztfolyamatban): `RATE_LIMIT_ENV=development`, `VEDETT_ROUTE_ENABLED=true`. A szintetikus fiókok
`*.invalid` címűek; production- vagy Védett Család-tesztprojekt nem érintett.

## Lezárás: production 1f7170c (2026-12-22) – munkacsomag LEZÁRVA

| Ellenőrzés | Eredmény | Bizonyítékkategória |
|---|---|---|
| GitHub `main` = Vercel production | 1f7170c = `dpl_9Tg9FXLj6f2B7ih97G2eSFBuuHYg` READY; `www.vedettsarok.hu` alias erre mutat | PRODUCTION (Vercel API) |
| Postflight (`postflight-security.mjs`) | **20/20 PASS**, kritikus FAIL 0 (CSP-sértés nincs) | PRODUCTION-RO |
| Runtime-hibák a release után | új hibacsoport nincs; egyetlen, 2026-09 óta meglévő csoport (`route_service` 404) – lásd `docs/vedett-route/KNOWN_ISSUE_ROUTE_SERVICE_404.md` | PRODUCTION (Vercel API) |
| Google-bejelentkezés valódi fiókkal | **sikeres** – tulajdonosi visszaigazolás | OWNER-MANUAL |
| Védett Útvonal térképes útvonaltervezés | **sikeres** – tulajdonosi visszaigazolás | OWNER-MANUAL |

A helyi platform-smoke 6 BLOCKED tétele a LOCAL kategóriában **BLOCKED marad** (nem minősül utólag PASS-nak); a fenti
production- és tulajdonosi bizonyíték külön kategória. Megfigyelési ablak: a promote után 30 perc runtime-hiba-ellenőrzés.

**30 perces runtime-megfigyelés – végleges eredmény (2026-12-21 08:01–08:32 UTC, Vercel `get_runtime_errors`):** egyetlen
hibacsoport, a régi `route_service` 404 (9 esemény 08:07–08:08 között, a tulajdonosi térképteszt idején; első előfordulás
2026-09-21, a korábbi deploymenten is). Új hibacsoport, 5xx vagy kritikus hiba: **nincs** → rollback-feltétel nem teljesült.
**Végleges státusz: a security release (1f7170c) LEZÁRVA, PASS.** A 404-es hiba ebben a munkacsomagban nem módosul.

## Esemény: 985429a élesítés és rollback (2026-12-22)

- 985429a → `main` (fast-forward), Vercel production `dpl_2zspSWp78LJVVfVCA2YGDU8a9w1v` READY, commit egyezett.
- Postflight: 18/20 – **kritikus FAIL**: `/vedett-utvonal` asztali + mobil: CSP `script-src eval` sértés.
- Rollback-feltétel → Vercel Instant Rollback `dpl_2oArkCQvhz9fXoE8sY5dEJGr8LUB` (65ab770); utána postflight **20/20 PASS**.
- Ok: a Zod 4 JIT-képesség próbája (`Function("")`) – a CSP blokkolja, a Zod csendben JIT nélkül fut tovább; funkcionális
  hiba nem volt, de minden oldalbetöltés CSP-sértést okozott. A helyi smoke nem figyelte a CSP-sértéseket.
- Javítás: `instrumentation-client.ts` → `z.config({ jitless: true })` (a CSP nem lazul). Új smoke-ellenőrzés: CSP-sértés
  a teljes bejárásban; negatív kontroll (javítás nélkül) 4 FAIL, javítással **38 PASS / 0 FAIL / 6 BLOCKED**; teljes unit
  3617/3625, a 8 hiba = alapvonal; regressziós teszt: `__tests__/security/zod-jitless-csp.test.ts`.
- Állapot: GitHub `main` = 985429a, production = 65ab770 (Instant Rollback aktív → a Vercel új `main`-deploymentet nem
  léptet elő automatikusan). Újrakiadás: a javító commit fast-forward pushja, a kész deployment kézi előléptetése
  (promote) a postflight-kapuval, külön jóváhagyással.

## Telepítés (egyetlen tulajdonosi jóváhagyás után – most NEM történik)

Production most: GitHub `main` = Vercel production = `65ab770` (`dpl_2oArkCQvhz9fXoE8sY5dEJGr8LUB`, READY, rollback-jelölt).

1. `bash scripts/platform-test/release-security.sh <sha>` – kapuk dry-runban: remote `main` = 65ab770, fast-forward, nincs
   `supabase/` változás, tiszta munkakönyvtár, `git push --dry-run`.
2. `… --execute` – **kizárólag** `<sha>:refs/heads/main` (nincs force push). **Nincs külön ág-push és Preview-deploy**:
   a Preview környezet a Védett Család hosztolt tesztprojektjére mutat, amelyet ez a release nem használhat.
3. Vercel: production deployment READY és `githubCommitSha` = `<sha>`; redundáns kézi deploy nem indul.
4. `node scripts/platform-test/postflight-security.mjs --base https://vedettsarok.hu` (csak olvas; kilépési kód 1 = rollback-feltétel).
   **Alapvonal a jelenlegi productionön (65ab770), 2026-12-22: 20/20 PASS, kritikus FAIL 0** – a szkript validált; a release
   utáni futásnak ugyanezt kell adnia (a kanonikus `www.` hosztot magától követi).
5. Vercel `get_runtime_errors` 30 percig; tulajdonosi kézi próba: Google-belépés valódi fiókkal, adminként egy útvonal-keresés térképpel.
6. Adatbázis-változás **nincs**.

## Rollback

STOP/rollback-feltétel: postflight kritikus FAIL · új 5xx a runtime-hibákban · belépés/OAuth hiba · CSP-sértés · térkép nem tölt be.

1. Vercel **Instant Rollback** az előző production deploymentre (`dpl_2oArkCQvhz9fXoE8sY5dEJGr8LUB`, 65ab770) – azonnali, build nélkül.
2. Fontos: Instant Rollback után a Vercel a további `main`-pusht **nem lépteti automatikusan** productionbe, amíg a rollbackot
   vissza nem vonják. Ezért a Git-összehangolás: `git revert --no-commit 65ab770..<sha>` → egy revert-commit a `main`-re
   (fast-forward, nincs force push), majd a Vercelben a rollback feloldása / az új deployment előléptetése, ha az READY.
3. A rollback a 65ab770 ismert Next 14-sérülékenységeit visszahozza → az előre megadott jóváhagyás csak a fenti feltételekre szól.
