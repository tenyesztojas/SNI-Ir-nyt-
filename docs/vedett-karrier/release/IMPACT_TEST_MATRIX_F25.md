# F25 – hatás- és tesztmátrix (f8f16f7 → F25 RC)

Alap: f8f16f7 (F24 RC; natív Windows: TECHNICAL NO-GO, 3 FAIL, 1 BLOCKED – Master Run 802c0159…, E2E Run c30513ad…).
A korábbi Windows-PASS-ok (worktree 53/53, unit 780/780, Supabase/RLS, munkáltatói E2E, F9–F21 csomagok, UAT-fiókok, CSP)
**f8f16f7-re** vonatkoznak; az új RC-re csak az alábbi hatáselemzéssel, a változatlan hatókörre vihetők át, és csak az
új natív Windows-futás igazolja őket. Új commit PASS-a nem örökölhető automatikusan.

## Változott fájlok hatóköre

| Terület | Fájl(ok) | Futásidejű alkalmazáskód? | Production séma? | Érintett tesztek |
|---|---|---|---|---|
| Build-gyökér (F25.6) | `next.config.mjs` (`outputFileTracingRoot` = projektgyökér) | csak build-konfiguráció | nem | next build (repo és beágyazott worktree + szülő-lockfile), unit, E2E |
| O*NET leképezés (F25.1) | `reference-pipeline-v06.mjs`, `v06-methodology.json`, `reference-sources.mjs`, `fetch-onet.mjs`, `onet-synthetic.mjs`, `onet-real-regression.mjs`, `f8-synthetic-package.mjs`, `reference-alternatives-db-test.mjs` | nem (offline pipeline) | nem | pipeline-unit 27/27, valódi O*NET 17/17, F8 DB/RLS, master runner F8.4 |
| Forrásszintek (F25.2) | `find-reference-sources.ps1` | nem | nem | pwsh: BLOCKED / PASS_WITH_WARNINGS / sérült opcionális |
| Karrieriránytű-E2E (F25.3) | `vedett-karrier-reference-e2e.mjs` | nem (tesztszerződés F17-re igazítva, nem lazítva) | nem | referencia-E2E asztali+mobil |
| Munkáltatói forgatókönyvek (F25.4) | `vedett-karrier-employer-scenarios-e2e.mjs`, `_infra-retry.mjs` | nem | nem | 12 × 2 forgatókönyv, infra-újrapróba unit 4/4, GoTrue-leállítás reprodukció |
| Tesztmanifest (F25.5) | `test-manifest.json`, `unit-run.mjs`, `aggregate-internal.mjs`, CI-k, runner | nem | nem | unit 813/813 (Linux), manifest-unit 3/3, összesítő-unit 3/3 |
| Helyi platform-fixture (F25.6) | `supabase/test-env/karrier/96_local_platform_home_minimal.sql`, `manifest.mjs`, `MANIFEST.json` | nem | **nem** (csak helyi tesztkörnyezet; production-migráció nem változott) | `/` 200, 0 PGRST205 |
| Futtató/indító (F25.7/8) | `vk-master-runner.ps1`, `run-e2e-windows.ps1`, `rc-launch-template.ps1`, `build-rc-package.sh`, öntesztek, `vk-windows-ci.yml` | nem | nem | worktree-önteszt 58/58 (pwsh 7), felderítés 7/7 (pwsh 7), parser 0 hiba |

`supabase/migrations/` változatlan → a 0a57e17 production-kód és -séma kompatibilitása nem érintett (a B-07 bizonyítéka érvényes).

## Tesztmátrix (környezet szerint)

| Ellenőrzés | LINUX-LOCAL (ez a munkamenet) | Linux CI | Windows CI | Natív Windows Docker |
|---|---|---|---|---|
| Unit (közös manifest) | lásd F25_LEZARAS.md | push után | push után | runner |
| TSC / ESLint / next build | PASS | push után | push után | runner |
| Valódi O*NET 31.0 forráskompatibilitás | PASS 17/17 (hivatalos ZIP, SHA256 egyezik) | SKIP (nincs forrás) | – | runner (-FetchOnet) |
| Valódi v0.6 csomag (v0.5 + O*NET) | **BLOCKED** – a privát v0.5 csomag itt nincs | – | – | runner |
| Referencia-E2E | szintetikus 25 családos csomaggal 20/20; valódi csomaggal nem futtatható | – | – | runner |
| 12 munkáltatói forgatókönyv × 2 nézet | lásd F25_LEZARAS.md | regresszió | – | runner |
| Worktree-biztonság / felderítés önteszt | 58/58 · 7/7 (pwsh 7, nem PS 5.1) | – | PS 5.1 | indítóblokk |
| Hosztolt Supabase | NOT_SATISFIED (0 Ft feltétel) | – | – | – |
