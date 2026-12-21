# Védett Karrier – release readiness (2026-12-20, release candidate)

Géppel olvasható, mindig friss állapot: `scripts/vk-release/readiness.mjs` (Windows: `scripts/vk-release/readiness.ps1 [-E2E]`) →
`.vk-release/readiness.json`. Ez a dokumentum pillanatkép. **A Karrier jelenleg nem élesíthető: A, B és C szakasz NO-GO.**

Release candidate: ág `release/karrier-rc-next15` (a `995ad22`-ből; legutóbbi: lásd 0. pont). Production: `65ab770` (hotfix, PASS). Hosztolt kapu: **NOT_SATISFIED**.

## 000000. Referencia-E2E javítása (acf415d Windows-futás után, 2026-12-22)

Windows acf415d: minden PASS, kivéve a tényleges referencia-E2E-t: `P0001 – career_profile_dimensions: RP esetén mind a 4
ordinal mező szükséges (sub_dim: autonomy_decision)`. **Gyökérok (tesztfixture-hiba):** a referencia-E2E a szintetikus
tesztfelhasználó preferenciáit az értéktípus (`value_type`) szerint töltötte; a `validate_career_profile_dimension_type()`
trigger az összehasonlítási típus szerint validál. Az `autonomy_decision` ordinális, de `RANGE_PREFERENCE` → mind a 4
min/max mező kötelező; a fixture csak a 2 max mezőt adta. Az alkalmazás és a referenciaadat helyes; a trigger helyesen
utasított el. A szintetikus futtatótesztcsomagban nem volt RANGE_PREFERENCE-aldimenzió értékkel, ezért ott nem jött elő.
**Javítás:** `scripts/e2e/_vkmm-preference-fixture.mjs` – a tényleges definícióból (comparison_type, tartomány, kategóriák,
gyakorisági opciók). Trigger, validáció, referenciaadat változatlan. **Regresszió:** egységteszt mind az 51 aldimenzióra és
mind az 5 típusra + a gyökérok reprodukálása; DB-teszt a valódi triggerrel (tranzakció, ROLLBACK) negatív kontrollal (P0001);
a futtatókban a referencia-E2E előtt. Frissítő: a SHA256 `<bundle>.sha256`, `.sha256.txt` néven is, soronként a bundle nevére.
Linux: unit 580/580, tsc, lint; DB-teszt PASS; referencia-E2E (mind az 5 típust lefedő szintetikus futtatótesztcsomaggal) 18/18,
Karrieriránytű 28/28, ismételt futás PASS. A valódi v0.5 csomag referencia-E2E-je: **NOT_RUN** (Windows-futtatás szükséges).

## 00000. Tényleges referenciaadat-integráció (2026-12-22, b1b1c3d után)

Javítások:
- **E2E-bizonyíték (Windows, b1b1c3d):** gyökérok 1 – a jelentés „Futás:” időpontja a futás VÉGE, ezért a korábban írt
  desktop/mobile `results.json` „régebbi a futásnál” lett; gyökérok 2 – StrictMode 2 alatt a discovery-eredmény hiányzó
  `results` mezőjének olvasása kivételt dobott → „olvashatatlan”. Javítás: futásazonosító (`VK_E2E_RUN_ID`) + commit +
  E2E-hatókör a `results.json` `evidence` mezőjében, a readiness ezzel azonosít (nem fájl-időbélyeggel); StrictMode-biztos
  mezőolvasás. Regressziós tesztek: CRLF, UTF-8 BOM, elavult/más futás/más commit/más hatókör, sérült, hiányzó, `null`.
- **Alkalmazáshiba (helyi E2E találta):** a két ékezetes slugú munkakörcsalád (`tisztasag-rendezettség`,
  `kezi-csomagolas-valogatás`) adatlapja 404 volt (a Next 15 kódolt paramétert ad). Javítás: `decodeSlugParam`.
- **Meglévő ellenőrző hibája:** a `reference-data-check` a jóváhagyott képességkapcsolatokat a teljes DB-ben számolta (a
  szintetikus importteszt sora a tulajdonos gépén is FAIL-t okozott volna) → az állományra szűrve; a feltétel változatlan.
