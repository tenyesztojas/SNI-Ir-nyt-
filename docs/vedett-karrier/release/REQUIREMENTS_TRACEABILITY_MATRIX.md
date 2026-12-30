# Védett Karrier 1.0 – követelmény → megvalósítás → teszt nyomonkövetési mátrix (F26)

Állapotkódok: **VERIFIED** (megvalósítva és ténylegesen futó teszt igazolja) · **IMPLEMENTED** (megvalósítva, teszt részleges) ·
**PARTIAL** · **MISSING** · **BLOCKED** (külső feltétel) · **N/A**. Prioritás: P0 = nyilvános indulás feltétele, P1 = erősen javasolt.
Bizonyítékok: a tesztnevek a `run-local-docker.sh` / `run-e2e-windows.ps1` lépései; a számok a végső integrált futásból
(FINAL_TEST_EVIDENCE.json). Natív Windows-eredmény ebben a fázisban NEM áll rendelkezésre (B-01).

| ID | Követelmény | P | Megvalósítás | Teszt / bizonyíték | Állapot |
|---|---|---|---|---|---|
| F27.1 | Függő admin mobil teszt nem akaszthatja meg a futást | P0 | `_watchdog.mjs` (withTimeout, kemény határidő, WATCHDOG/124), admin E2E korlátos evaluate/navigáció | `vk-watchdog-f27` unit 4/4; admin E2E 84/84 helyben | VERIFIED (Linux) |
| F27.2 | Csoport- és esetkorlát, START/PASS/FAIL, atomi részeredmény, első hiba megőrzése | P0 | `ResultLog`, `caseStart`, Run-Step watchdog-előtöltés (csoportkorlát − 120 s) | unit; `e2e-results/*/results.json` | VERIFIED (Linux) |
| F27.3 | Korlátos leállítás, életjel, QuickEdit-fagyás kizárása | P0 | taskkill Start-Process + 30 s + folyamatonkénti Kill; `e2e-heartbeat.json`; `_quickedit.ps1` (runner, E2E, indító) | statikus unit; pwsh-parser; natív Windows-futás **nincs** | IMPLEMENTED (Windows igazolás: B-01) |
| F27.4 | Gyökérok elkülönítése | P0 | Bizonyított: a futtató 1800 s-os lépéskorlátja nem érvényesült (korlátlan `taskkill` + utólagos `WaitForExit()`), ezért a 7200 s-os master-korlát lőtt. Hipotézis (diag-ZIP nélkül nem igazolt): a böngészőoldal fő szála / konzol-QuickEdit blokkolt a `/lehetosegek` mobil nézetnél | — | hipotézis jelölve |
| F28 | Nyilvános kezdőlap, kétféle belépés, „mit nem csinál”, GYIK, SEO, üres állapot | P0 | `app/vedett-karrier/page.tsx`, `lib/vedett-karrier/seo.ts` | `w2-onboarding-e2e` (kezdőlap rész), `vk-w2-onboarding` unit | VERIFIED; üres állapot böngészőben PARTIAL |
| F29 | Onboarding: hozzájárulás → profil → képességek → Iránytű; autosave, folytatás, visszavonás + törlés | P0 | `lib/vedett-karrier/onboarding/*`, varázsló autosave, `vk_withdraw_personalization` bekötve | `w2-onboarding-e2e` 162/162 (W2-futás) | VERIFIED |
| F30 | Iránytű 3.0: fejlődési terv, mentett elemek, „miért javasoljuk”, nincs pontszám | P0 | terv kész-jelölés, szűrők, őszinte ismeretlen-jelzés | `discovery-browser-e2e` 71/71, `f16-flow-e2e` 228/228 (W2-futás) | VERIFIED |
| F31 | Referenciaadat-minőség v0.6: kitalálás és nullázás nélkül | P0 | `reference-quality-report.mjs`, felületi jelmagyarázat | unit; REFERENCE_DATA_EVIDENCE.md | IMPLEMENTED; valódi adat: **BLOCKED (B-02)** |
| F32 | Böngészés: keresés, szűrők, lapozás, mentés, összehasonlítás, bejelentés | P0 | lapozás `oldal` paraméterrel; bejelentés tábla+RPC (napi 5, duplikáció), admin lista | `w3-browse-share-e2e` 67/67 (W3-futás) | VERIFIED |
| F33 | Kompatibilitási motor 10/51: tulajdonság- és metamorf tesztek, jogosultság | P0 | saját determinisztikus generátor; talált hiba javítva (tartományon kívüli érték → UNKNOWN) | `vk-compat-properties-w3` 9/9; P1 jogosultsági teszt | VERIFIED |
| F34 | Preferencialap/PDF/megosztás: visszavonás, lejárat, token-szivárgás | P0 | token csak SHA-256 lenyomat, 1/3/7 nap, 410/404, no-store/no-referrer | `w3-share-security-test` 25/25 (W3-futás) | VERIFIED |
| F35 | Munkáltatói folyamat végig, állapotok, előnézet, 12+ forgatókönyv | P0 | 6 állapot, előnézet, visszaküldés/újraküldés, magyar validációs üzenetek | `w4-employer-e2e` 14/14 + F12 413/0 (W4-futás) | VERIFIED |
| F36 | Munkáltatói súgó, „nem tudom” / „helyzettől függ” ismeretlenként | P0 | `help-texts.ts` (51 kérdés), értéksor törlése | unit (F36 + motor) | VERIFIED |
| F37 | Szakértői munkaterület (szintetikus szakértők), nincs automatikus validálás | P1 | munkaszám, kötelező indoklás jelzése | `validation-workspace-e2e-f9` 86/86 | VERIFIED |
| F38 | Admin központ mobilon | P0 | szerveroldali lapozás (25/oldal), 24 px célpontok | `w4-admin-mobile-e2e` 19/19; `admin-pilot-browser-e2e` 84/84 | VERIFIED |
| F39 | Központi kapu 6 móddal, szerver–DB konzisztencia | P0 | `lib/vedett-karrier/gates/launch-gate.ts`; `vk_launch_mode()`, `vk_admin_set_launch_mode`, `vk_launch_emergency_close` | unit 114/114; `w1-launch-mode-db-test` 28/28; böngészős smoke 7/7 | VERIFIED; nyilvános böngészés/munkáltatói hirdetés bekötése PARTIAL (szándékos, production-viselkedés megőrzése) |
| F40 | WCAG 2.2 AA: 320/375/390/768/1024/1440 + 200% | P0 | `a11y-sweep-f40.mjs` (axe wcag22aa, túlcsordulás, 2.5.8 jelentés) | előfutás 174/175 → javítva (W4); végső szám: FINAL_TEST_EVIDENCE | VERIFIED (automatizált rész); teljes megfelelés kézi ellenőrzést igényel |
| F41 | Biztonság és adatvédelem | P0 | RLS-audit (P1=6 → 0), search_path, anon írásjog visszavonva, maszkoló napló | `w1-rls-audit`; `security-negative-f21`; SECURITY_EVIDENCE.md | VERIFIED; jogi megfelelés: **külső döntés** |
| F42 | Helyi terhelés 10/25/50/100 | P1 | `w4-load-test.mjs` | LOAD_TEST_EVIDENCE.md (0% hiba; ~45–50 kérés/s telítődés; helyi, nem production-ekvivalens) | IMPLEMENTED |
| F43 | Üzemeltetés: health, diag, drift, lejárat dry-run, runbook | P1 | `/api/vedett-karrier/health`, `vk-ops` launch-mode/migration-drift/diagnose/expired | unit 7/7; OPERATIONS_RUNBOOK.md | VERIFIED |
| F44 | Teljes integráció, keresztmodul-regresszió | P0 | egyesített ág, manifest 34 lépés | friss Linux regresszió + CI (FINAL_TEST_EVIDENCE.json, CROSS_MODULE_REGRESSION_REPORT.md) | lásd ott |
| F45 | Befagyasztott RC + egy jóváhagyásos publikálás | P0 | `build-launch-delta-tx.mjs` (16 migráció, egy tranzakció), `launch-delta-rehearsal.mjs`, `launch-orchestrator.mjs` (18 lépés) | unit 5+8; próbafuttatás a regresszióban | VERIFIED (helyi); production-végrehajtás: tulajdonosi jóváhagyás |
