# Védett Karrier – eredetdokumentáció (PROVENANCE)

**Állapot:** élő dokumentum · **Létrehozva:** 2026-12-10 · **Fázis:** F0
**Hatály:** kizárólag az új, VKMM-alapú Védett Karrier (`/vedett-karrier`, `lib/vedett-karrier`, a `20260903_vedett_karrier_*` és későbbi VK-migrációk).

> Ez a dokumentum technikai és dokumentációs eredetet rögzít. **Nem jogi állásfoglalás**, és nem állít jogi
> megfelelőséget. A technikai elkülönítés (külön kód, külön adatmodell) önmagában nem bizonyítja, hogy egy
> szakmai tartalom független eredetű.

---

## 1. Kötelező érvényű clean-room döntések

| Dokumentum | Dátum | Commit | Lényeg |
|---|---|---|---|
| `adr/ADR-006.md` (Legacy business logic non-reuse) | 2026-09-03 | `6a469bd` | A régi VédettMunka üzleti logikája, taxonómiája, kérdésszerkezete, folyamatai nem vehetők át. |
| `CLEAN_ROOM_BOUNDARY.md` | 2026-09-03 | `6a469bd` | Tételes „átvehető” (általános infrastruktúra) és „tiltott” (VédettMunka-specifikus) lista; az `employers` tábla szürke zóna. |
| `DESIGN_ORIGIN.md` | 2026-09-03 | `6a469bd` | A Védett Karrier önálló termék (career discovery, nem állásportál, nem ATS, nincs rangsor). |
| `NON_REUSE_AUDIT.md` | 2026-09-04 | `6a469bd` | Akkori ellenőrzés: nincs VédettMunka-import. |

A 2026-12-10-i tulajdonosi döntés megerősítette: a régi rendszer szakmai tartalma, módszertana, taxonómiája,
üzleti logikája, kérdőívei és adatai nem használhatók fel. Az általános Védett Sarok-infrastruktúra a
`CLEAN_ROOM_BOUNDARY.md` szerint használható.

## 2. Időrend

| Dátum | Esemény | Bizonyíték |
|---|---|---|
| 2026-08-29 – 09-02 | A régi VédettMunka (állásbörze) fejlesztése | `8a6cbbc` … `20260902_vm_pictogram_system.sql` |
| 2026-09-03 11:43 | Architektúra-felmérés a régi rendszerről (`VEDETT_KARRIER_V2_AUDIT.md`) – **meghaladott tervezési állapot**, lásd 3. pont | csak a fejlesztő gépén, nincs a repóban |
| 2026-09-03 12:38 | V2.1 specifikáció: új termékdefiníció | `VEDETT_KARRIER_V2_1_SPEC.md` (privát archívum) |
| 2026-09-03 13:00 | V2.2 FINAL: 25 feladatminta-alapú munkakörcsalád, „AN. Independent Product Design Decisions” | `VEDETT_KARRIER_V2_2_FINAL.md` (privát archívum) |
| 2026-09-03 13:27 | V2.2.1 FINAL: belső javítások, taxonómia változatlan | `VEDETT_KARRIER_V2_2_1_FINAL.md` (privát archívum) |
| 2026-09-03 14:15 | Technical Implementation Plan V1.1 (K. fejezet: Legacy Isolation / Clean-Room Rules) | `VEDETT_KARRIER_TECHNICAL_IMPL_PLAN_V1_1.md` (privát archívum) |
| 2026-09-03 | ADR-001 … ADR-010, CLEAN_ROOM_BOUNDARY, DESIGN_ORIGIN | `docs/vedett-karrier/` |
| 2026-09-04 | Első VK-kódcommit (MVP, Sprint 1–6) | `6a469bd` |
| 2026-09-22 | Könnyű nyelvű UX és munkakörcsalád-szövegek (`20260922_…` migráció) | `1b5f2a2` |
| 2026-11-01 | A 20260922 migráció halasztása a családi branchen | `c936349` |
| 2026-12-10 | Clean-room audit; F0: eredetdokumentáció, 20260922 halasztása a VK-branchen | F0 commit |
| 2026-12-11 | Tulajdonosi döntés: a teljes specifikációk privát archívumban maradnak, a repóban csak hash és eredetlánc | F0 commit |

## 3. A `VEDETT_KARRIER_V2_AUDIT.md` státusza

A 2026-09-03-i felmérés a régi VédettMunka szerkezetét elemezte, és több elem **átvételét javasolta**
(pl. `categories.ts` → munkakörcsalád-seed, `vm_job_attributes` → környezeti dimenziók, `VmIcon` megtartása).
Ezt a javaslatot ugyanazon a napon a V2.2 FINAL, az ADR-006 és a `CLEAN_ROOM_BOUNDARY.md` **elvetette**.

- A dokumentum **szándékosan nincs a repóban**; az eredeti fájl a fejlesztő gépén változatlanul megmarad.
- A mai kódban az átvétel nem valósult meg (0 import a régi kódból; a taxonómiai azonosítókban csak
  `full_time`/`part_time` közös; 0 közös, legalább 5 szavas szakmai szövegrészlet – clean-room audit, 2026-12-10).
- Nem zárható ki, hogy a régi rendszer elemzése közvetve hatott a koncepcióra (lásd 6. pont).

