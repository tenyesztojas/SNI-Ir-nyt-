# A munkafolyamat – F9 teljes szakértői munkafelület (Védett Karrier)

Állapot: implementálva és helyben tesztelve (helyi Docker-Supabase + `next start`, szintetikus szakértőkkel).
Valódi szakértői validáció NEM történt, és nincs is szimulálva production-adatként. Production nem érintett.

## Mi készült el

A meglévő F9-rendszert bővíti (vk_validation_*), nem épít párhuzamosat.

- **Keresés és szűrés**: szerveroldali, URL-paraméteres (`q`, `family`, `sub`, `dimension`, `source`, `status`, `unc`, `sort`, `group`, `p`).
  A szabad szöveges keresés kis- és nagybetűtől, valamint ékezettől független, és ezekben keres: tételazonosító, munkakörcsalád,
  aldimenzió kódja és neve, képesség, forrás, forráselem, transzformáció, megjegyzés.
  Az állapotok: feldolgozatlan, elfogadva, módosítva, elutasítva, ismeretlenként hagyva, további vizsgálat.
  Az URL-paramétereket a szűrő mezőnként hibatűrően kezeli: egy érvénytelen érték csak a saját mezőjét állítja vissza.
  Lapozás: 50 tétel oldalanként.
- **Csoportosítás**: munkakörcsalád, aldimenzió, fődimenzió vagy forrás szerint.
- **Áttekintés (dashboard)**:
  - saját előrehaladás állapotonként, darabszámmal és aránnyal; az arány lefelé kerekít, így 100% csak teljes készültségnél jelenik meg;
  - csomagonkénti táblázat;
  - a feldolgozatlan tételek, köztük az 5 legbizonytalanabb;
  - a legutóbbi 10 döntés; a többi szakértő neve nem jelenik meg, csak „Másik szakértő”.
- **Tétel részletei**: eredeti forrásérték, transzformáció, transzformált (javasolt) érték, eredet, bizonytalanság, forrás, indoklás vagy megjegyzés.
  Megjelenik a teljes döntési és módosítási előzmény is: minden verzió, a módosításoknál „régi → új érték”, a forrásmegjegyzés és az időpont.
  A „Módosítom” döntésnél az új érték az aldimenzió értéktartományából választható.
- **Döntéstípusok**: elfogadás (JOVAHAGY), módosítás (MODOSIT: új érték és indoklás kötelező), elutasítás (ELUTASIT),
  ismeretlenként meghagyás (NEM_MEGHATAROZHATO), további vizsgálat (TOVABBI_INFO, illetve MAS_KOMPETENCIA).
  Mind megvolt már a sémában, így a döntéseknél nem kellett sémát módosítani; a felület címkéi pontosítva lettek.
- **Tömeges döntés előnézettel**: a kijelölés és a döntés egy GET-űrlapon megy át az előnézetbe, amely a következőket mutatja:
  - az érintett tételek listáját;
  - a homogenitást;
  - a blokkoló okokat: heterogén kijelölés, MODOSIT, ismeretlen vagy magas bizonytalanságú tétel elfogadása, idegen azonosító.

  Mentés csak indoklással és megerősítéssel történik, a meglévő `vk_validation_bulk_decide` hívásával.
- **CSV-export a szűrt nézetből**: ugyanazokkal a paraméterekkel működik, mint a lista. CSV-injekció ellen a `=`, `+`, `-`, `@`,
  tabulátor vagy CR kezdetű cellák aposztrófot kapnak. Új oszlopok: forras_azonosito, eredeti_forrasertek, megjegyzes, allapot.
  Szűrő nélküli régi link esetén a teljes csomag exportálódik.
- **Ellenőrzött CSV-import előnézettel**:
  - **Sémaellenőrzés**: hiányzó vagy ismétlődő oszlop, eltérő oszlopszám.
  - **Minden hibás sor listázva**: ismeretlen sor_id, módosított sor-ellenőrző, többször szereplő sor, érvénytelen döntés.
  - **Duplikációkezelés**: a jelenlegi döntéssel azonos sor „változatlan”, nem keletkezik belőle új verzió.
  - **Ismételt import elleni védelem**: fájl-SHA-256, szakértőnként és csomagonként; a felület is jelzi, és DB-index is kikényszeríti.
  - **Alkalmazás**: csak megerősítés után, egyetlen tranzakcióban. Hibás sort tartalmazó, elavult (2 óránál régebbi), lezárt vagy elvetett előnézet nem alkalmazható.
- A szakértő **nem fér hozzá** a felhasználók személyes profiljaihoz; ezt negatív DB-teszt igazolja.

## Fájlok

- `supabase/migrations/20261229000000_vedett_karrier_validation_workspace.sql` (új, additív, idempotens)
- `lib/vedett-karrier/validation/model.ts`, `data.ts`, `decide.server.ts` (bővítve)
- `app/vedett-karrier/szakertoi-validacio/page.tsx`, `export/route.ts`, `muvelet/route.ts`
  - új műveletek: `import_preview`, `import_apply`, `import_cancel`;
  - a régi `reimport` mostantól csak előnézetet készít.
