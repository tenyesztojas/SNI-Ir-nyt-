# F25 – Master stabilization & final acceptance – lezárás (2026-12-29)

Alap: f8f16f7 (natív Windows PS 5.1 + Docker: TECHNICAL NO-GO, 3 FAIL, 1 BLOCKED; Master Run 802c0159d07840e19eaebf9d75c5f5df,
E2E Run c30513ada57344d286a312ca750203f5). Production main változatlanul 0a57e17; production DB, Vercel, Auth, Vault, HMAC
és funkciókapuk érintetlenek. Új infrastruktúraköltség: 0 Ft.

**Fontos korlát:** a tulajdonos által csatolt `vk-master-diagnosztika-f8f16f7-20261229-180553.zip` ebbe a munkamenetbe NEM
érkezett meg (a feltöltési mappában nincs). A gyökérokok ezért a jelentésben szereplő hibaüzenetekből, a kódból és helyi
reprodukcióból származnak; ahol ez csak valószínűsíthető, ott „ideiglenes” jelölést kapott.

Minden itt szereplő eredmény **LINUX-LOCAL** (felhőkonténer, helyi Docker-Supabase) – natív Windows-eredményt ez a dokumentum
nem állít. A PS-öntesztek pwsh 7 alatt futottak, nem Windows PowerShell 5.1 alatt.

## F25.1 – valódi O*NET 31.0: `ELEMENT_NOT_FOUND 'Sounds, Noise Levels Are Distracting or Uncomfortable' (CX)`

- Forrás: a hivatalos `db_31_0_text.zip` letöltve (www.onetcenter.org), 13 183 034 bájt, SHA256
  6883548ADF5FDE64CF6F801B35D15519C9225F2732C3CAB0E281C652D16B23A9 – egyezik a tulajdonos által igazolt értékkel.
  A fájl nem került a repóba.
- **Gyökérok (igazolt a valódi fájlból):** a módszertan az elemeket NÉV szerint azonosította, és az O*NET 31.0-ban 7 elem
  (8 hivatkozás) neve megváltozott, az Element ID nem. Pl. 4.C.2.b.1.a: „Sounds, Noise Levels Are Distracting or
  Uncomfortable” → „Exposed to Sounds, Noise Levels that are Distracting or Uncomfortable”; 4.C.2.b.1.c, 4.C.1.a.2.l,
  4.C.1.a.2.j, 4.C.1.b.1.f (×2), 4.C.1.b.1.e, 4.C.2.a.1.c. A pipeline az első hiányzó névnél megállt, a többit nem jelentette.
  A szintetikus tesztek azért voltak zöldek, mert a fixture-ek ugyanazokat a régi neveket égették be (fixture-sodródás).
- **Javítás:**
  - `v06-methodology.json`: minden elemnél stabil `id` (O*NET Element ID), a 31.0 név, `name_legacy` (csak dokumentáció),
    CX-elemeknél a skálahorgonyok (1 és 5 kategória leírása a `Work Context Categories.txt`-ből); a CT skála tartománya rögzítve.
  - `reference-pipeline-v06.mjs` (pipeline.3): feloldás azonosító szerint, a név és a skála egyezését is megkövetelve
    (`ELEMENT_NAME_MISMATCH`, nincs csendes közelítés).
  - `preflightOnet`: a módszertan MINDEN elemére, egyetlen futásban jelenti a hiányzó azonosítót, hiányzó elemet/skálát,
    névváltozást, tartományon kívüli értéket, felhasználható sor hiányát, a horgonyfájl hiányát és a horgonyok eltérését
    (megfordult skálairány). A pipeline `SOURCE_PREFLIGHT`-tal áll meg; a jelentés `forras-preflight.json`.
  - Nincs kitalált érték, és a null/hiányzó értékből nem lesz nulla. A megfeleltetés nélküli családok explicit
    `unknown – szakértői validáció szükséges` jelölést kapnak (`families_requiring_expert_validation`); minden származtatott
    érték `unvalidated`.
  - A szintetikus fixture-ek a módszertanból épülnek (`onet-synthetic.mjs`). Egy statikus teszt tiltja a régi nevek
    beégetését; a preflight azonnal kiszűrt egy hibás szintetikus CT-értéket (3,1 egy 1–3-as skálán).
- **Bizonyíték (valódi fájl):** `onet-real-regression.mjs` 17/17 PASS:
  - 21/21 elem (18 használt) egyezik; minden használt elemnél >100 felhasználható foglalkozási sor;
  - a régi módszertan mind a 8 eltérését egy futásban jelenti;
  - szándékos név-, horgony-, tartomány- és hiányhibák felismerve;
  - két futás bájtazonos.
  - A pipeline CLI a valódi fájlon: preflight PASS 21/0, két futás bájtazonos (85f3f576…).
  - Pipeline-unit 27/27.