- Új: `vedett-karrier-reference-e2e.mjs` (tényleges csomag: újraimport a szintetikus E2E után, motor-invariánsok mind a
  25 családra, lista, adatlapok darabszám-pontosan, Karrieriránytű-magyarázat = motor, leírások a csomagból, CSP, a végén
  hozzájárulás-visszavonás). Readiness: `reference.functional_e2e` (B/C; a csomag SHA256-jához kötve). Lefedettségi audit
  és szakértői validációs terv: `docs/vedett-karrier/reference/`.

Eredmények (Linux, helyi Docker, PG 17.6.1.127 paritás): teljes lánc PASS (egységteszt 570/570, tsc, lint, build, munkáltatói
E2E asztali/mobil, F2, Karrieriránytű); a javítások után Karrier+biztonsági egységteszt **574/574**; referencia-E2E a
**szintetikus futtatótesztcsomaggal** 18/18, Karrieriránytű 28/28 (0 SKIP), ismételt futás is PASS. A szintetikus csomag
csak a szkriptet igazolja: a **valódi v0.5 csomag funkcionális E2E-je NOT_RUN** (csak a tulajdonos gépén érhető el).

## 0000. Végleges RC (2026-12-22)

- **Production:** GitHub `main` = Vercel production = **1f7170c** (platformbiztonsági release lezárva: postflight 20/20, tulajdonosi
  Google-belépés és térképes útvonaltervezés OK; részletek: `docs/security/NEXT15_STANDALONE_RELEASE.md`).
- **Karrier RC:** a `release/karrier-rc-next15` HEAD-je; az 1f7170c leszármazottja (merge, nincs rebase/force). Tartalmazza: strukturált
  SKIP-kezelés, security-ág, Zod jitless CSP-javítás, CSP-ellenőrzés a Karrier E2E-ben (munkáltatói 16. ellenőrzés, Karrieriránytű
  nézetenként), `-Production` tulajdonosi indítás a frissítőben.
- **Linux teljes lánc (helyi Docker):** minden lépés PASS – paritás, F1/F2, PostgREST/RLS, SQL, unit, tsc, lint, build, E2E asztali/mobil
  17/0/0, Karrieriránytű; CSP-sértés 0; referenciacsomag SKIP. Lefedettség-kapu a valódi kimeneten: **BLOCKED** (2 belső SKIP).
- **Windows-szerű CRLF-checkout (0e9aa08-ról a frissítővel):** fast-forward PASS, npm ci, backup-core.sh hash helyes, unit 564/564,
  munkakönyvtár tiszta.
- **Bizonyítékok:** Windows-paritás 10/10 és mentési önteszt 12/12 érvényes (hatókör változatlan); az E2E-hatókör változott → a Windows
  E2E a frissítővel újrafut.
- **A/B/C:** A NO-GO (L0, D1, production mentés + preflight, Windows E2E az RC-n) · B NO-GO (+ L1–L5, D3, v0.5 referenciacsomag,
  E2E-lefedettség) · C NO-GO.

## 000. Security release előkészítése és Karrier-összehangolás (2026-12-22)

**Windows-bizonyíték (felhasználó, 2026-12-21, `0e9aa08`):** unit 556/556 · E2E 13/13 futtatói lépés · paritás 10/10 · mentési
önteszt 12/12 · PostgREST/RLS · tsc, lint, build · audit 0 critical/0 high · readiness kilépési kód 0. A Windows-napló a
Karrieriránytűnél belső SKIP-et írt, a jelentés mégis „Belső SKIP: nincs”-et → **hamis PASS** volt a `tests.e2e_functional_coverage`-ben.

