# Védett Karrier – RC-jelentések (2026-12-28, fejlesztési ág `claude/wizardly-ritchie-cqikhn`)

Bizonyítékkategóriák külön kezelve: **LINUX-LOCAL** (felhőkonténer, saját Docker-Supabase `vk-karrier-parity`),
**WINDOWS-LOCAL** (a tulajdonos gépe), **CI**, **HOSTED**, **PRODUCTION**. Ebben a munkamenetben csak LINUX-LOCAL bizonyíték
keletkezett. Windows-, CI- és hosztolt bizonyíték nincs, ezért egyik sincs PASS-nak jelölve.

## 1. Automatizált tesztjelentés (LINUX-LOCAL)

| Csoport | Commit | Eredmény | Megjegyzés |
|---|---|---|---|
| Unit (teljes Karrier-csomag, TAP) | a9d9ef4 | 646/646 PASS, 0 SKIP | +14 új: F10 profilmátrix (8), F21 SQL-audit (6) |
| TypeScript | a9d9ef4 | 0 hiba | |
| ESLint (next lint) | a9d9ef4 | 0 hiba | 25 régi figyelmeztetés más modulokban |
| Worktree-biztonság (pwsh 7, szimbolikus link) | a9d9ef4 | 45/45 PASS | +7 új: v3→v5 átállás, karantén |
| F11–F13 DB/RLS (valódi Postgres + PostgREST) | a9d9ef4 | PASS (12 munkahelyi életciklus API-n) | migrációk változatlanok |
| UAT-fiókok (uat-setup, kétszeri futás – idempotencia) | cfa02e6 | PASS | jelszó csak helyi, 0600, gitignore-olt fájlban |
| UAT-füstpróba (5 szerepkör, valódi böngésző) | cfa02e6 | 10/10 PASS | |
| Production build, böngészős E2E 30/30, munkáltatói E2E desktop+mobil 17/17, axe 12/12, CSP 22/22 | 8c1294b | PASS | az alkalmazáskód, a migrációk és a függőségek azóta nem változtak (`git diff 8c1294b..HEAD -- app components lib supabase/migrations package*.json` üres) |

## 2. Biztonsági audit (F21)

- **Statikus SQL-audit** (`vk-sql-security-audit-f21.test.ts`, 15+ Karrier-migráció):
  - minden SECURITY DEFINER függvény rögzített search_path-szal fut;
  - minden táblán van RLS;
  - az anon szerepkör nem kap írási jogot;
  - feltétel nélküli írási policy nincs (kivétel a `TO service_role`, amely amúgy is megkerüli az RLS-t);
  - EXECUTE csak format()/USING-gal fut.
- **Átnézett anon-végrehajtások:** 8 függvény, mind olvasó predikátum. A `vk__caller_may_ask` miatt anon hívónak false-t adnak. A kivétel a tokenes, lejáró megosztás.
- **Korábbi, változatlanul érvényes bizonyítékok:**
  - F11–F13 DB/RLS: más felhasználó, más munkáltató, nem jóváhagyott munkáltató, nem szakértő, zárt kapu;
  - employer_note-hotfix, CSP 22/22;
  - a production-kapuk fail-closed működése.
- **Hiány:** a megbízás teljes negatív listáját (párhuzamos módosítás, megszakított tranzakció, visszavont hozzájárulás minden új táblán) nem fedi le egyetlen összevont teszt. → BLOCKERS B-06.

## 3. Akadálymentesség (F11)

- **Automatizált (8c1294b):**
  - axe 12/12 a szakértői felületen (lábléccel);
  - kompatibilitási oldal axe-tesztje 1280, 320 és 640 px × dpr2 szélességen, csökkentett mozgással;
  - billentyűzetes munkaprofil;
  - egyetlen main tájékozódási pont;
  - lábléc-kontraszt 4,83:1.
- **Nem készült el:** a megbízás szerinti teljes 320/375/768/1024/1440 px-es oldalbejárás minden Karrier-oldalon, és képernyőolvasós kézi ellenőrzés.
- **Ismert:** a közös fejléc 200%-os nagyításnál túllóg. Ez közös komponens, tulajdonosi döntés kell hozzá.
- Teljes WCAG-megfelelőséget **nem** állítunk.

## 4. Referenciaadat-lefedettség (F8)

- **v0.5** (importált, helyben feldolgozott):
  - 25 munkakörcsalád, 60 képesség, 100 kapcsolat;
  - 1275 környezeti adatpont: 41 előzetes, 1234 ismeretlen;
  - 0 szakértőileg validált.
- **v0.6:**
  - A pipeline és a sémakapu kész, a szintetikus próba PASS.
  - A **valódi v0.6 BLOCKED**: az O*NET 31.0 ebből a konténerből nem érhető el (az onetcenter.org nincs a hálózati engedélylistán). A Windows-futtató `-FetchOnet` kapcsolója hivatalos HTTPS-forrásból tölti le, és SHA256-ot számol. Hivatalosan közzétett hash nincs, ezért ez letöltés utáni hash, és a jelentés így is jelöli.
  - A gépi úton előállított érték soha nem validált.

