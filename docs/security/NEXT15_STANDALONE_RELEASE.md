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
| Böngészős platform-smoke (asztali + mobil, `next start`) | **32 PASS, 0 FAIL, 6 BLOCKED**; szervernapló: 0 × 5xx |

Smoke-tételek: főoldal 200 (5xx/böngészőhiba nélkül) · CSP, X-Frame-Options, nosniff · belépés helyi GoTrue-val, auth-cookie
(path=/, SameSite=Lax) · nem admin kizárva az adminból · admin eléri · érzékeny útvonal privát cache · Védett Útvonal munkafelület ·
Védett Család oldal · Közösség, Akadémia, Helyek, Tudásbázis · session-frissítés lejárt (30 mp-es) access tokennel · kijelentkezés
(cookie törlődik) · OAuth callback érvénytelen kóddal kezelt · Zod 4 magyar hibaüzenet (admin útvonal-API).

**BLOCKED** (külső szolgáltató szükséges): valódi Google/GitHub/Apple OAuth · térképcsempék és útvonaltervező · a MapLibre-térkép
böngészős renderelése (csak geokódolási/útvonal-válasz után jelenik meg; a MapLibre 5 kompatibilitást unit teszt fedi).
**NOT_RUN**: Windows-futtatás; hosztolt teszt; e-mail-küldés.

Helyi kapcsolók (csak a tesztfolyamatban): `RATE_LIMIT_ENV=development`, `VEDETT_ROUTE_ENABLED=true`. A szintetikus fiókok
`*.invalid` címűek; production- vagy Védett Család-tesztprojekt nem érintett.

## Telepítés (külön tulajdonosi jóváhagyással – most NEM történik)

1. Tulajdonosi jóváhagyás a `security/next15-standalone` HEAD commitjára.
2. Push → Vercel preview (a Preview izoláció a Család-tesztprojektre mutat) → preview-smoke.
3. Fast-forward a `main`-re (nincs force push) → Vercel production → `get_runtime_errors` 30 percig.
4. Adatbázis-változás **nincs**.

## Rollback

Adatbázis nélküli release, ezért a visszaállítás a Vercelben az előző production deployment (`65ab770`) visszaléptetése
(Instant Rollback), majd `main` revert-commit (nincs force push). A rollback a 65ab770 ismert, Next 14-es sérülékenységeit
visszahozza – ezért külön tulajdonosi döntés. STOP-feltétel: új 5xx a runtime-hibákban, belépési/OAuth hiba, CSP-sértés.
