# Védett Karrier – kockázatalapú tesztbesorolás (F31)

Forrás: `scripts/vk-test-env/e2e-groups.mjs` (`tier` mező – egyetlen igazságforrás; ez a táblázat abból generált). Tesztet nem töröltünk: a teljes regresszió
(a futtató `-Fast` nélkül) továbbra is mind az 57 csoportot futtatja. Időadat: a tulajdonos 19c79d1-es natív Windows-futása (mp); d897fea-ra nincs csoportidő-napló.

- **RELEASE_CRITICAL** – minden kiadás előtt kötelező (FAST_RELEASE_GATE): adatbiztonság, jogosultság, adatizoláció, hozzájárulás/visszavonás, fióktörlés, megosztási token, munkáltatói jóváhagyás/publikálás, funkciókapuk, migráció, alapfolyamatok, kritikus akadálymentesség, CSP.
- **REGRESSION** – CI-ben (Linux/Windows) és az érintett funkció változásakor.
- **DIAGNOSTIC** – teljesítmény, környezet, teljes söprés; nem kiadási kapu.
- **INFRA** – előfeltétel (stack, migrációk: A szakasz + indulási delta próbafuttatás + Karrier delta, build, szerver); mindig fut.

| Azonosító | Csoport | Szint | Gyors kapuban | Indok | Win mp |
|---|---|---|---|---|---|
| env-guard | env-fajl-or (nincs hosztolt Supabase a .env* fajlokban) | INFRA | mindig |  | 0 |
| stack | paritasos futtato -Keep (valtozatlan, sajat stack) | INFRA | mindig |  | 219 |
| stack-creds | helyi kapcsolati adatok (sajat stack) | INFRA | mindig |  | 11 |
| db-a-stage | legacy fixture + F1 atomi + F2 (apply-db, A szakasz) | INFRA | mindig |  | 3 |
| delta-rehearsal | indulási delta próbafuttatás | INFRA | mindig |  | 4 |
| db-delta | Karrier delta migrációk (apply-db) | INFRA | mindig |  | 10 |
| employer-b | B munkaltato (helyi GoTrue) | INFRA | mindig |  | 6 |
| rls-f2 | PostgREST/RLS (valodi API, F2) | RELEASE_CRITICAL | IGEN | jogosultság: PostgREST/RLS valódi API-n | 10 |
| ref-import-syn | referencia-import (szintetikus) | REGRESSION | – | funkcionális regresszió | 6 |
| ref-v05-db | v0.5 referenciacsomag (helyi DB: FK, tartomany, ismetelt import) | REGRESSION | – | funkcionális regresszió | 7 |
| ref-v06-dry | F8.4 valodi v0.6 csomag: import dry-run (helyi DB) | REGRESSION | – | funkcionális regresszió | 4 |
| browser | bongeszo (pg + playwright; rendszer-Edge vagy Chromium) | INFRA | mindig |  | 69 |
| app-server | next start (sajat folyamat, szabad port, helyi kulcsok) | INFRA | mindig |  | 676 |
| uat-roles | UAT: szintetikus szerepkörök (helyi) (csak -Uat módban) | INFRA | mindig |  |  |
| uat-smoke-early | UAT: automatikus füstpróba (minden szerepkör, valódi böngésző) (csak -Uat módban) | INFRA | mindig |  |  |
| uat-nav-early | UAT: menünavigációs előellenőrzés (fejléc-menü, kattintással) (csak -Uat módban; F32) | INFRA | mindig |  |  |
| employer-desktop | E2E munkaltatoi folyamat (desktop) | RELEASE_CRITICAL | IGEN | alap munkáltatói folyamat (asztali) + automatikus mentés DB-ellenőrzéssel | 110 |
| employer-mobile | E2E munkaltatoi folyamat (mobile) | RELEASE_CRITICAL | IGEN | alap munkáltatói folyamat (mobil) | 110 |
| legacy-urls | F2 regi VedettMunka URL-ek (HTTP) | RELEASE_CRITICAL | IGEN | régi VédettMunka-URL-ek nem szivárognak / átirányítás | 15 |
| compass | E2E Karrieriranytu (asztali + mobil) | REGRESSION | – | funkcionális regresszió | 106 |
| pref-fixture | preferencia-fixture (valodi trigger, ROLLBACK) | REGRESSION | – | funkcionális regresszió | 3 |
| ref-e2e-v05 | E2E referenciaadat (tenyleges csomag) | REGRESSION | – | funkcionális regresszió | 131 |
| ref-e2e-v06 | E2E referenciaadat (valodi v0.6 csomag: import + funkcionalis) | REGRESSION | – | funkcionális regresszió | 127 |
| f11-f13-db | F11-F13 DB/RLS (valodi API) | RELEASE_CRITICAL | IGEN | felhasználói adatizoláció DB/RLS | 29 |
| f8-synthetic | F8 szintetikus v0.6 csomag (valodi pipeline) | REGRESSION | IGEN | előfeltétel: az UAT-fiókok szakértői kötegének forrása | 4 |
| onet | F25.1 O*NET 31.0 forraskompatibilitas (valodi fajl) | DIAGNOSTIC | – | külső forrásfájl-kompatibilitás (környezeti) | 12 |
| f9-f12-browser | F9-F12 bongeszo E2E (valodi CSS, axe, lablec) | REGRESSION | – | funkcionális regresszió | 71 |
| f9-axe | F9 szakertoi felulet axe (lablec is) | REGRESSION | – | funkcionális regresszió | 57 |
| f8-coverage | F8 lefedettseg v0.5->v0.6 (szintetikus, SZINTETIKUS jelolessel) | REGRESSION | – | funkcionális regresszió | 2 |
| f8-alternatives | F8 alternativ jeloltek: import -> validacios koteg (DB/RLS) | REGRESSION | – | funkcionális regresszió | 5 |
| f9-validation-db | F9 validacio DB/RLS | REGRESSION | – | funkcionális regresszió | 6 |
| f9-workspace-db | F9 munkafelulet DB/RLS | REGRESSION | – | funkcionális regresszió | 5 |
| w2-f12-f9-db | W2 F12 profil + F9 DB-oldali szures/tomeges DB/RLS | REGRESSION | – | funkcionális regresszió | 11 |
| f17-f18-db | F17/F18 DB/RLS | REGRESSION | – | funkcionális regresszió | 12 |
| f13-f20-db | F13/F20 admin DB/RLS | RELEASE_CRITICAL | IGEN | admin-jogosultság DB/RLS | 32 |
| f19-pref-db | F19 preferencialap v2 DB/RLS | REGRESSION | – | funkcionális regresszió | 9 |
| f21-security | F21 negativ biztonsagi csomag (nyitott kapu) | RELEASE_CRITICAL | IGEN | negatív biztonság: hozzájárulás, visszavonás, fióktörlés, megosztás, idegen adat | 46 |
| f9-workspace-e2e | F9 munkafelulet E2E | REGRESSION | – | funkcionális regresszió | 242 |
| w2-f12-f9-e2e | W2 F12 profilszerkesztes + F9 tomeges E2E | REGRESSION | – | funkcionális regresszió | 126 |
| f17-f18-e2e | F17/F18 E2E | REGRESSION | – | funkcionális regresszió | 97 |
| f13-f20-admin-e2e | F13/F20 admin E2E | REGRESSION | – | funkcionális regresszió | 189 |
| f40-a11y | F40 akadálymentességi söprés (7 nézet) | DIAGNOSTIC | – | teljes akadálymentességi söprés (7 nézet) – a kritikus nézeteket az f16-flow fedi | 459 |
| f39-db | F39 üzemmód DB-teszt | RELEASE_CRITICAL | IGEN | funkciókapuk (üzemmód-mátrix) DB-oldalon | 9 |
| f41-rls-audit | F41 RLS-/jogosultsági audit | RELEASE_CRITICAL | IGEN | RLS-/jogosultsági audit (minden tábla) | 3 |
| f39-browser | F39 üzemmód böngészős smoke | RELEASE_CRITICAL | IGEN | funkciókapuk böngészőből (zárt funkció nem érhető el) | 25 |
| w2-onboarding | F28–F30 kezdőlap + onboarding + Iránytű E2E | REGRESSION | – | funkcionális regresszió | 142 |
| w3-share-security | F34 megosztási token biztonsági teszt | RELEASE_CRITICAL | IGEN | megosztási token biztonsága (lejárat, visszavonás, találgatás) | 9 |
| w3-browse-share | F32/F34 böngészés + bejelentés + megosztás E2E | REGRESSION | – | funkcionális regresszió | 127 |
| w4-employer | F35/F36/F37 munkáltatói életciklus E2E | RELEASE_CRITICAL | IGEN | munkáltatói jóváhagyás, publikálás, archiválás (admin-engedéllyel) | 79 |
| w4-admin-mobile | F38 admin mobil E2E (375 px) | DIAGNOSTIC | – | admin mobil teljesítmény (F38) | 55 |
| c1-header-pref | F11/F16/F19 fejlec + preferencialap E2E (PDF is) | REGRESSION | – | funkcionális regresszió | 343 |
| f16-inventory | F16 utvonal-leltar (zsakutca, hiba-/betoltesi allapot) | RELEASE_CRITICAL | IGEN | zsákutca-/hibaállapot-leltár (alap navigáció) | 3 |
| f16-flow | F16 teljes felhasznaloi folyamat E2E (desktop + mobil 320/375, axe) | RELEASE_CRITICAL | IGEN | teljes álláskeresői folyamat desktop + 320/375 px, axe (kritikus akadálymentesség) | 145 |
| f12-scenarios | F12 12 munkaltatoi forgatokonyv E2E | REGRESSION | – | funkcionális regresszió | 1688 |
| retention | megorzesi cleanup (dry-run, helyi) | RELEASE_CRITICAL | IGEN | megőrzési/törlési cleanup (dry-run) | 3 |
| uat-accounts | UAT-fiokok (szintetikus) – automatikus | INFRA | mindig |  | 8 |
| uat-smoke | UAT-fustproba – automatikus | RELEASE_CRITICAL | IGEN | minden szerepkör alapfolyamata valódi böngészőben | 68 |
| csp-smoke | CSP-smoke (sajat next start) | RELEASE_CRITICAL | IGEN | CSP (nonce, tiltott inline/külső forrás) | 17 |

Összeg (19c79d1 Windows): infra 1006 mp · gyors kapu tesztcsoportjai 717 mp · teljes 5765 mp.

## Egység- és master-szintű lépések

| Lépés | Szint | Gyors kapuban |
|---|---|---|
| Karrier + platformbiztonsági unit (test-manifest.json: karrier, security) | RELEASE_CRITICAL | IGEN |
| Védett Család + Védett Útvonal érintetlenség (production-diff 0 + saját tesztek a production-alapvonalhoz mérve) | RELEASE_CRITICAL | IGEN |
| RC_FREEZE integritás, csomag-SHA256, izolált worktree és függőségek | RELEASE_CRITICAL | IGEN |
| next build (típusellenőrzéssel és lint-hibaellenőrzéssel) | RELEASE_CRITICAL | IGEN (E2E-szakasz) |
| Külön TypeScript és ESLint lépés | REGRESSION | – (a build fedi; teljes módban fut) |
| O*NET-beszerzés, v0.6 referenciacsomag, lefedettség, referencia-E2E | REGRESSION | – (productionben a referenciaadat-import tilos) |
