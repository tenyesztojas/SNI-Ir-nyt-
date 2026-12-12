# F3 – Referenciaadat-import technikai szerződése (v1)

**Cél:** a `job_family_skills` és a `job_family_env_profile` tábla (mindkettő üres) reprodukálható, verziózott,
forráskövetett feltöltése. Séma: `reference-import.schema.json`. A szakmai tartalmat (O*NET, ESCO, FEOR
megfeleltetés, licencek) külön munkafolyamat állítja elő; itt csak a formátum és a célstruktúra szerepel.

## Célstruktúra (meglévő adatmodell, módosítás nélkül)

| Tábla | Mezők | Korlátok |
|---|---|---|
| `job_family_skills` | `job_family_id` → `job_families`, `skill_id` → `skills`, `relevance` | `relevance ∈ {core, preferred, trainable}`; egyedi `(job_family_id, skill_id)` |
| `job_family_env_profile` | `job_family_id` (egyedi), `profile_entries jsonb` (tömb), `notes_hu` | soronként egy munkakörcsalád |

Az import a `slug`/`code` természetes kulcsokra hivatkozik, az UUID-ket az importáló oldja fel.

## Kódbeli használat – amit az adat-előállításnak tudnia kell

- `profile_entries` elemeit a kód `{ sub_dimension_code, typical_ordinal?, typical_category? }` alakban olvassa
  (`lib/vedett-karrier/types/discovery.ts`). A többi kulcs (pl. `provenance`, `status`) tárolható, a kód figyelmen kívül hagyja.
  Boolean és frequency aldimenzióra (6 + 4 db) jelenleg nincs olvasott mező: ezek csak `status: "unknown"` vagy
  a sémában opcionális mezővel tárolhatók, megjelenítésük későbbi kódmódosítást igényel.
- **Figyelem (nem blokkoló, de félrevezető lehet):** a Karrieriránytű (`discovery/data.ts`, `engine.ts`)
  a munkakörcsalád környezeti profiljából csak az **elemek számát** használja („envOverlapCount”), nem a
  felhasználó preferenciáival való tényleges egyezést. Az import után minden kitöltött családnál nő ez a szám.
  Ezt a feltöltés előtt érdemes célzottan felülvizsgálni; az algoritmust ebben a fázisban nem módosítottam.
- A Karrieriránytű a képességkapcsolatot ma a `job_families.core_skills_json` / `trainable_skills_json`
  mezőkből számolja (mind a 25 családnál ki van töltve); a `job_family_skills` táblát csak a családadatlap
  (`families/data.ts`) olvassa. Az import után a két forrás összhangjáról dönteni kell (javaslat: a
  `job_family_skills` legyen az egyetlen forrás, a JSON-mezők abból generálva).
- A `skills` táblának nincs leírás mezője (csak `code`, `name_hu`, `category`, `is_trainable`).

## Forráskövetés

- `job_family_env_profile`: a forrásadatok entry-szinten, a `provenance` kulcsban tárolhatók (jsonb) – sémamódosítás nem kell.
- `job_family_skills`: nincs helye a forrásadatnak. **Minimális javaslat (nem implementált):** egy additív
  `provenance jsonb` és `dataset_version text` oszlop, vagy egy `vk_reference_import_log(dataset_id, version,
  sha256, imported_at, imported_by)` napló + a teljes import-JSON megőrzése a repón kívül.
- Hiányzó adat: `status: "unknown"`, érték nélkül – **soha nem 0**. A kategóriák: forrásból közvetlen,
  transzformált, szakmai következtetés, szakértői validációt igényel, ismeretlen (`provenance.kind`).
- Foglalkozási átlag nem munkáltatói tény: a konkrét munkahely `job_role_env_values` adatai mindig elsőbbséget élveznek.

## Importálási szabályok (a következő fázis importálójához)

1. Séma-validáció; minden `slug`/`code` létező; az érték típusa megfelel az aldimenzió `value_type`-jának és tartományának.
2. Egy tranzakció, `ON CONFLICT … DO UPDATE` (újrafuttatható); a `dataset.version` és a fájl sha256-ja naplózva.
3. Először a helyi Docker-Supabase-en (`run-local-docker.sh`), production csak külön jóváhagyással.
4. Tiltott: forrás nélküli súly, autizmus/ADHD-alapú alkalmassági rangsor, összesített pontszám, munkavállaló minősítése.

## Minta

```json
{
  "dataset": { "id": "vk-jobfamily-ref", "version": "0.1.0", "created_at": "2026-12-20",
    "methodology_ref": "VK-REF-METHOD v0.1",
    "sources": [{ "source_id": "onet", "name": "O*NET Database", "version": "30.0", "license": "CC BY 4.0",
                  "url": "https://www.onetcenter.org/database.html", "attribution": "O*NET 30.0 Database, USDOL/ETA" }] },
  "job_family_skills": [
    { "job_family_slug": "admin-strukturalt", "skill_code": "<skills.code>", "relevance": "core",
      "provenance": { "kind": "professional_inference", "source_id": "onet", "source_occupation_codes": ["43-9061.00"],
                      "uncertainty": "medium", "validation_status": "unvalidated" } }
  ],
  "job_family_env_profile": [
    { "job_family_slug": "admin-strukturalt", "notes_hu": null, "entries": [
      { "sub_dimension_code": "env_noise", "status": "value", "typical_ordinal": 2,
        "provenance": { "kind": "source_transformed", "source_id": "onet", "source_occupation_codes": ["43-9061.00"],
                        "source_element": "4.C.2.b.1.c", "source_value": 2.1, "transformation": "onet_cx_1to5_linear_v1",
                        "uncertainty": "medium", "validation_status": "unvalidated" } },
      { "sub_dimension_code": "env_light", "status": "unknown",
        "provenance": { "kind": "unknown", "validation_status": "unvalidated" } }
    ] }
  ]
}
```

A pontos kódlisták (25 család, 60 képesség, 10 dimenzió, 51 aldimenzió skálákkal, 15 iparág) a különálló
`vedett-karrier-f3-datamodel-export.json` fájlban vannak.