- `components/vedett-karrier/validation/{labels.ts,Dashboard.tsx,ItemDetail.tsx,Panels.tsx}` (új, szerverkomponensek, JS nélkül működnek)
- Tesztek:
  - `__tests__/vedett-karrier/vk-validation-workspace-f9.test.ts` (új)
  - `vk-validation-model-f9.test.ts` (az új állapotokhoz igazítva)
  - `vk-cutover-f1-2.test.ts`: minimális bővítés. A F9 utáni additív Karrier-migrációk egyedi verziójúak és az F9 után futnak; nem számítanak „régebbinek”. Ez a többi párhuzamos ágat is érinti.
- Szkriptek:
  - `scripts/vk-test-env/validation-workspace-db-test-f9.mjs` (új)
  - `scripts/vk-test-env/validation-workspace-e2e-f9.mjs` (új)

## Migráció

`20261229000000_vedett_karrier_validation_workspace.sql`:

- **`vk_validation_imports`**: RLS; SELECT a saját sorokra vagy adminnak; INSERT csak szakértőnek, saját névre, preview állapotban; UPDATE és DELETE kliensről nincs.
- **Triggerek**:
  - beszúráskor a szerver írja az időbélyeget és az állapotot;
  - a tartalom nem módosítható, csak a preview → applied | cancelled átmenet megengedett.
- **Részleges egyedi index**: `(batch_id, expert_user_id, file_sha256) WHERE status='applied'`.
- **`vk_validation_apply_import(uuid)`** és **`vk_validation_cancel_import(uuid)`**:
  - SECURITY DEFINER, `SET search_path = public, pg_temp`;
  - anon nem kap jogot;
  - minden sort a meglévő döntés-guard ellenőriz.
- Index: `vk_validation_decisions (created_at DESC)`.

A helyi közös DB-n kétszer is lefutott (idempotens). A `vk-sql-security-audit-f21` PASS.

## Tényleges teszteredmények (helyi, 2026-12-28)

- `tsc --noEmit`: 0 hiba. `next lint`: 0 hiba, csak a meglévő, más modulokban lévő figyelmeztetések.
- Teljes Karrier unit-csomag: **659/659 PASS**, ebből 13 új F9-munkafelület-teszt.
- `validation-workspace-db-test-f9.mjs` (DB/RLS): **49/49 PASS**. Igazolja, hogy:
  - nem szakértő nem lát és nem ír;
  - más szakértő importja nem látható és nem alkalmazható;
  - append-only működik;
  - ismételt import elutasítva;
  - megszakított import (hiba a 2. sorban) után 0 döntés marad, az előnézet preview marad;
  - idegen csomag tétele, elavult és elvetett előnézet nem alkalmazható;
  - 9 személyes táblán a szakértő 0 sort lát.
- Regresszió:
  - `validation-db-test.mjs`: 34/34 PASS;
  - `validation-http-smoke.mjs`: 11/11 PASS;
  - `karrier-browser-e2e-local.mjs`: 30/30 PASS (a régi F9-címkék kompatibilisek).
- `validation-workspace-e2e-f9.mjs`: böngészős E2E desktop 1280 és mobil 375 nézetben, a teljes munkafolyamatra, axe-méréssel.
  - Az utolsó futás: **80/80 PASS**.
  - A javítások utáni 5 futásból 3 volt 80/80; kettő 79/80 lett egy időszakos React #418 hidratálási hiba miatt (lásd lent).
  - Az axe serious/critical eredmény minden mért nézetben 0, és nincs vízszintes túllógás.

## Javított hibák a tesztelés közben

- Mobilon (375 px) a `fieldset` min-content szélessége 3 px túllógást okozott; javítás: `min-w-0`.
- A görgethető táblázattárolók nem voltak billentyűzettel fókuszálhatók (axe `scrollable-region-focusable`, serious).
  Javítás: `tabIndex=0`, `role=region` és egyedi `aria-label`.

## Nyitott pontok (őszintén)

- **Időszakos React #418 (hidratálási eltérés)**:
  - Desktop nézetben, a döntés mentése utáni 303-as átirányítással betöltött oldalon jelentkezett, 5 futásból 2-szer.
  - Izoláltan nem reprodukálható: 45 GET-betöltés és 20 POST→303 kör alatt 0 hiba.
  - A munkafelület komponensei kizárólag szerverkomponensek. A gyanú a közös layout kliensoldali komponenseire esik
    (Header, AccessibilityProvider, PWA-, Analytics-komponensek), de a gyökérok nincs igazolva.
  - Az E2E ellenőrzése szigorú maradt, nem lett lazítva.
- A szerveroldali szűrés a csomag összes tételét memóriába tölti (1000-es lapokban). Ez a jelenlegi méretnél (~15–1000 tétel) megfelelő;
  több tízezer tételnél DB-oldali szűrésre kell váltani.
- A tömeges döntés a meglévő DB-függvény korlátai szerint csak elfogadás, elutasítás vagy ismeretlenként meghagyás lehet.
  A „további vizsgálat” tömegesen nem adható; ennek bővítése nem volt része a feladatnak.
- Valódi szakértői validáció és szakértő-kijelölés: külső tulajdonosi feladat, nem technikai hiány.