- **Nem igazolt itt:** valódi v0.6 csomag. A privát v0.5 csomag ebben a környezetben nincs (forrásfeloldás: v0.5 BLOCKED,
  O*NET ZIP/provenance/táblák/horgonyok OK). A Windows master runner a felderített v0.5-tel és `-FetchOnet`-tel építi,
  importálja és ellenőrzi; előtte külön master-lépés a valódi O*NET forráskompatibilitás.

## F25.2 – kötelező / opcionális / jövőbeli források
`find-reference-sources.ps1`:
- kötelező a v0.5 és az O*NET; opcionális az ESCO/F3; jövőbeli a 3 KSH PDF;
- hiányzó kötelező forrás → BLOCKED (3), sérült kötelező forrás → FAIL (1);
- opcionális vagy jövőbeli forrás hiánya vagy sérülése nem blokkol: `PASS_WITH_WARNINGS` (0), dokumentált figyelmeztetéssel.

KSH-forrás nincs a repóban.

## F25.3 – Karrieriránytű referencia-E2E (0 kártya; magyarázat-eltérés)
- Gyökérok: elavult tesztszerződés. Az F17 után a kártya `<article>`, más a szövegezés, és a tartalom Suspense-szel streamelődik.
- A termék működik (5 kártya, képernyőképpel ellenőrizve).
- A teszt az F17-szerződésre igazítva, nem lazítva:
  - vár a betöltési állapot eltűnésére;
  - a lefedettségi számot a motor `referenceCoverage` értékével veti össze;
  - az „Előzetes adat” / „Dokumentált adat” jelölést a validáltság szerint ellenőrzi;
  - továbbra is tiltja a pontszámot és a százalékot.
- Javított hamis pozitív: az „Előzetes” számlálás egyezett egy aldimenziónév szavával.
- Szintetikus 25 családos csomaggal 20/20.

## F25.4 – 12 munkáltatói forgatókönyv (16 PASS / 2 FAIL / 3 SKIP; `AuthRetryableFetchError 504`)
- Gyökérok (ideiglenes, a Windows-diagnosztika nélkül): a GoTrue (Auth) átmenetileg nem válaszolt. A Kong 60 s után 504-et adott;
  egy lépés 5xx-szel bukott, a következő `createUser` dobott, és ez az egész futást megszakította (2 FAIL, 3 SKIP). Saját helyi
  auth-konténer 75 s-os szüneteltetésével pontosan reprodukálva (`AuthRetryableFetchError 504 {}`, 60 006 ms).
- Javítás:
  - korlátos, diagnosztizált, idempotens újrapróba (`_infra-retry.mjs`): csak átmeneti hibára, max. 3 kísérlet, minden kísérlet
    előtt ellenőrzi, hogy a felhasználó már létezik-e;
  - infra-pillanatkép: GoTrue health, pg_stat_activity, saját konténerek állapota és maszkolt naplója;
  - forgatókönyvenkénti hibaelszigetelés; a hiányzó forgatókönyv × nézet explicit SKIP;
  - leltár; 5xx-rögzítés.

  Nincs általános időkorlát-emelés, és nincs végtelen újrapróba.
- Eredmény: 24/24 forgatókönyv × nézet; 413 PASS / 0 FAIL / 0 SKIP / 50 N/A; axe 30 oldal, serious/critical 0.

## F25.5 – Linux 800 vs Windows 780; belső SKIP
- Ok: a Linux a karrier- és a biztonsági csomagot is futtatta (780 + 20), a Windows csak a karriert. Platformfüggő kihagyás nincs.
- Közös, verziózott manifest (`docs/vedett-karrier/release/test-manifest.json`, `unit-run.mjs`). Ugyanazt használja a Linux CI,
  a Windows CI és a master runner. A kimenet strukturált (`vk-unit-result/1`, a bukott tesztek nevével).
- `aggregate-internal.mjs`: a tesztcsoportok belső FAIL/SKIP/BLOCKED eredményei összesítve. A „Belső SKIP: nincs” sor korábban
  hamis volt (az F12-ben 3 volt). Az UAT-kapu a belső összesítés PASS-át is megköveteli.

## F25.6 – PGRST205, workspace-gyökér, B-14
- PGRST205 (`public.categories`/`places`): a helyi tesztkörnyezetből hiányzó platformtáblák okozták. Csak helyi fixture javítja
  (`96_local_platform_home_minimal.sql`, select-only RLS). A `/` 500-ról 200-ra változott, 0 PGRST205. Production-migráció nem változott.
