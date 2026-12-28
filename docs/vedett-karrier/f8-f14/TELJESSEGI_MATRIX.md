# Védett Karrier – F8–F15 követelményenkénti teljességi mátrix (2026-12-23; Windows-konszolidáció: 2026-12-28)

> **2026-12-28 – runner v4:** a `1670361` tényleges Windows-futásának 7 hibás/blokkolt csoportja javítva (gyökérokok és helyi
> regresszió: `WINDOWS_INTEGRACIO_V4.md`). Unit 632/632, F12 E2E desktop+mobil 17/17, F11–F13 42/42, böngésző 30/30, axe 12/12,
> CSP 22/22 – HELYI Linux. A Windows-eredmény az új futásig NEM PASS. F8.4: a bemenet v0.5 + O*NET 31.0 (`-FetchOnet`).

Alap: `0a57e17` (production, érintetlen) · ág: `claude/wizardly-ritchie-cqikhn`. Minden eredmény HELYI (konténer + saját
Docker-Supabase, project_id `vk-karrier-parity`); hosztolt bizonyíték nincs (hosztolt kapu: NOT_SATISFIED). A Windows master
runner még NEM futott valódi Windows-on → nincs PASS-nak jelölve. Állapot: PASS / BLOCKED / FAIL / NOT_RUN.