## 5. Adatminőség

- A kitöltöttség nem alkalmasság.
- A „nem tudom” és a „helyzettől függ” nem nehézség (600 párosításon igazolva).
- A nem validált referencia „előzetes”.
- A munkáltatói és a referenciaeredet megkülönböztethető (F10-teszt).
- Valódi szakértői döntés nincs, és a rendszer nem szimulálja.

## 6. Teljesítmény (LINUX-LOCAL, `load-local.mjs`; 4 vCPU, next start, helyi Docker-Supabase – NEM production-garancia)

200 kérés célonként, egyidejűleg 10, bejelentkezett szintetikus fiókkal:

| Oldal | p50 ms | p95 ms | kérés/s | hiba | DB-tranzakció/kérés | státuszkódok |
|---|---|---|---|---|---|---|
| munkakereső: lehetőségek | 218 | 386 | 42.7 | 0.0% | 10.7 | {200:200} |
| munkakereső: Karrieriránytű | 339 | 457 | 29.3 | 0.0% | 18.3 | {200:200} |
| munkakereső: kompatibilitás | 18 | 601 | 135.6 | 0.0% | 3.3 | {200:19,429:181} |
| munkakereső: preferencialap | 321 | 464 | 29.9 | 0.0% | 16.3 | {200:200} |
| munkáltató: áttekintés | 232 | 292 | 42.5 | 0.0% | 12.6 | {200:200} |

- **Kompatibilitási oldal:**
  - A rate limit működik (200 kérésből 181-re 429).
  - Soros mérés a limiten belül: p50 123 ms, p95 334 ms, 15/15 válasz 200.
- **Lekérdezésszám:** állandó (Promise.all-ban kötegelt lekérdezések), N+1 minta nincs a Karrieriránytű adatösszeállításában.
- **Memória:** az RSS 315 → 689 MB-ra nőtt 1000 kérés alatt. Ez a V8 heapjének és a Next-gyorsítótár növekedésének felel meg; szivárgásvizsgálathoz hosszabb mérés kell (BLOCKERS B-09).

## 7. Ismert korlátozások

- **Windows:** a v5 runner és az UAT-indító Windows-on még nem futott (WINDOWS-LOCAL bizonyíték: nincs).
- **Docker E2E CI-ban:** a GitHub windows-latest futtató nem futtat Linux-konténert, ezért ott nem lehetséges.
- **Hosztolt Supabase-teszt:** nincs (a kapu állapota NOT_SATISFIED).
- **F9:** a szakértői felületen nincs adatminőségi dashboard, keresés és csoportosítás (lásd a nyomonkövetési mátrixot).
- **F12:** a 12 munkahelyi forgatókönyv életciklusa API-szinten igazolt, böngészőben csak 1 forgatókönyv.
- **F13:** pilot-adminfelület nincs (RPC/SQL-szint).
- **F16–F20, F22:** nem készültek el.

## 8. Külső jóváhagyást igénylő kérdések

- Jogi kapuk: B és C szakasz, DPIA, retention ütemezés.
- Szakértők kijelölése, valódi validáció.
- A közös fejléc javítása (közös komponens).
- A Windows CI aktiválása (`docs/vedett-karrier/release/ci/vk-windows-ci.yml` → `.github/workflows`).
- Kulcsfeltételek a seedben (szakmai döntés).

## 9. Telepítési és rollback-terv (nem aktiválva)

- **A szakasz:** production-ben telepítve (0a57e17). Az orchestrátor COMMIT-olt migrációt nem futtat újra, HMAC-kulcsot nem generál újra, és production-t nem állít vissza automatikusan (resume.mjs, `release.sh --resume`, F15.4).
- **Új migrációk:** 20261223000000/0100/0200 (F9, F11, F13). Production-ben NEM alkalmazva.
- **Telepítési sorrend tulajdonosi jóváhagyás után:**
  1. friss production-mentés és izolált visszaállítási próba (backup-and-restore-test-karrier.ps1);
  2. preflight;
  3. a három migráció egyetlen tranzakcióban, a release.sh-val;
  4. postflight;
  5. Vercel promotion;
  6. a funkciókapuk ZÁRVA maradnak.
- **Rollback:** az előző Vercel-deployment visszaállítása. A három új migráció additív (új táblák és függvények). Visszafelé-kompatibilitás a 0a57e17 production kóddal **igazolva (LINUX-LOCAL)**: a 0a57e17-ből készült build az új sémán fut. A régi PostgREST/RLS-teszt 39/39, a régi munkáltatói E2E desktopon és mobilon 17/17 PASS. A `vk_settings` kulcslistája a régi szuperhalmaza, az új oszlop nullable. Rollbackkor a régi kód a migrációk visszavonása nélkül futtatható. DB-visszaállítás csak a mentésből, kézi döntéssel.