## 4. Specifikációk – privát archívum, hash-ellenőrzéssel

A teljes termék- és üzleti specifikációk **nem kerülnek a publikus repóba** (tulajdonosi döntés,
2026-12-11). Privát archívumban maradnak, változatlan tartalommal; az eredet a lenti SHA-256
értékekkel bármikor ellenőrizhető. A repóban csak az eredetdokumentáció és a nem érzékeny technikai
döntések (ADR-ek, `CLEAN_ROOM_BOUNDARY.md`, `DESIGN_ORIGIN.md`) szerepelnek.

| Fájl (privát archívum) | SHA-256 |
|---|---|
| `VEDETT_KARRIER_V2_1_SPEC.md` | `380011f30a1be6b268514ca83ecd519149d5ff1df95151083af5b6700689caeb` |
| `VEDETT_KARRIER_V2_2_FINAL.md` | `5f15ecfd5b9513ed9b55a6bb3063766745359469463ddc5b65cbef08c8aa2955` |
| `VEDETT_KARRIER_V2_2_1_FINAL.md` | `4666c4d8dca13958e0be27778c784fb30fd01e7e3f90b05fcc67fe5ec30ccbc7` |
| `VEDETT_KARRIER_TECHNICAL_IMPL_PLAN_V1_1.md` | `57ed579ea534d264ce2bace373822292102f4ff971bbf820363e125a385ea532` |

Ellenőrzés a privát archívumban: `sha256sum VEDETT_KARRIER_*.md`

Bemásolás előtti ellenőrzés (2026-12-10): a fájlok nem tartalmaznak e-mail-címet, kulcsot, tokent vagy
projektazonosítót; a régi rendszerre csak szerkezeti (útvonal, elkülönítési) hivatkozás van.

## 5. A VKMM-adatmodell és a seed-adatok dokumentált forrásai

| Elem | Repóbeli hely | Dokumentált forrás | Külső forrás |
|---|---|---|---|
| 10 dimenzió, 51 aldimenzió, összevetési típusok | `lib/vedett-karrier/seed/vkmm-seed.ts`, `20260903_vedett_karrier_foundation.sql` | V2.2.1 FINAL, F–G és J fejezet; AP fejezet (Dimension Review Table) | nincs megnevezve |
| Kompatibilitási motor (nincs összpontszám) | `lib/vedett-karrier/compatibility/` | V2.2.1 K–N fejezet; ADR-003, ADR-009 | – |
| Career Discovery (nem rangsor) | `lib/vedett-karrier/discovery/` | Tech Plan V1.1 F fejezet; ADR-005 | – |
| 25 munkakörcsalád, 60 képesség, 15 iparág | `20260903_vedett_karrier_sprint3.sql` | V2.2 O–S fejezet (task-pattern taxonómia) | nincs megnevezve; a V2.1 szerint „az implementáció előtt manuálisan validálandó” – a validálás nyoma nem található |
| Könnyű nyelvű családszövegek | `supabase/deferred_migrations/20260922_…` | `1b5f2a2` | – |
| `job_family_skills`, `job_family_env_profile` | csak séma | V2.2 Q–R fejezet (egyetlen példa) | **nincs adat** |

## 6. Nem igazolt eredetű elemek

1. A VKMM 51 aldimenziójának és a 25 munkakörcsaládnak a szakmai eredete a specifikációkon túl nem dokumentált.
2. A régi rendszerhez érkezett vitatott szakmai inputok tartalma nem ismert, ezért velük összevetés nem történt.
3. A deferred 20260922 migráció négy neve géppel mérve hasonlít régi kategóriacímkékre
   („Segítségnyújtás embereknek” ~ „Segítség más embereknek”, 0,86; „Kreatív digitális munka” ~ „Kreatív munka”;
   „Irodai adminisztratív munka” ~ „Irodai munka”; „Vizuális tartalmak készítése” leírása). Alkalmazás előtt
   tulajdonosi átnézés szükséges.
4. Az ÁSZF és az adatkezelési tájékoztató „Védett Karrier” fejezete a régi VédettMunka szövegéből származik
   (`15e3d1c`, átnevezve `1550d92`), és nem az új rendszert írja le.

## 7. Követelmények a jövőbeli referenciaadatokra

Minden új referenciaadat (különösen `job_family_skills`, `job_family_env_profile`) csak akkor kerülhet be, ha:

- forrása nyilvános, licence dokumentált (név, verzió, URL, a licenc szövegének hivatkozása, letöltés dátuma);
- a licenc a felhasználást és a módosítást megengedi; a kötelező forrásmegjelölés a felületen megjelenik;
- az átalakítás reprodukálható: leírt leképezési szabály, script vagy táblázat a repóban;
- soronként visszakövethető: forrás, forrásverzió, forráskód (pl. foglalkozási kód) és alkalmazott szabály;
- hiányzó adat `NULL`/ismeretlen marad, nem becsült érték;
- nem származik a régi VédettMunka anyagaiból vagy a vitatott inputokból;
- független szakértő átnézte, és a közreműködés felhasználási jogai írásban rendezettek;
- először a tesztkörnyezetben kerül alkalmazásra.

Véletlenszerű vagy indoklás nélküli súly, kompetenciakapcsolat és munkakörnyezeti érték tilos.