| ID | Követelmény | Implementáló fájl(ok) | Migráció | Teszt | Tényleges eredmény | Hiányzó / ismert korlát | Állapot |
|---|---|---|---|---|---|---|---|
| F8.1 | Meglévő anyagok feltérképezése | docs/vedett-karrier/reference/* | – | – | kész | nyers források nincsenek a konténerben | PASS |
| F8.2 | Módszertan, 51 aldimenzió | reference/v06-methodology.json | – | pipeline-unit | 12/12 | – | PASS |
| F8.3 | Reprodukálható pipeline | scripts/vk-test-env/reference-pipeline-v06.mjs | – | vk-reference-pipeline-v06.test.ts; f8-synthetic-package.mjs | 12/12; kétszeri futás bájtazonos (dátumon kívül) | – | PASS |
| F8.3b | Forráskereső (előre meghatározott mappák, ismert nevek) | scripts/vk-test-env/find-reference-sources.ps1 | – | szintetikus próba pwsh 7-tel (méret, SHA256, ZIP-tartalom, PDF-fejléc, hiány) | helyes FAIL/BLOCKED/OK besorolás | PS 5.1 valódi futás hátravan | PASS (pwsh 7) / Windows: NOT_RUN |
| F8.4 | v0.6 csomag valódi forrásokból | pipeline + master runner 6. lépés | – | – | nem futtatható | v0.5 ZIP, O*NET 31.0, ESCO, KSH-PDF-ek és a családok→SOC megfeleltetés hiányzik | BLOCKED |
| F8.5 | Lefedettségi audit | reference-coverage-audit.mjs | – | unit | szintetikus csomagon | valódi csomag hiányában részleges | BLOCKED (valódi adat) |
| F9.1 | Döntési életciklus (append-only, verziók, tömeges, CSV-visszaimport) | lib/vedett-karrier/validation/*, app/vedett-karrier/szakertoi-validacio/* | 20261223000000 | DB/RLS, HTTP, unit | 34/34, 11/11, 6/6 | – | PASS |
| F9.2 | Böngészős döntés → újratöltés → fennmaradás | szakertoi-validacio/muvelet/route.ts (POST, 303, CSRF) | – | karrier-browser-e2e-local.mjs | 30/30 része: v1 mentés, újratöltés, v2, DB-ben 2 verzió, idegen eredetű POST 403 | **talált és javított hiba:** a szerverművelet utáni átirányítás üres oldalt hagyott; az abszolút Location a CSP form-action miatt megszakadt | PASS |
| F9.3 | Szintetikus szakértő, valódi felhasználó nem kap jogot | DB-guard, fixture | – | DB/RLS + E2E | csak szintetikus fiók | szakértők kijelölése tulajdonosi feladat | PASS |
| F9.4 | Akadálymentesség (lábléccel) | szakertoi-validacio/page.tsx | – | validation-a11y-local.mjs | 12/12 (a valódi felületet méri; korábbi 6/6 valószínűleg a kapuoldalt mérte – ellenőrzés beépítve) | – | PASS |
| F10.1 | 51 aldimenzió, minden összehasonlítási típus, ismeretlen, nem validált, preferencia, munkáltatói adat, bizonytalanság, kettős súlyozás nincs, magyarázhatóság, profilizoláció | lib/vedett-karrier/compatibility/* | – | F10 13/13 + F11 6/6 + preferencia-fixture | PASS | motor változatlan; összesített pontszám nincs | PASS |
| F10.2 | „Mi hiányzik még?” magyarázat | explain.ts missingInfo(), ExplainedSummary | – | unit + böngésző | PASS | – | PASS |
| F11.1 | Bizonytalan válaszok (Nem tudom / Nem szeretnék válaszolni / Helyzettől függ), additív, nem negatív | profile/*, DimensionStep.tsx, employer/* | 20261223000100 | vk-uncertain-answers-f11 6/6; DB 42/42 része | PASS; meglévő hash-ek változatlanok | – | PASS |
| F11.2 | Egyszerű/részletes nézet, ikon + szöveg, fokozatos feltárás | kompatibilitas/[jobRoleId]/page.tsx | – | böngésző 1280/320/640×dpr2/csökkentett mozgás + axe | PASS | **javítva:** 320 px-en kilógó címkék | PASS |
| F11.3 | Mentés/folytatás, vissza adatvesztés nélkül, hálózati hiba, billentyűzet, fókusz | MunkaprofilWizard.tsx, DimensionQuestionCard.tsx | – | böngésző: billentyűzet, mentés, újratöltés, axe | PASS | **javítva:** „Mentve” jelvény kontrasztja | PASS |
| F11.4 | 200% nagyítás | – | – | böngésző 640 px × dpr 2 | Karrier-tartalom PASS | **közös fejléc 205 px-t túllóg** (nem Karrier, nem módosítható) – tulajdonosi döntés | PASS (Karrier) / ismert eltérés |
| F11.5 | Lábléc kontraszt, axe-ből nem kizárva | components/Footer.tsx (csak szín) | – | böngésző 4 oldal + axe | PASS (4,83:1) | – | PASS |
| F11.6 | Egyetlen main tájékozódási pont | 16 Karrier-oldal: belső main → div | – | böngésző | PASS | – | PASS |
| F12.1 | 12 munkahely a valódi munkáltatói folyamaton (regisztráció…archiválás) | employer/* | – | f11-f13-db-test.mjs (valódi API/RLS) | 12/12 életciklus, employer_note sosem publikus | böngészős lefutás munkahelyenként nincs (a meglévő munkáltatói E2E 1 folyamatot fed) | PASS (API) |
| F12.2 | Lépés- és interakciószám, egyszerűsítés | DimensionQuestionCard (automatikus mentés) | – | API-hívásszám mérése | 10–14 hívás/munkakör; kérdésenként 2→1 kattintás | – | PASS |
| F12.3 | Kulcsfeltétel-jelzés | quality.ts | – | unit szintetikus jelzőkkel | PASS | a seedben 0 kulcsfeltétel → élesben nem jelez; szakmai döntés | PASS / korlát |
| F13 | Meghívás, limit, időtartam, leállítás, minimális visszajelzés, aggregált metrika, admin, export; alapból inaktív | 20261223000200 + DB-függvények | 20261223000200 | DB/RLS 42/42 része | PASS; aktiválás csak két kapcsolóval, leállítás végleges, export PII nélkül | admin-UI nincs (SQL/RPC-szint); valódi résztvevő nincs | PASS (technikai) |
| F14 | MRR, fizető munkáltatók, churn, CAC, support, szakértő, fedezeti pont, havi cash-flow, 3 forgatókönyv | .vk-private/F14 (NEM commitolva) | – | LibreOffice-újraszámolás = Python-referencia | egyezik; nullás bemenettel 0 hibás cella | minden bemenet 0 (nincs adat) | PASS (privát) |
| F15.1 | Git stderr naplózás, push | push-ff.mjs | – | valódi helyi bare repo, pre-receive hook | 14/14 része; token maszkolva | – | PASS |
| F15.4 | Resume állapotgép integrálva | release.sh --resume, resume.mjs | – | 10 eset + invariáns | PASS; COMMIT-olt migráció sosem fut újra | production orchestrátor nem indult | PASS |
| F15.5 | Egységes Windows master runner | scripts/vk-test-env/vk-master-runner.ps1 + run-e2e-windows.ps1 | – | PS-parser 0 hiba; maszkolás-próba | – | **valódi Windows-futás hátravan** | NOT_RUN |
| REG | Regresszió | – | – | unit, tsc, lint, build, CSP | 620/620, tsc 0, lint 0 hiba, build PASS, CSP 22/22 | lint: 1 régi `<img>` figyelmeztetés a láblécben | PASS |
