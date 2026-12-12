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
- **F4 (javítva):** a Karrieriránytű aldimenziónként a meglévő VKMM-kompatibilitási motorral veti össze a
  családprofilt a felhasználó preferenciáival (`discovery/family-env.ts`); a bejegyzések száma már nem számít.
  Eredmény: illeszkedik / nehézséget jelenthet / nincs elég információ, plusz külön lefedettség és „előzetes”
  jelölés a nem validált referenciákra. A környezeti összevetés tájékoztató: a munkakörcsalád-ajánlást nem befolyásolja
  (a korábbi fix 3-as küszöb megszűnt; besorolás csak képesség és érdeklődés alapján).
- **F4 (javítva):** képességforrás családonként egy: jóváhagyott (`internally_reviewed`, `expert_validated`)
  `job_family_skills` sorok, ennek hiányában átmenetileg a `core_skills_json` / `trainable_skills_json`.
- `skills.description_hu`: opcionális közérthető leírás (F4 migráció).

## Forráskövetés

- `job_family_env_profile`: a forrásadatok entry-szinten, a `provenance` kulcsban tárolhatók (jsonb) – sémamódosítás nem kell.
- `job_family_skills`: `provenance jsonb`, `validation_status`, `dataset_id`, `dataset_version` (F4 migráció `20261214000000`);
  a futásokat a `vk_reference_import_log` naplózza (fájl-sha256-tal; csak service_role).
- Hiányzó adat: `status: "unknown"`, érték nélkül – **soha nem 0**. A kategóriák: forrásból közvetlen,
  transzformált, szakmai következtetés, szakértői validációt igényel, ismeretlen (`provenance.kind`).
- Foglalkozási átlag nem munkáltatói tény: a konkrét munkahely `job_role_env_values` adatai mindig elsőbbséget élveznek.

## Importálás

`node scripts/vk-test-env/import-reference-data.mjs <adat.json>` (dry-run), majd `--apply`. Szabályok:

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
