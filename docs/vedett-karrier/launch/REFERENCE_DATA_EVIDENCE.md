# Referenciaadat-minőség (v0.6) – bizonyíték (W3 / F31)

Állapot: **a módszer és az eszköz VERIFIED (szintetikus és helyi teszt-adaton); a valódi v0.6 referenciaadat minősége BLOCKED (B-02)**.
A privát v0.5 csomag ebben a környezetben nem érhető el, ezért valódi v0.6-csomagról itt nincs szám. Ez a dokumentum **csak
aggregált darabszámokat** tartalmaz. Ezekből érték, forrásérték vagy foglalkozáskód nem fejthető vissza. Privát forrásadat
nincs a repóban.

## Eszköz

- `scripts/vk-test-env/reference-quality-report.mjs` (verzió: `vk-reference-quality/1`). A bemenet egy v0.6-csomag
  (`reference-pipeline-v06.mjs` kimenete), opcionálisan a pipeline riportja, vagy `--db` kapcsolóval a helyi teszt-DB
  (csak localhost).
  - Bemenet nélkül BLOCKED, kilépési kód 3.
  - Kimenet: `minoseg-riport.json`, `minoseg-riport.md`, `SHA256SUMS`. Alapértelmezett helye a gitignore-olt
    `.vk-test-env/reference/quality`.
- Családonként ezt számolja (aktív aldimenziók × családok):
  - érvényes érték: validált / előzetes;
  - kifejezetten ismeretlen;
  - hiányzó bejegyzés;
  - érvénytelen érték: tartományon vagy opciókon kívüli, például 0-ra nullázott ordinális érték;
  - szakértő által elutasított érték;
  - ütköző érték (a pipeline v0.5↔v0.6 konfliktusai);
  - magas bizonytalanságú érték.
- A szakértői validációt igénylő családok listája okokkal:
  - előzetes értékek;
  - ütközés;
  - érvénytelen érték;
  - nincs érvényes referenciaérték;
  - a pipeline-ból: nincs crosswalk vagy elsődleges O*NET-kód.
- Az alacsony lefedettségű (< 25%) családok listája.
- Regressziós teszt: `__tests__/vedett-karrier/vk-w3-browse-share-reference.test.ts` (F31 blokk), szintetikus fixture-rel.

## Szabályok (kódban kikényszerítve, tesztelve)

- Ismeretlen vagy hiányzó érték **soha nem 0** és nem „nincs igénybevétel”. Hiányzó bejegyzés = ismeretlen.
- Érvénytelen és elutasított érték ismeretlenként számít. Ugyanez a szabály érvényes a kompatibilitási motorban
  (`toEmployerValue`), a családszintű összevetésben (`family-env.ts`) és a megjelenítésben (`family-env-summary.ts`) is.
- „Validált” csak kifejezett `expert_validated` vagy `internally_reviewed` státusszal lehet. Az eszköz semmit nem jelöl
  validáltnak, értéket nem talál ki, és nem ír vissza adatot.
- A riport nem tartalmaz `typical_*` értéket, `source_value` mezőt, megjegyzést vagy foglalkozáskódot. A teszt ezt
  ellenőrzi.

## Mért számok

### 1. Szintetikus fixture

Forrás: `supabase/tests/fixtures/vk-reference-synthetic.json`. Jelölése SZINTETIKUS, nem valódi adat.

- 1 család, 51 cella.
- Érvényes érték: 2, ebből validált 0, előzetes 2.
- Ismeretlen: 49.
- Ütköző érték: 0.
- Szakértői validáció kell: 1 család.

### 2. Helyi teszt-adatbázis

Forrás: `job_family_env_profile`, helyi Docker-Supabase, 2026-12-30. SZINTETIKUS seed, nem valódi referenciaadat.

| Mutató | Érték |
|---|---|
| családok / cellák | 25 / 1275 |
| érvényes értékkel | 9 (0,7%) |
| ebből validált státuszú | 6 (0,5%) |
| ebből előzetes | 3 |
| ismeretlen összesen | 1266 |
| ebből kifejezetten ismeretlen | 2 |
| ebből hiányzó bejegyzés | 1264 |
| ebből érvénytelen / elutasított | 0 / 0 |
| ütköző | 0 |
| szakértői validációt igénylő család | 23 |
| – oka: nincs érvényes referenciaérték | 21 |
| – oka: előzetes értékek | 2 |
| alacsony lefedettségű család (< 25%) | 25 |

A 6 „validált” érték a helyi tesztseed státusza, **nem valódi szakértői validáció**.

### 3. Valódi v0.6

**BLOCKED (B-02).** Futtatás a tulajdonos gépén, a privát v0.5 csomaggal:

```
node scripts/vk-test-env/reference-pipeline-v06.mjs …
node scripts/vk-test-env/reference-quality-report.mjs --package=<v06-csomag> --pipeline-report=<pipeline-riport>
```

Csak az aggregált `minoseg-riport.md` kerülhet a repóba, és csak a tulajdonos döntése után.

## Felület: őszinte jelölés

Munkakörcsalád-adatlap, `FamilyEnvProfileSection`:

- Új jelmagyarázat (`data-testid="family-env-legend"`). Megmondja, hány szempontról van általános adat, ebből hány
  előzetes, és hány szempontról nincs adat. Kimondja, hogy az „Előzetes” értéket szakértő még nem ellenőrizte, és hogy a
  „nincs adat” nem jelent nehézséget vagy alkalmatlanságot.
- Minden aktív aldimenzió megjelenik. A hiányzó bejegyzés „még nincs adat” jelölést kap.
- A tartományon kívüli és az elutasított érték nem jelenik meg értékként.

## Nyitott kérdések

- Kik a v0.6 szakértői validátorai, és milyen a megőrzési rend? Lásd: `docs/vedett-karrier/reference/SZAKERTOI_VALIDACIO_TERV.md`.
- Közzétehető-e az aggregált valódi riport a repóban?