| Tétel | Eredmény |
|---|---|
| P0 lefedettség-kapu (`037e0cf`) | a readiness a friss `e2e-results/*/results.json`-t és a futásnaplókat értékeli; hiányzó/elavult/olvashatatlan adat BLOCKED; 8 pozitív/negatív eset. A valódi Linux-kimeneten: **BLOCKED** (discovery 2 SKIP) |
| Security release-jelölt | `security/next15-standalone` `985429a` (kód = `81f2eac`; utána csak teszteszköz/dokumentáció). GitHub main = Vercel production = `65ab770`, READY; fast-forward; nincs `supabase/` változás; push dry-run PASS |
| Platformregresszió (izolált, helyi) | smoke 34 PASS / 0 FAIL / 6 BLOCKED · MapLibre 5 + éles CSP harness 16/16 · teljes unit 8 hiba = 65ab770-alapvonal |
| Production postflight-alapvonal (65ab770, csak olvas) | **20/20 PASS** (főoldal + fejlécek, fő útvonalak, védett oldalak, OAuth → Google, térképstílus és TileJSON, CSP alatti letöltés, kliensoldali hibák, asztali + mobil) |
| Karrier-összehangolás | `release/karrier-rc-next15` = a security ág **merge**-e (nincs rebase/force); 5 ütközés feloldva (Karrier-logika: RC oldala; lockfile: security ágé – dompurify 3.5.2, ws 8.23.4). Teljes Linux-lánc PASS (paritás, F1/F2, RLS, SQL 25 mp, unit 558, tsc, lint, build, E2E asztali/mobil/Karrieriránytű); teljes készlet 3768/3776, a 8 hiba = alapvonal |
| Migrációs sorrend | 6 új Karrier-migráció, mind a production utolsó verziója (`20261211000060`) után; meglévő migráció nem módosult; release-SQL manifest/hash és F1 atomi fájl naprakész |
| Változó teszthatókörök | `e2e` (lockfile + `scripts/e2e`) → a Windows E2E újrafut; a Windows-paritás és a mentési önteszt bizonyítéka érvényes marad |
| P4 | `scripts/vk-release/prod-backup-preflight.ps1` (egy parancs; nem futott – a security release és a végleges commit után); hatókör: `MENTES-HATOKOR.md` |
| P5 | a frissítő a Letöltésekben lévő eredeti `vedett-karrier-referencia-v0.5.zip`-et automatikusan importálja (meglévő importálóval); a csomag még nincs meg |

**Döntés:** security release – technikailag **GO**, tulajdonosi jóváhagyásra vár. Karrier A – **NO-GO** (L0, D1, production
mentés + preflight, Windows E2E az új commiton). B – **NO-GO** (L1–L5, D3, referenciacsomag, E2E lefedettség). C – **NO-GO**.

## 00. Windows-eredmény (a43c68a) és technikai lezárás (2026-12-21)

**Felhasználó által igazolt Windows-futás (a43c68a, PS 5.1, Node 24.17.0):** paritás 10/10 és mentési önteszt 12/12 (érvényes
bizonyíték, nem futott újra), E2E 13/13 futtatói lépés PASS (asztali 109 mp, mobil 68 mp, Karrieriránytű 43 mp – 2 belső SKIP:
nincs importált v0.5 képességleírás), E2E-build 192 mp, tsc/lint/build PASS, audit 0/0 critical/high, unit 536 → 533 PASS, 3 FAIL;
teljes idő 12 p 13 mp.

