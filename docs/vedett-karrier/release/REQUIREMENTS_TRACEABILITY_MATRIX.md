# Követelmény-nyomonkövetési mátrix – Védett Karrier F8–F24 (2026-12-29, integrált ág)

Állapot: NOT_STARTED / IN_PROGRESS / IMPLEMENTED / TESTED / VERIFIED / BLOCKED / DEFERRED. A VERIFIED itt LINUX-LOCAL bizonyítékot
jelent (az integrált ágon, friss helyi stacken, sorosan futtatva). CI-WINDOWS: unit/tsc/lint/build/PS 5.1 önteszt. Helyi Windows-Docker és hosztolt VERIFIED nincs. A részletes F8–F15 mátrix: `docs/vedett-karrier/f8-f14/TELJESSEGI_MATRIX.md`.

| Munkacsomag | Követelmény | Implementáció / teszt | Állapot |
|---|---|---|---|
| Infra | v3→v4 worktree-átállás (valódi node_modules), karantén, kanonikus útvonal, marker, zár | vk-master-runner.ps1 v5 (Clear-WorktreeDeps, Save-WorktreeChanges) · önteszt 45/45 | TESTED (Windows: nem futott) |
| Infra | UTF-8 lánc (gyermek → PS → jelentés) | runner/forráskereső UTF-8, BOM-os md/json, indítóblokk UTF-8 konzol | IMPLEMENTED (Windows-bizonyíték hiányzik) |
| F8 | v0.6 pipeline, sémakapu, reprodukálhatóság | reference-pipeline-v06.mjs · 12/12 + szintetikus csomag | VERIFIED (szintetikus) |
| F8 | O*NET 31.0 hivatalos, ellenőrzött letöltés | fetch-onet.mjs (HTTPS, provenance, letöltés utáni SHA256) · 2/2 | TESTED |
| F8 | valódi v0.6 csomag, lefedettségi jelentés v0.5→v0.6 | forrásfeloldás (BLOCKED pontos okkal), --compare jelentés kész; runner F8.4 | BLOCKED (privát v0.5 + O*NET 31.0 csak a tulajdonos gépéről) |
| F8 | megfeleltetés alternatív jelöltekkel és bizonytalansággal | reference-mapping.mjs, sémakapu · unit 12/12, DB/RLS 16/16 (W3) | VERIFIED (szintetikus bemenet) |
| F9 | döntési életciklus, verziók, CSV import/export, append-only | korábbi: DB 34/34, HTTP 11/11, böngésző v1→v2 | VERIFIED |
| F9 | keresés, szűrés, csoportosítás, dashboard, előzmény, CSV import/export előnézettel, tömeges döntés előnézettel | 20261229000000 · DB/RLS 49/49 · E2E 80/80 (desktop+mobil, axe) | VERIFIED (nyitott: időszakos React #418 – W2; memóriabeli szűrés – W2) |
| F10 | 51 aldimenzió, 5 típus, invariánsok, 30×20 profil | vk-compat-matrix-f10 (14) + vk-compat-profiles-f10 (8, 600 párosítás) | VERIFIED |
| F11 | bizonytalan válaszok, egyszerű/részletes nézet, billentyűzet, axe | korábbi böngésző + axe | VERIFIED (részleges nézetkészlet) |
| F11 | 320/375/768/1024/1440 px és 200%; fejléc-túlcsordulás és kontraszt (D2) | c1-header-pref-e2e 167/167 (fejléc 6 nézet × Család/Útvonal/Karrier) · a11y-scan 22/24 | VERIFIED (kivétel: a közös /belepes oldal – meglévő hiba, D2 nem fedi; B-12) |
| F12 | munkáltatói életciklus böngészőben (1 forgatókönyv), automatikus mentés; jóváhagyott szervezeti profil szerkesztése admin-ellenőrzéssel (W2: DB 78/78, E2E 70/70) | employer E2E desktop+mobil 17/17 | VERIFIED |
| F12 | 12 forgatókönyv teljes életciklusa böngészőben | API-szinten 12/12 (f11-f13-db-test); böngészőben desktop+mobil 413 PASS / 0 FAIL / 0 SKIP / 50 N/A, axe 0 (scripts/e2e/vedett-karrier-employer-scenarios-e2e.mjs, helyi; docs/vedett-karrier/f16-f24/B-F12-munkaltatoi-eletciklus.md) | VERIFIED (helyi Linux) |
| F13 | pilot DB-réteg (meghívás, limit, időtartam, leállítás), alapból inaktív | 20261223000200 · DB/RLS | VERIFIED |
| F13 | pilot-adminfelület + résztvevői oldal (meghívó, visszajelzés, hibajelzés, kilépés), napló, export | 20261229000400 · admin-pilot-db-test 67/67 · admin-pilot-browser-e2e 84/84 (desktop+mobil, axe) · `docs/vedett-karrier/f16-f24/D_F13_F20_ADMIN.md` | VERIFIED (LINUX-LOCAL, szintetikus; valódi pilot nem indult) |
| F14 | 36 hónapos privát pénzügyi modell v2, 3 hipotetikus forgatókönyv | .vk-private/F14/penzugyi-modell-v2.xlsx (nem commitolva) · LibreOffice = független Python-referencia, 3 forgatókönyv | VERIFIED (privát) |
| F15 | spawn-safe, Git Bash, ESM, útvonalak, BLOCKED_DEPENDENCY, checkpoint | 6+8+3+3 teszt, runner v5 | TESTED (Windows: nem futott) |
| F15 | Windows CI (D1) | .github/workflows/vk-windows-ci.yml · d6ee558: PS 5.1 önteszt 52/52, unit, tsc, lint, build | VERIFIED (CI-WINDOWS; Docker E2E-t nem fed le) |
| F16 | lépésjelző, állapotok, onboarding; teljes inventory + átjárás minden oldalon | f16-route-inventory (28 oldal, 0 hiány) · f16-flow-e2e 228/228 ×3 · unit 11/11 | VERIFIED |
| F17 | Karrieriránytű 2.0 (adateredet, összehasonlítás, fejlődési terv) | 20261229000300 · DB/RLS 35/35 · E2E 71/71 | VERIFIED |
| F18 | keresés, összetett szűrés, privát mentés, összehasonlítás, aktualitás, hiányzó adat | ugyanazok (C2) | VERIFIED |
| F19 | Preferencialap 2.0 (10 téma, előnézet, PDF, tokenrotáció, visszavonás, megosztás-guard) | 20261229000200 · DB/RLS 24/24 · unit 18 (12 lap + pdftotext) · E2E · integrációs javítás 907f36a | VERIFIED |
| F20 | egységes adminfelület (kezdőlap, munkáltatók + státusztörténet, munkakör-minőség, lehetőség-moderálás, szakértők, referenciaadat/validáció, technikai állapot, auditnapló) | 20261229000400 · ugyanazok a tesztek + munkáltatói E2E 17/17 ×2 | VERIFIED (LINUX-LOCAL) |
| F21 | statikus SQL-audit, terhelésmérés | vk-sql-security-audit-f21 (6), load-local.mjs | VERIFIED |
| F21 | teljes negatív lista egy összevont tesztben + memóriavizsgálat | security-negative-f21: 359/0 nyitott ÉS zárt kapuval (3 WARN = dokumentált DPIA-kivétel) · memory-profile-f21: szivárgás nincs | VERIFIED |
| F22 | üzemeltetési automatizáció (11 dry-run parancs, production-cél elutasítva) | scripts/vk-ops · unit 10/10 | VERIFIED |
| F23 | visszafelé-kompatibilitás: régi production kód + új séma | 0a57e17 build: RLS 39/39, munkáltatói E2E 17/17 ×2 | VERIFIED |
| F23 | üres DB-n telepítés + frissítési próba összevont jelentéssel | friss stack a teljes manifestből (26 lépés); 0a57e17 build az ÚJ (20261229*, 20261230*) sémán: RLS 30/30, munkáltatói E2E 17/17 ×2 | VERIFIED (LINUX-LOCAL) |
| F24 | végleges technikai lezárás: CI-hibák, mátrix, RC-befagyasztás, egyetlen Windows-futtató | F24_LEZARAS.md · RC_FREEZE.json · CI-LINUX 194036b 45/0/2 SKIP · CI-WINDOWS 194036b zöld | VERIFIED (technikai; natív Windows: B-01, valódi v0.6: B-02) |
| UAT | egyetlen UAT-indító szigorú kapuval (azonos commiton teljes PASS, FROZEN_RC), füstpróba | runner -Uat + Test-UatGate (önteszt 52/52, CI-WINDOWS) · uat-smoke 21/21 | TESTED (Windows-Docker: nem futott) |