- Workspace-gyökér: `outputFileTracingRoot` = projektgyökér. Beágyazott worktree-ben, szülőmappás `package-lock.json`-nal a build
  PASS, figyelmeztetés nélkül. (Kontrollfuttatás a régi konfigurációval nem készült.)
- **B-14 (React #418) NYITOTT** – új bizonyíték nincs, javítottnak nem jelölve.

## F25.7 / F25.8 – futtató, indító, diagnosztika, futásidő
- Repository-felderítés (`rc-launch-template.ps1`):
  - nincs merev útvonal; a `$env:VK_REPO` felülírja a keresést;
  - jelölt csak saját `.git` mappás, 0a57e17-et tartalmazó munkakönyvtár lehet;
  - több jelöltnél csak az egyetlen `.vk-test-env`-es választható, egyébként STOP a listával.

  Önteszt 7/7 (pwsh 7), a sablon saját blokkjából. A Windows CI-ben PS 5.1 alatt fut.
- Élő, maszkolt stdout/stderr-streamelés:
  - csoport-, forgatókönyv- és lépésszám, eltelt idő, hátralévő csoportok;
  - csendjelzés, időkorlát-ok az utolsó kimenettel.

  Becsült hátralévő időt nem ír ki. Worktree-önteszt 58/58 (pwsh 7).
- Diagnosztikai ZIP:
  - belső E2E-naplók, strukturált eredmények (F12 JSON infra-pillanatképekkel), belső összesítés, bukott képernyőképek;
  - csak a saját `vk-karrier-parity` stack konténerállapota és maszkolt naplója.

  Referenciacsomag, privát forrás, `.env` és credentials kizárva.
- Futásidő: a lefedettség nem csökkent. Az ellenőrzőpont/folytatás (azonos commit + változatlan környezet) változatlanul működik.
  Mérhető gyorsítás nem készült; az O*NET-lépés kb. +5 s. A meglévő `vk-karrier-parity` stack nem törlődik.

## F25.9 – regresszió (LINUX-LOCAL, friss stack, 2026-12-29)

**Lépések (mind PASS):**
- alap+VK+hotfix
- release-paritás (PG 17.6)
- PostgREST/RLS
- SQL-jogosultság
- TSC, lint, next build ×2
- E2E asztali/mobil
- F8 szintetikus, valódi O*NET
- F9–F21 DB/RLS
- F21 negatív 389/0
- böngészős E2E-k
- F16 228/228
- F12 413/0/0
- CSP 22/22
- UAT-fiókok + füstpróba

**Unit:** a futásban FAIL (811/813). A két hibát az új fájlok okozták: a BOM nélküli nem ASCII PS-sablon, illetve a valódi O*NET-lépés
hiányzott a Windows E2E-futtatóból. Mindkettő javítva; a teljes manifest utána **813/813 PASS**.

**Belső összesítés:** 2087 PASS, 0 FAIL, 2 SKIP, 50 N/A.
- A 2 SKIP: Karrieriránytű, hiányzó valódi referenciacsomag.
- A Referenciaadat E2E (valódi csomag) itt SKIP.

**Production 0a57e17 kompatibilitás:** a séma nem változott, a B-07 bizonyíték érvényes.

## CI (kódcommit 5e5e1cb)
- Linux CI 52585917756: success – 45 PASS, 0 FAIL, 3 SKIP (2 privát referenciacsomag, 1 O*NET-fájl nincs a CI-ben); unit 813/813;
  F12 413/0/0; F21 389/0; belső összesítés 2070 PASS / 0 FAIL / 2 SKIP.
- Windows CI 52585917776: success – Windows PowerShell 5.1: worktree 59/59, felderítés 7/7; unit 813/813; tsc, lint, build.
  Ez NEM natív helyi Windows-Docker futás (B-01). A manifest-hash a Windows-checkout CRLF-sorvégei miatt eltér, a tartalom azonos.
- RC_FREEZE: 639 fájl (alkalmazáskód, összes migráció, tesztek, futtatók, manifestek, munkafolyamatok, lockfile), alap 5e5e1cb.

## Döntés
- **Technikai:** NO-GO, amíg a natív Windows Docker-futás az új RC-n teljes PASS-t nem ad. Kötelező kör: valódi v0.5 + O*NET 31.0
  → v0.6 építés/import/ellenőrzés, referencia-E2E, 12 forgatókönyv, belső összesítés PASS, UAT-kapu.
- **B és C:** NO-GO (jogi/DPIA elhalasztva). Hosztolt Supabase: NOT_SATISFIED.
