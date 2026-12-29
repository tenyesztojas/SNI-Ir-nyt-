# W3 – F8 referenciaadat-pipeline: alternatív jelöltek, lefedettség v0.5→v0.6, végső forrásfeloldás (2026-12-29)

Alap: `d6ee558`. Migráció nincs (a meglévő `vk_validation_items.source_value` jsonb mezőt használja). F9 UI nem változott.
**A valódi v0.6 csomag továbbra is BLOCKED** (privát v0.5 + O*NET 31.0 csak a tulajdonos Windows-gépén). Minden itteni
futás SZINTETIKUS bemenetű; a szintetikus csomag és jelentés kifejezetten így jelölt, nem valódi és nem validált.

## Mit implementáltam
1. **Megfeleltetés alternatív jelöltekkel** (`scripts/vk-test-env/reference-mapping.mjs`, pipeline `0.6.0-pipeline.2`)
   - `crosswalk-v06.json` új alak: `families.<slug> = { primary: { onet_soc[], isco08[] }, uncertainty, rationale_hu,
     alternatives_status: assessed|not_assessed, alternatives: [{ system: onet_soc|isco08, code, rationale_hu, uncertainty }] }`;
     a régi (tömb) alak és a `from-base` (v0.5 `source_occupation_codes`) továbbra is megy → alternatívák „nem értékelt”,
     fő jelölt bizonytalansága `high` (nincs kitalált jelölt).
   - Csomag: új `job_family_occupation_mapping` szakasz, minden családhoz pontosan egy bejegyzés (`no_crosswalk`, ha nincs).
     Alternatívák rangsor nélkül, kanonikus (rendszer+kód) sorrendben. Értéket KIZÁRÓLAG a fő O*NET-SOC jelölt ad (teszt igazolja).
   - Sémakapu: `reference-import.schema.json` (additív, opcionális szakasz) + `validateMappingSection` (pipeline és importáló):
     rangsor/pontszám/súly mező, ismeretlen mező, hibás kód, hiányzó indoklás/bizonytalanság, ismétlés, fő = alternatíva,
     not_assessed + alternatíva, nem kanonikus sorrend, hiányzó család → elutasítva.
   - Szakértői felület: `reviewSourceValue` → offline CSV `forras_ertek`, F9 tétel `source_value` = `{ forrasertek, megfeleltetes }`
     (a meglévő „Eredeti forrásérték” mező JSON-ként mutatja). Megfeleltetés nélküli (régi) csomagnál változatlan → régi
     sor-ellenőrzők nem változnak. `reference-validation-export.mjs`: `--package=`, új `fo_jelolt`, `alternativ_jeloltek` oszlop.
     `validation-batch-import.mjs`: 3 soros, minimális változás (ugyanazt a függvényt hívja).
   - Licencszűrés: `classifyLicense` (open/internal/synthetic/restricted/unknown/missing). KSH/korlátozott/ismeretlen licencű
     forrás nyers `source_value`-ja nem kerül a kimenetbe (jegyzet + darabszám a jelentésben); `feor08` fő mező és alternatíva,
     valamint korlátozott forrású alternatíva kimarad.
2. **Lefedettség v0.5 → v0.6** (`reference-coverage-audit.mjs --compare`): alapútvonalak `<dir>/vk-reference-data-v1.json` és
   `<dir>/v06-out1/vk-reference-data-v0.6.0.json`; kimenet `<dir>/audit-v05-v06` (JSON, MD, 2 CSV, SHA256SUMS). Determinisztikus
   (két futás bájtazonos, ellenőrizve), bejegyzésszintű átmenetek, értékvesztés/eltűnés figyelmeztetés, családonként/dimenziónként,
   megfeleltetés-összesítés. Szintetikus bemenet → `synthetic: true`, `real_reference_data: false`, „SZINTETIKUS” banner.
   Hiányzó csomag → BLOCKED (3). A runner az F8.4 PASS után automatikusan futtatja.
3. **Végső forrásfeloldás** (`reference-sources.mjs`; belépési pont: `reference-pipeline-v06.mjs --resolve-sources`, és minden
   normál pipeline-futás is ezzel kezd): v0.5 (JSON vagy ZIP, séma, licencjelölés), O*NET (ZIP-tartalom, SHA256 vs. provenance,
   verzió 31.0, CC BY 4.0, hivatalos onetcenter.org URL, oszlopséma; kézi letöltésnél a `db_31_0_text` név igazol, rögzítve, hogy
   nincs provenance), megfeleltetés-séma, elvárt manifest. READY 0 · BLOCKED 3 · FAIL 1 (hash-eltérés). Tulajdonosnak érthető ok,
   pl. „Hiányzik az O*NET 31.0 … Futtasd a runnert -FetchOnet kapcsolóval”. `--synthetic` csak teljesen szintetikus bázissal engedett.
4. **Runner** (`vk-master-runner.ps1`, minimális): pipeline-hívás `--onet-zip` argumentummal, kód 3 → BLOCKED (nem FAIL) az
   „F8 forrásfeloldás” sorral; nem kész bemenetnél `--resolve-sources` adja a pontos okot; PASS után lefedettségi jelentés.
5. `f8-synthetic-package.mjs`: szintetikus licencjelölés, szintetikus megfeleltetés 2 alternatívával, `--synthetic`.

## Tesztek (tényleges eredmények, helyi Linux, közös stack)
- Új unit: `__tests__/vedett-karrier/vk-reference-alternatives-f8.test.ts` 12/12; teljes Karrier unit-csomag **750/750**.
- Új DB-integráció: `scripts/vk-test-env/reference-alternatives-db-test.mjs` **16/16** (import → köteg → alternatívák a tételekben,
  RLS szakértő/kívülálló, licencszűrés a DB-ben, izoláció: egy külső tranzakció ROLLBACK-kel, az importáló BEGIN/COMMIT-ja mentési pont).
- `validation-db-test.mjs` az új szintetikus csomaggal 34/34. tsc 0 hiba, lint 0 hiba. pwsh önteszt 52/52.
- `run-local-docker.sh`: két új lépés (szintetikus lefedettség, alternatívák DB-teszt).

## Nyitott
- A valódi v0.6 csomag és a valódi lefedettségi jelentés: BLOCKED (tulajdonosi Windows-futás `-FetchOnet` + privát v0.5).
- Valódi szakértői `crosswalk-v06.json` (fő jelölt + alternatívák) nincs; `from-base` esetén az alternatívák „nem értékelt”.
- Windows-runner valós futása nem történt (csak a pwsh-önteszt és szintaxis-ellenőrzés).
- RTM-sor („alternatív jelöltek mező hiányzik”) frissítése az integrátor feladata (nem az én fájlom).
