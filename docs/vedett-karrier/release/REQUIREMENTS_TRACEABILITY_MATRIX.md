# Követelmény-nyomonkövetési mátrix – Védett Karrier F8–F24 (2026-12-28)

Állapot: NOT_STARTED / IN_PROGRESS / IMPLEMENTED / TESTED / VERIFIED / BLOCKED / DEFERRED. A VERIFIED itt LINUX-LOCAL bizonyítékot
jelent. Windows-, CI- és hosztolt VERIFIED nincs. A részletes F8–F15 mátrix: `docs/vedett-karrier/f8-f14/TELJESSEGI_MATRIX.md`.

| Munkacsomag | Követelmény | Implementáció / teszt | Állapot |
|---|---|---|---|
| Infra | v3→v4 worktree-átállás (valódi node_modules), karantén, kanonikus útvonal, marker, zár | vk-master-runner.ps1 v5 (Clear-WorktreeDeps, Save-WorktreeChanges) · önteszt 45/45 | TESTED (Windows: nem futott) |
| Infra | UTF-8 lánc (gyermek → PS → jelentés) | runner/forráskereső UTF-8, BOM-os md/json, indítóblokk UTF-8 konzol | IMPLEMENTED (Windows-bizonyíték hiányzik) |
| F8 | v0.6 pipeline, sémakapu, reprodukálhatóság | reference-pipeline-v06.mjs · 12/12 + szintetikus csomag | VERIFIED (szintetikus) |
| F8 | O*NET 31.0 hivatalos, ellenőrzött letöltés | fetch-onet.mjs (HTTPS, provenance, letöltés utáni SHA256) · 2/2 | TESTED |
| F8 | valódi v0.6 csomag, lefedettségi jelentés v0.5→v0.6 | runner F8.4 | BLOCKED (O*NET csak a tulajdonos gépéről érhető el) |
| F8 | megfeleltetés alternatív jelöltekkel és bizonytalansággal | from-base (v0.5 source_occupation_codes) | IN_PROGRESS (alternatív jelöltek mező hiányzik) |
| F9 | döntési életciklus, verziók, CSV import/export, append-only | korábbi: DB 34/34, HTTP 11/11, böngésző v1→v2 | VERIFIED |
| F9 | keresés, szűrés, csoportosítás, dashboard, előnézetes tömeges import | – | NOT_STARTED |
| F10 | 51 aldimenzió, 5 típus, invariánsok, 30×20 profil | vk-compat-matrix-f10 (14) + vk-compat-profiles-f10 (8, 600 párosítás) | VERIFIED |
| F11 | bizonytalan válaszok, egyszerű/részletes nézet, billentyűzet, axe | korábbi böngésző + axe | VERIFIED (részleges nézetkészlet) |
| F11 | 320/375/768/1024/1440 px minden oldalon; fejléc-túlcsordulás | – | NOT_STARTED / tulajdonosi döntés |
| F12 | munkáltatói életciklus böngészőben (1 forgatókönyv), automatikus mentés | employer E2E desktop+mobil 17/17 | VERIFIED |
| F12 | 12 forgatókönyv teljes életciklusa böngészőben | API-szinten 12/12 (f11-f13-db-test); böngészőben desktop+mobil 413 PASS / 0 FAIL / 0 SKIP / 50 N/A, axe 0 (scripts/e2e/vedett-karrier-employer-scenarios-e2e.mjs, helyi; docs/vedett-karrier/f16-f24/B-F12-munkaltatoi-eletciklus.md) | VERIFIED (helyi Linux) |
| F13 | pilot DB-réteg (meghívás, limit, időtartam, leállítás), alapból inaktív | 20261223000200 · DB/RLS | VERIFIED |
| F13 | pilot-adminfelület + résztvevői oldal (meghívó, visszajelzés, hibajelzés, kilépés), napló, export | 20261229000400 · admin-pilot-db-test 67/67 · admin-pilot-browser-e2e 84/84 (desktop+mobil, axe) · `docs/vedett-karrier/f16-f24/D_F13_F20_ADMIN.md` | VERIFIED (LINUX-LOCAL, szintetikus; valódi pilot nem indult) |
| F14 | 36 hónapos privát pénzügyi modell, 3 forgatókönyv | .vk-private/F14 (korábbi, nem commitolva) | DEFERRED (frissítés hátravan) |
| F15 | spawn-safe, Git Bash, ESM, útvonalak, BLOCKED_DEPENDENCY, checkpoint | 6+8+3+3 teszt, runner v5 | TESTED (Windows: nem futott) |
| F15 | Windows CI | docs/…/ci/vk-windows-ci.yml (inaktív) | BLOCKED (tulajdonosi aktiválás) |
| F16 | route- és feature-inventory, UX-audit | – | NOT_STARTED |
| F17 | Karrieriránytű 2.0, fejlődési terv | – | NOT_STARTED |
| F18 | munkakör- és lehetőségfeltárás bővítése | meglévő /lehetosegek | NOT_STARTED (bővítés) |
| F19 | preferencialap-bővítés, 10 generálási teszt, PDF-audit | meglévő preferencialap, 7 napos token | NOT_STARTED (bővítés) |
| F20 | egységes adminfelület (kezdőlap, munkáltatók + státusztörténet, munkakör-minőség, lehetőség-moderálás, szakértők, referenciaadat/validáció, technikai állapot, auditnapló) | 20261229000400 · ugyanazok a tesztek + munkáltatói E2E 17/17 ×2 | VERIFIED (LINUX-LOCAL) |
| F21 | statikus SQL-audit, terhelésmérés | vk-sql-security-audit-f21 (6), load-local.mjs | VERIFIED |
| F21 | teljes negatív lista egy összevont tesztben | részben: f11-f13-db-test, postgrest-rls-test | IN_PROGRESS |
| F22 | üzemeltetési automatizáció (health, drift, retention dry-run) | meglévő release preflight | NOT_STARTED |
| F23 | visszafelé-kompatibilitás: régi production kód + új séma | 0a57e17 build: RLS 39/39, munkáltatói E2E 17/17 ×2 | VERIFIED |
| F23 | üres DB-n telepítés + frissítési próba összevont jelentéssel | részben: apply-db teljes sorrend a helyi stacken | IN_PROGRESS |
| F24 | RC-csomag, státuszok | ez a csomag | IN_PROGRESS |
| UAT | egyetlen tulajdonosi UAT-indító, füstpróba, jegyzőkönyv | runner -Uat, uat-setup.mjs, uat-smoke.mjs 10/10 | TESTED (Windows: nem futott) |
