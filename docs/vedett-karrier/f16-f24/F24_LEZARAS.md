# F24 – végleges technikai lezárás (2026-12-29)

Bizonyítékkategóriák: **LINUX-LOCAL** (ez a felhőkörnyezet, helyi Docker-Supabase), **CI-LINUX** / **CI-WINDOWS** (GitHub Actions a
fejlesztési ágon, D1). Natív helyi Windows-Docker bizonyíték NINCS (B-01) – a végső tulajdonosi futás adja.

## 1. CI-hibák

| Futás | Hibás lépés | Gyökérok | Javító commit | Utána |
|---|---|---|---|---|
| vk-linux-ci e858887 | Karrier böngészős E2E | 429 a kompatibilitási oldalon: önhivatkozó linkek prefetch-e + a teszt 8 oldalbetöltése/perc a 20/perc/IP korláthoz | 71ee85c (prefetch={false}), c984d5e (Retry-After szerinti egyszeri újrapróba) | c984d5e, 1d533e8, 94cb60e: zöld |
| vk-linux-ci 71ee85c | admin E2E „visszavonva” állapot | a `router.refresh()` áthelyezte a sort, a tranziens visszajelzés eltűnt | c984d5e (tartós `role="status"` visszajelzés) | ua. |
| vk-linux-ci 8f2b316 | c1 fejléc+preferencialap E2E: 1 db React #418 | **nem reprodukálható** helyben (6 futás, CPU- és hálózati lassítással is 167/167); W2 szerint időzítésfüggő RSC-újrajátszás | 194036b: pageerror URL-lel (melyik oldal), latens időzóna-hiba javítva | B-14 – nyitott, megfigyelés alatt |
| vk-linux-ci 74f6858 | CSP-smoke | 429 a /belepes oldalon (20/perc/IP) a sok bejelentkezést végző 12-forgatókönyves E2E után | 194036b (Retry-After, egyszeri újratöltés; valódi 429-cel igazolva) | lásd RC_FREEZE |

## 2. Mátrix – korábban nyitott tételek

| Tétel | Állapot | Bizonyíték |
|---|---|---|
| React #418 | F9 munkafelület: LEZÁRVA (W2, 12/12). c1: egyszeri CI-előfordulás, nyitott megfigyelés (B-14) | W2-F12-F9.md, 194036b |
| Migrációk sorrendje, függőségei | PASS | `manifest.mjs --check`: 27 lépés, 3 atomi részfájl; friss stacken teljes alkalmazás; 20261230000200 kétszer alkalmazva (idempotens) |
| Új táblák negatív jogosultsági tesztjei | PASS (LINUX-LOCAL) | security-negative-f21 389/0/3 WARN: O szakasz (vk_employer_profile_requests/events: idegen, munkakereső, szakértő, anon nem lát; közvetlen INSERT/UPDATE tiltva; admin RPC munkáltatónak tiltva; napló append-only) |
| Hozzájárulás visszavonása | PASS | a személyes adatok: F21 + preferencialap v2 DB-teszt; a W2 táblák szervezeti (munkáltatói) adatok, nem hozzájárulás-alapúak |
| Fióktörlés | PASS | F21 L: munkakereső, munkáltató (függő profilkérelemmel és naplóval – kaszkád), szakértő, admin; a teljes Karrier-séma átvizsgálva a törölt azonosítóra |
| Karrier TRUNCATE-jogok | PASS (B-13 Karrier-hatókörben lezárva) | 20261230000200; F21 A7: 42 tábla, anon/authenticated TRUNCATE nincs; `profiles` (közös) szándékosan kívül |
| Szakértői szűrés kapacitása | PASS (W2 mérés) | DB-oldali szűrés 5000 tételen medián 374→216 ms; `limit` 1–5000 közé szorítva, keresőkifejezés ≤80 karakter |
| Tömeges döntés korlátai | PASS | `vk_validation_bulk_decide`: 2–200 tétel, nincs duplikátum, indoklás ≥3 (TOVABBI_INFO ≥10, egy köteg), MODOSIT tömegesen tiltva; search_path most `public, pg_temp` |
| Integrált memória | PASS (LINUX-LOCAL) | 5×1000 kérés: teljes GC utáni heap 136–145 MB, nyugalomban RSS 727 MB, folyamatos növekedés nincs (`release/evidence/memory-profile-integrated.json`) |
| /belepes akadálymentesség | PASS (B-12) | axe 4.14: 24/24 oldal 0 serious/critical |
| Munkáltatói böngészős forgatókönyvek | PASS | asztali 17/17, mobil 17/17; 12 forgatókönyv 413 PASS / 0 FAIL / 50 N/A, axe 30 oldal |
| Production kód visszafelé-kompatibilitása | PASS (B-07) | 0a57e17 a teljes új sémán: RLS 30/30, munkáltatói E2E 17/17 + 17/17; a TRUNCATE-visszavonás nem érinti (a régi kód nem használ TRUNCATE-et) |

## 3. Windows-futtató paritás (4e3fb0d)

A natív Windows E2E-futtató eddig nem futtatta a Linux CI integrált blokkjának 15 csomagját (F21 negatív, W2, F16, F17/F18,
F13/F20, F19, 12 forgatókönyv, cleanup, automatikus UAT-füstpróba). Most mind fut; az Edge az executablePath-os csomagoknak is
beállítva; a c1 PDF-ellenőrzése pdftotext nélkül is működik (keresztellenőrzött saját kinyerő). Unit-teszt őrzi a paritást.

## 4. UAT-kapu (8f2b316)

A `reference_data_processed` nem a commitolt fájlból jön (azt a tulajdonosi futás előtt nem lehet tudni): az UAT csak akkor
indulhat, ha UGYANANNAK a futásnak a master-reportjában PASS az F8.4 (valódi v0.6), a v0.6 import dry-run, a v0.5 és a v0.6
tényleges referencia-E2E. FAIL, BLOCKED vagy SKIP esetén zárva. Önteszt: 8/8 kapu-eset (pwsh), Windows CI PS 5.1.