**Kijavított hibák**
1. `vk-env-note-privacy` (és a biztonsági másolata): Windowson a `join` `\`-t ad, így a definíciós fájl kizárása
   (`endsWith('employer/data.ts')`) nem működött → a `data.ts` hamisan „felhasználónak” számított. Javítás: az útvonalak a forrásnál
   `/`-re normalizálva; az elvárás változatlan. A teljes `employer_note`-lánc átnézve: egyetlen kódbeli olvasó a tulajdonosi
   szerkesztőoldal → `getEnvValuesForOwner` → `vk_get_own_job_role_env_notes` (SECURITY DEFINER, `owner_user_id = auth.uid()`);
   publikus lekérés `ENV_VALUE_PUBLIC_COLUMNS` (employer_note nélkül, `null`-ra állítva); kompatibilitás, publikus oldal, export,
   preferencialap nem kéri. Új valódi API-tesztek: anon RPC, anon `select(*)` (tiltott), másik munkáltató és admin közvetlen
   olvasása (tiltott), admin RPC (nincs megjegyzés), felfüggesztés után idegen/anon. Adatszivárgást nem találtunk.
2. `backup-core.sh` CRLF Windowson: reprodukálva friss `core.autocrlf=true` checkouttal az `eol=lf` szabály előtti commitról, majd
   fast-forwarddal (hash `7f16576d…`, `git status` tiszta – a Git a változatlan blobot nem írja át). A frissítő újrakivételi regexe
   (`attr/\S*eol=lf`) nem illeszkedett a `attr/text eol=lf` alakra → javítva; a Windows-checkouton 22 ilyen fájl volt. A rögzített
   hash és az ellenőrzés változatlan.
3. `tsconfig.tsbuildinfo` követett generált fájl volt → kivéve a Git-ből, `*.tsbuildinfo` a `.gitignore`-ban; a frissítő az egyetlen
   ilyen maradványt visszaállítja, minden más változásnál STOP.
4. Frissítő: nincs kötelező helyi ágnév (main/master/production/security/* tiltott; repó-azonosság: a 65ab770 commit; HEAD a
   bundle release-ágának őse); repó-felismerés két szint mélyen (`Projekt\0624\_karrier_parity_1216`); a diagnosztikai ZIP csak a
   mostani futás fájljait tartalmazza.
5. Readiness: a konzol a tényleges bizonyítékforrást írja ki (nem rögzített commitot); a unit-hatókör Linuxon és Windowson azonos
   (Karrier 26 fájl/536 + biztonsági 3 fájl/18 = 29 fájl/554 – a korábbi eltérés oka: a Windows-readiness a `__tests__/security`
   mappát nem futtatta); fájlonkénti/tesztesetenkénti manifest (`.vk-test-env/diag/unit-manifest*.json*`); E2E-bizonyíték azonos
   hatókörnél újrahasznosul; a belső SKIP-ek külön jelennek meg, és új kapu (`tests.e2e_functional_coverage`) blokkolja a B/C-t,
   amíg referenciaadat hiányában funkció nem lett ellenőrizve.

## 0. Next 15 kompatibilitási javítás és E2E-stabilizálás (2026-12-20, `61d878c` + `cf65f4c`)

Bizonyítékkategória: **LOCAL-DOCKER** (Linux konténer, helyi Supabase PG 17.6.1.127) – nem hosztolt, nem production, nem Windows.

**Javított hibák**
1. *Szinkron request API (P0, közös infrastruktúra).* A `lib/next-compat/sync-request.ts` `UnsafeUnwrapped` casttal szinkron
   `cookies()`/`headers()`-t adott; minden hívás `createCookiesAccessError`-t és stack trace-t írt (a33ac8e dev-napló: 279 008 sor,
   45 810 „should be awaited”, 22 905 hibaobjektum). Javítás: `createClient()` aszinkron (`await cookies()`), 88 fájl / 233 hívás
   `await createClient()`; `auth.ts`, fiók-törlés, `AppDownloadBadges` `await headers()/cookies()`; a shim törölve. Üzleti logika nem változott.
2. *Szerverkomponensben eseménykezelő (Karrier).* `munkaltato/lehetosegek/[id]` „Lehetőség lezárása” gombja `onClick`-et kapott
   szerverkomponensben → renderhiba. Javítás: `ConfirmSubmitButton` kliensgomb (azonos megerősítő szöveg).
3. *`GET /` 500 a helyi tesztkörnyezetben:* PGRST205 (`public.places`, `public.categories` hiányzik) – az izolált Karrier-teszt-DB-ben
   nincsenek más modulok táblái. **Tesztkörnyezeti jelenség, nem production-hiba**; nem javítjuk (más modul sémája).
4. *Futtató:* a 3000-es port foglaltsága esetén a tesztek idegen szerver ellen futhattak (hamis PASS kockázata) → STOP; a saját
   szerver folyamatcsoportja áll le (globális `pkill` minta megszűnt); a saját szerver életben léte ellenőrzött.
5. *Rate limit a gyors E2E-ben:* production builddel a /belepes 20 kérés/perc IP-limitje (szándékos védelem) a csoportok között
   betelt → 429. A limit nem lazult; a belépés a szerver `Retry-After` idejét várja ki (max. 2 újrapróba, naplózva).
6. *readiness:* tsc, lint és build egymástól függetlenül fut; *PS 5.1:* nem ASCII `.ps1` BOM nélkül → parser-hiba
   (`karrier-test-env.ps1` javítva; tesztkapu minden `.ps1`-re).

**Mérés (Linux, azonos stack, teljes `run-local-docker.sh --fresh --parity`)**

| | a33ac8e, `next dev` | javított, `next dev` | javított, `next build` + `next start` |
|---|---|---|---|
| Teljes lánc | 9 p 30 mp | 3 p 43 mp | 3 p 30 mp |
| E2E-szakasz (szerverindítástól) | ~468 mp | ~140 mp | ~141 mp, ebből build 26 mp |
| Munkáltatói asztali / mobil / Karrieriránytű | ~214 / ~195 / ~53 mp | 50 / 42 / 48 mp | 18 / 62 / 35 mp |
| Szervernapló | 279 008 sor (19 MB) | 489 sor | 168 sor |
| „should be awaited” / `createCookiesAccessError` | 45 810 / 22 905 | **0 / 0** | 0 / 0 (prod nem ír ilyet – nem bizonyító) |
| Eseménykezelő-renderhiba | 4 | 0 | 0 |
| `GET /` 500 (PGRST205, tesztkörnyezet) | 53 | 51 | 0 |

A Windows-számok (asztali ~18 p, mobil ~19 p, teljes ~46 p) a felhasználó mérése; **a javítás utáni Windows-idő NOT_RUN**.

**Eredmények (Linux, `cf65f4c`)**: E2E munkáltatói asztali 16/16, mobil 16/16 (prod és dev módban is); Karrieriránytű PASS;
régi URL-ek PASS; PostgREST/RLS, hotfix API, release-paritás, F1/F2, szintetikus referencia PASS; SQL-jogosultsági tesztek
**9/9 csomag, 273 ellenőrzés PASS PG 17-en** (a postgres:16 letöltése Docker Hub 429 miatt BLOCKED); Karrier unit 554/554;
tsc 0, lint 0 hiba, build PASS; production audit 0 critical, 0 high, 3 moderate, 4 low.

**`security/next15-standalone` (`4b241d7`)**: ugyanaz a közös async javítás Karrier-funkció nélkül; tsc/lint/build PASS; teljes
tesztkészlet 3615/3623 – a 8 hiba név szerint azonos a production-alapvonallal (65ab770); audit 0 critical, 0 high.
Böngészős Auth/OAuth/Útvonal/Család/Közösség/Akadémia E2E: **BLOCKED** – a helyi teszt-DB-ben nincsenek ezeknek a moduloknak
a sémái (lásd PGRST205), production/Család-tesztprojekt használata tilos.

**Bizonyítékok**: `evidence.win-parity` és `evidence.backup-selftest` a felhasználó a33ac8e-n közölt 10/10 és 12/12 eredményével
frissítve (hatókörük a33ac8e óta változatlan → újrahasznosítható). `tests.browser_e2e`: az E2E-hatókör változott → Windows-futtatás
szükséges. Funkcionális audit: a fenti E2E- és unitkészlet fedi; PDF/megosztás/fióktörlés böngészős végig-próbája nem készült.

## 1. Szakaszok és döntés

| Szakasz | Jelentés | Döntés | Hiányzó bizonyíték / jóváhagyás |
|---|---|---|---|
| **A – technikai telepítés zárt funkciókapukkal** | kód + DB (F1–F5); funkciókapuk zárva | **NO-GO** | böngészős E2E a Windows gépen (`tests.browser_e2e`); friss production mentés + izolált visszaállítás (`prod.backup_restore`); friss read-only preflight (`prod.ro_preflight`); a telepítés adatkezelési jóváhagyása (`approval.deploy_data`, L0); tulajdonosi kockázatelfogadás (D1) |
| **B – korlátozott pilot** | allowlistes felhasználók, kapuk nyitása | **NO-GO** | A; hosztolt teszt vagy erről szóló döntés (D3); L1–L5 jogi/szakmai jóváhagyás; v0.5 referenciacsomag |
| **C – nyilvános indulás** | mindenki | **NO-GO** | B; a pilot értékelése |

A függőségi kapu (`deps.audit_production`) mostantól **mindhárom** szakaszt blokkolja, és a `release-check.mjs` minden célra
önállóan is lefuttatja (critical sosem menthető fel; ismeretlen állapot = FAIL). Az RC-n: **0 critical, 0 high → PASS**.
Az A-technical alternatív bizonyíték csak akkor fogadható el, ha a readiness-jelentésben a kötelező ellenőrzések (függőség, unit, build,
E2E, mentés, preflight, titokkeresés, deploy-data) mind PASS ugyanerre a commitra; egy kézzel átírt „GO” elutasításra kerül.

## 2. Ellenőrzések (2026-12-20, Linux konténer; a Windows-futtatás a felhasználónál)

Bizonyítékkategória: **LOCAL-DOCKER** (helyi Supabase-stack Docker Hub image-ekből, PG 17.6.1.127) – nem hosztolt, nem production.

| Ellenőrzés | Eredmény | Megjegyzés |
|---|---|---|
| Teljes helyi lánc (`run-local-docker.sh --parity`) | **PASS** minden lépés, kivéve SQL-jogosultsági tesztek | SQL: **BLOCKED** – Docker Hub 429 (postgres:16 letöltés); a 46/46 korábbi eredményt a változások nem érintik |
| Release-paritás (valódi release-fájl, nem superuser, ROLLBACK, hibainjektálás) | PASS | a bash-ág szintetikus auth-csonkjának hibája javítva (NOT NULL display_name) |
| PostgREST/RLS · hotfix API · referencia-import (szintetikus) · régi URL-ek | 32/32 · 9/9 · 13/13 · 19/19 | |
| Karrier unit | **534/534** (LF) és **529/529 CRLF-checkouttal** (Windows `core.autocrlf=true` emulációja a javítások előtt 523/529) | lásd 3. pont |
| Böngészős E2E munkáltatói (asztali / mobil) | **16/16 · 16/16** | Playwright 1.66.0 + Chromium; a UI-javítások után újrafuttatva |
| Karrieriránytű E2E (asztali + mobil) | **24/24** | |
| Akadálymentesség (axe, WCAG 2.1 AA, 12 oldal × 2 nézet) | Karrier-saját elemek: **0 serious/critical** | a közös lábléc, fejléc-CTA és belépőoldal hibái maradtak (más modul) – 6. pont |
| TypeScript · lint · production build | 0 · 0 hiba · PASS | |
| npm audit (production / teljes) | 0 critical, 0 high / 0 critical, 0 high | változatlan |
| Windows PS 5.1 futtatás | **NOT_RUN** | parser-ellenőrzés (pwsh 7.5) és a módosított PS-függvények logikai próbája PASS |
| Hosztolt teszt | **NOT_SATISFIED** | |

## 3. Windows-eltérések oka és javítás (2026-12-20)

- **9 Windows unit-hiba:** 6 közvetlenül reprodukálva Linuxon CRLF-checkouttal (`core.autocrlf=true`): forrásszöveg-ellenőrző tesztek
  `\n`-re illesztettek, és a hash-rögzített eredeti mentőszkriptek Windows-checkouton nem voltak bájtazonosak. 1 további: `grep` hívás
  `cmd.exe` alatt (Windowson nincs). Javítás: `.gitattributes` `eol=lf` a hash-védett fájlokra, sorvég-normalizált tesztolvasás,
  Node-alapú bejárás. Ha a következő Windows-futtatás is hibát mutat, a `.vk-test-env/diag/karrier-unit.json` (maszkolt) pontosan
  megnevezi a bukó teszteket – a fennmaradó eltérésre nem állítunk okot bizonyíték nélkül.
- **Asztali E2E Windows-hiba:** Linuxon ugyanaz a lánc PASS, így a hiba platform- vagy futtatófüggő; a konkrét ok Windows-napló nélkül
  nem bizonyított. Javítva: a `readiness.ps1` eddig a gyermekfolyamat teljes kimenetét elnyelte (nincs élő visszajelzés, hibás kilépési-
  kód értékelés); a független csoportok (mobil, régi URL, Karrieriránytű) már nem maradnak ki; útvonal-bemelegítés a Windows `next dev`
  lassú első fordítása miatt; hibánként URL, HTTP-státusz, hibaüzenet, konzol-/oldalhiba, hibás kérések, képernyőkép; maszkolt ZIP.
- **Bizonyítékok:** E2E hatókör-alapú kulcs (`scripts/vk-release/evidence-scope.mjs`) – csak dokumentációs commit nem érvényteleníti;
  `e2eEvidence` hibája (az első táblázatsort kihagyta) javítva. A mentési önteszt hatóköre kiegészült a `.gitattributes`-szal, mert a
  Windows-checkout bájtjai megváltoztak → a readiness az öntesztet **automatikusan újrafuttatja** (SELFTEST, nem production-bizonyíték).
  A Windows-paritás (`ba6bd01`, 10/10) érvényes marad: a hatóköri fájlok nem változtak, a release-fájl olvasása sorvég-független.
- **L0 javítva:** az F1 **nem** visz át régi munkáltatói adatot (tételesen: `OWNER_DECISION_PACKAGE.md`).
- **Next.js-biztonsági frissítés leválasztható:** `security/next15-standalone` ág a production `65ab770`-ből (Next 15.5.31, maplibre 5,
  zod 4, adm-zip, postcss, audit fix; Karrier-DB-release nélkül): ci/tsc/lint/build PASS, audit 0 critical/high, teljes tesztkészlet
  3614/3623 – a 9-ből 8 a production ismert hibája, 1 (MapLibre 5 dasharray) az RC-vel azonos módon javítva. Böngészős E2E ezen az ágon:
  NOT_RUN. Csak előkészítés; push/deploy nem történt.

## 4. Célzott biztonsági audit – eredmény

Nem talált új kihasználható hibát a Karrier-kódban: nincs service_role kliens a Karrier-útvonalakon (csak RLS), minden SECURITY DEFINER
függvény rögzített `search_path`-szal; a munkáltatói státusz oszlopszintű GRANT + trigger + append-only napló mögött; a megosztás
7 napos lejáratú, visszavonható, rate-limitelt, `noindex`, `no-store`, `no-referrer`; nincs `dangerouslySetInnerHTML`, nyílt
átirányítás (safeReturnPath), személyes adatot naplózó hívás vagy felhasználói URL-re irányuló szerveroldali fetch. A régi VédettMunka
oldalai és adminfelületei konfigurációs átirányítással, a server actionök és API-k fail-closed guarddal zártak; a DB-szintű F2-zárás a
Karrier release része (élesben még a régi kód fut). Javított lelet: lásd 3. pont.

## 5. Üzemeltetés: healthcheck, STOP és helyreállítás

- **Healthcheck (read-only):** `node scripts/vk-release/preflight-readonly.mjs --phase=post` – migrációs napló (névvel), HMAC-kulcs,
  nyitott funkciókapu, hotfix-objektumok, release-állapot (none/complete/partial); titkot és személyes adatot nem olvas.
  A Vercel runtime-hibákat a meglévő Vercel-napló mutatja; új (fizetős) monitorozás nincs.
- **STOP:** bármely FAIL vagy `partial` állapot → a funkciókapuk zárva maradnak, további lépés nincs.
- **Helyreállítás:** sorrend: kód-deploy READY → egy tranzakciós DB-release → postflight. Deploy-hiba esetén a DB-lépés el sem indul.
  DB-hiba esetén a tranzakció teljesen visszagörget; ekkor az új kód zárt kapukkal a régi sémán fut (a Karrier-oldalak hibát
  adhatnak, más modult a release nem érint) → a DB-lépés javítás után újraindítható. A régi kódra való Vercel-rollback a DB-release
  **után** nem kompatibilisnek tekintendő (az F2 zárja a régi táblákat); ezt nem teszteltük. Production DB-visszaállítás a mentésből
  **csak külön tulajdonosi jóváhagyással**; automatikus, adatvesztő rollback nincs.

## 6. Összevont döntési csomag

Lásd `OWNER_DECISION_PACKAGE.md` – egyetlen lista a tulajdonosi, jogi, szakmai és élesítési döntésekről (L0–L5, D1–D4).
Egyik sincs megadva; a rendszer egyiket sem tekinti automatikusan teljesültnek.

Új infrastruktúraköltség: **0 Ft**.

## 7. Közös komponensek hibái

A Karrier oldalain is megjelenő, de más modulhoz tartozó akadálymentességi hibák: `CROSS_MODULE_FINDINGS.md` (nem módosítva).
