# E munkafolyamat – F21 negatív biztonsági csomag és memóriavizsgálat, F22 üzemeltetési automatizáció

Állapot: implementálva és helyben (közös Docker-Supabase + saját `next start`, port 3206) tesztelve, 2026-12-28/29.
Production (main, DB, Auth, HMAC, Vercel, funkciókapuk) érintetlen. Minden mérés HELYI, nem production-garancia.

## 1. F21 – negatív biztonsági csomag

`scripts/vk-test-env/security-negative-f21.mjs` (csak `VK_TEST_TARGET=local`). Saját, futásazonosítós fiókok
(`f21neg-<run>-*@e2e.invalid`, 14–18 db), a végén csak a saját adatait törli; a közös funkciókapukat csak visszagörgetett
tranzakcióban zárja.

| Csoport | Tartalom |
|---|---|
| A séma | Karrier-táblák automatikus felderítése (`vk_*`, `vkmm_*` + ismert Karrier-táblák) → RLS kötelező (FAIL); **lefedetlen új tábla → WARN** és a generikus B-próbák rá is futnak; definer-nézetek; anon által futtatható SECURITY DEFINER függvények (élő DB, a PUBLIC-alapjogot is látja); `set_config` RPC-ként nem hívható |
| B generikus | MINDEN felderített táblán, visszagörgetve: anon és adat nélküli bejelentkezett fiók `UPDATE`/`DELETE` 0 sort érint; személyes/munkáltatói/szakértői/admin/pilot táblán 0 sort lát; nyilvános munkakör/lehetőség csak a nyilvános predikátum szerint |
| C más felhasználó | PostgREST ID-manipuláció olvasás/módosítás/törlés, `user_id`-hamisítás, idegen karrierprofilra hivatkozás, hozzájárulási állapot/napló, kapu-RPC-k, megosztás-RPC idegen dokumentumra |
| D más munkáltató | fiók, telephely, piszkozat, munkakör-eltérítés (`vk_employer_id` UPDATE), idegen telephely, lehetőség, belső megjegyzés, ismeretlen-jelölések, státusznapló, kompatibilitási eredmények, tulajdonoscsere |
| E függő / felfüggesztett | írási tilalom, önjóváhagyás, nyilvános rejtés (tábla, nézet), ismeretlen-jelölések rejtése |
| F nem szakértő / nem admin | validációs táblák, döntés más nevében, tömeges döntés, kinevezés, append-only, admin-RPC-k, `vk_settings`, szerepkör-emelés, self-review |
| G megosztás | érvényes (pozitív kontroll), lejárt, véletlen, visszavont token; tábla-szintű elérés; anon RPC |
| H visszavont hozzájárulás | sorok törlése, megosztás azonnali megszűnése, új írás tilalma, napló megőrzése |
| I funkciókapuk | `personal_features` / `employer_registration` zárva (visszagörgetve) közvetlen DB-hívással; zárt `pilot_enabled` mellett aktív pilot sem váltható be |
| J párhuzamosság | két admin egyszerre (pontosan egy sikerül, napló konzisztens); szakértői döntés két kapcsolaton (nincs duplikált verzió); visszavonás párhuzamos írással (sorzár, nem marad sor); munkakör sorzár |
| K megszakított tx | regisztráció ROLLBACK, hibás admin-RPC, visszavonás ROLLBACK (atomi), tömeges döntés részleges hibával |
| L fióktörlés | munkakereső, munkáltató, szakértő (döntés után), admin: az összes Karrier-tábla minden uuid/text/jsonb oszlopának átvizsgálása a törölt azonosítóra |
| M HTTP | IDOR/BOLA URL-ekkel (munkakör, szerkesztés, lehetőség, kompatibilitás, megosztás, szakértői export `batch=` manipulációval, admin), CSRF, hibás formátumú azonosítók (nincs 5xx), employer_note sehol, zárt/nyitott alkalmazás-kapu |

### Tényleges eredmények (helyi)

| Futás | Eredmény |
|---|---|
| DB + PostgREST (HTTP nélkül), javítások előtt | 317 PASS, **4 FAIL** (lásd hibák) |
| HTTP nyitott kapu, javítások után (`f21neg-my7s2h6o156c`) | **338 PASS, 0 FAIL**, 7 WARN |
| HTTP zárt alkalmazás-kapu, javítások után (`f21neg-my7s23hm6c95`) | **338 PASS, 0 FAIL**, 7 WARN |

WARN-ok: 4 lefedetlen új tábla, amelyet más párhuzamos munkafolyamat hozott létre a közös stacken
(`vk_admin_audit_events`, `vk_admin_moderation_holds`, `vk_development_steps`, `vk_saved_opportunities`; RLS mindegyiken van,
a generikus próbák PASS) – a tulajdonos munkafolyamatnak fel kell vennie őket a `REGISTRY`-be célzott esettel; valamint 3
dokumentált adminisztratív audit-álnév (lásd lent).

### Talált és javított hibák (gyökérok-alapon)

1. **Fióktörlés elakadt szakértőnél** (magas): `vk_validation_decisions.expert_user_id … ON DELETE RESTRICT` → a döntést hozott
   szakértő fiókja nem volt törölhető („Database error deleting user”). Javítás: `20261229000500` – a döntés megmarad, a
   személyazonosító `ON DELETE SET NULL`; `vk_validation_events.actor` FK `ON DELETE SET NULL NOT VALID`; új
   `vk_validation_history_append_only()` trigger, amely kizárólag az FK-kaszkád NULL-ra állítását engedi (törölt felhasználó,
   minden más oszlop változatlan) – kézi `UPDATE … SET expert_user_id = NULL` továbbra is tilos (teszt igazolja).
   Következmény: a `vk_validation_current_decisions` nézet a törölt szakértők döntéseit egy NULL-csoportba vonja.
2. **Idegen karrierprofilra hivatkozó kompatibilitási eredmény** (közepes, integritási BOLA): az RLS csak a `user_id`-t
   nézte. Javítás: `trg_vk_compat_result_owner_guard` (`career_profile_owner_mismatch`, 42501). (A `work_preference_documents`
   esetén ugyanezt egy párhuzamos munkafolyamat már bevezette a közös stacken.)
3. **Nem UUID azonosító → HTTP 500** a `/vedett-karrier/kompatibilitas/:id` és `/munkaltato/munkakorok/:id` útvonalon
   (alacsony, robusztusság). Javítás: `lib/vedett-karrier/employer/data.ts` `getJobRoleById*` – nem UUID → `null` → 404.
4. **Megosztott preferencialap zárt alkalmazás-kapunál is megjelent**, ha a DB-kapu nyitott (alacsony, defense-in-depth;
   productionben a DB-kapu zárt, így ott nem jelentkezett). Javítás: `app/vedett-karrier/preferencialap/megosztas/[token]/page.tsx`
   `isKarrierPersonalOpen()` → 404.

Alkalmazáskód-módosítás (más agentek figyelmébe): `lib/vedett-karrier/employer/data.ts` (+5 sor), a megosztási oldal (+4 sor).

### Dokumentált, nem javított megállapítások

- Adminisztratív audit-oszlopokban (FK nélkül) a törölt fiók uuid-ja megmarad: `vk_employer_status_events.actor_user_id`
  (NOT NULL), `vk_employers.status_changed_by`, és a párhuzamosan készülő `vk_admin_audit_events.target_id` (a szakértő
  kinevezésének naplója). Álnevesített, a törlés után semmihez nem köthető azonosító; jogi/DPIA-döntés tárgya.
- `vk_legal_events`: törléskor `user_id` → NULL, a HMAC-alapú `subject_ref` szándékosan megmarad (bizonyíték).
- Supabase-alapértelmezés: `anon`/`authenticated` TRUNCATE-joga számos táblán – PostgREST-en nem elérhető, közvetlen
  bejelentkezés anon szerepkörrel nincs; keményítési javaslat, nem javítva (közös platform-alapjog, más modulokat is érint).
- `vk_job_role_env_unknowns` nyilvános policyja csak `status='active'`-t néz; a felfüggesztett munkáltató sorai mégsem
  szivárognak (a `vk_job_roles` RLS az EXISTS-ben szűr) – teszt igazolja.

### `vk-sql-security-audit-f21` anon-kivétellista felülvizsgálata

A 8 tétel indokolt, változatlan. A statikus teszt csak explicit GRANT-okat lát; a REVOKE nélküli függvények PUBLIC-jogát az élő
A5-ellenőrzés fedi (ott átnézett: `vk_share_preference_document`, `vk_revoke_preference_share` – anon hívónál 42501).

## 2. F21 – memóriavizsgálat

`scripts/vk-test-env/memory-profile-f21.mjs`: a szkript maga indítja a production buildet
`node --trace-gc --heapsnapshot-signal=SIGUSR2 --diagnostic-dir=… next start -p 3206` alakban (mérőpont az alkalmazásban nincs);
saját szintetikus munkakereső + munkáltató; bemelegítés (300 kérés), 5 × 1000 kérés (9 oldal, párhuzamosság 10), 20 s nyugalom
ciklusonként, 60 s végső nyugalom; két heap-pillanatkép (teljes GC után). Node v22.23.5, azonos adatok, két független futás.

| | 1. futás | 2. futás |
|---|---|---|
| Élő heap (pillanatkép, teljes GC után) | 121.99 → 121.79 MB (−42 B/kérés) | 122.09 → 121.84 MB (−52 B/kérés) |
| arrayBuffers / külső sztringek / natív | 0.5 / 8.47 / 0.59 MB, változatlan | ugyanaz |
| RSS: indulás → bemelegítés → terhelés alatt → végső nyugalom | 232 → 498 → 877–992 → 672 MB | 231 → 490 → 1084–1167 → 666 MB |
| V8 heap committed a végén | 129.7 MB | 130 MB |
| GC | 3219 scavenge, 42 teljes | 3343 scavenge, 18 teljes |
| Státuszkódok ciklusonként | 909×200, 91×429 (helyi in-memory rate limit) | ugyanaz |

Besorolás:
- **Normál cache-felépülés**: ~260 MB RSS-növekedés a bemelegítésig (kódgenerálás, modul- és RSC-cache); utána plató.
- **V8-heap**: terhelés alatt a teljes GC utáni heap ~3 MB/ciklus meredekséggel ingadozik, de a nyugalmi teljes GC után
  visszaesik (121 MB) – átmeneti, előléptetett szemét, nem visszatartott foglalás.
- **Külső memória**: ArrayBuffer/külső sztring/natív változatlan; nem nő.
- **RSS ~500 MB nem-heap anonim rész** a végső nyugalom után: allokátor/committed lapok visszatartása (glibc malloc arénák,
  V8 kódtér); terhelés alatt platózik (2. futás: 1164.6 → 1167.3 MB a 2–5. ciklusban), nyugalomban visszaadódik.
- **Valódi, folyamatosan növekvő foglalás: NINCS** a mért tartományban (5000 kérés, két futás). Javítás nem volt szükséges.

A heap-pillanatképek (~130 MB/db) és a `memory-report.json` csak a scratch könyvtárba kerültek, a repóba nem.

## 3. F22 – üzemeltetési automatizáció (csak dry-run)

`scripts/vk-ops/vk-ops.mjs` + `scripts/vk-ops/lib.mjs` (tiszta logika) + `__tests__/vedett-karrier/vk-ops-f22.test.ts` (10/10 PASS).
Parancsok: `health`, `db`, `gates`, `reference`, `expired`, `retention`, `errors`, `backup`, `migrations`, `drift`, `readiness`.
Biztonság: production / tiltólistás cél és `VERCEL_ENV=production` → kilépés 2; minden DB-munkamenet `default_transaction_read_only`;
`--apply/--force/--delete` → kilépés 2; ütemezés nincs (a `drift` ellenőrzi, hogy a `vercel.json`-ban nincs Karrier-cron, és a
Védett Útvonal / Akadémia cronjai változatlanok). Fizetős monitoring nincs.

Helyi futás (közös stack): `health` 0, `db` 0 (37+ Karrier-tábla, mind RLS), `gates` 0 (local profil; `--profile=production` a
nyitott helyi kapuk miatt helyesen 1), `reference` 0 (VKMM 10/51; importnapló üres a közös stacken), `expired` 0, `retention` 0
(`vk_retention_cleanup(true)` csak olvasó tranzakcióban), `migrations` 0 (kulcsobjektumok megvannak; a helyi napló hiányos →
tájékoztató lista), `drift` 0, `backup` szintetikus manifesttel 0, manipulált fájllal „ellenőrzőösszeg-eltérés”, `errors` a
szervernaplón 0 hiba, `readiness` mentési manifest és napló nélkül „RÉSZLEGES” (kilépés 1 – szándékosan nem ad hamis „kész”-t).
Production elutasítás és `--apply` elutasítás kipróbálva (kilépés 2).

## 4. Migráció

`supabase/migrations/20261229000500_vedett_karrier_f21_security_hardening.sql` – additív, idempotens, SECURITY DEFINER
`search_path`-szal, a trigger-függvényekről PUBLIC/anon/authenticated jog visszavonva. A közös helyi DB-re alkalmazva.
A `vk-cutover-f1-2` migrációsorrend-teszt pontosítva: a későbbi (F16–F24) migrációkat nem „régebbinek”, hanem az F9 utáni,
14 jegyű, egyedi verziónak ellenőrzi (enélkül minden új migráció elbuktatta volna).

## 5. Ellenőrzések

tsc 0 hiba · `next lint` 0 hiba (csak meglévő `<img>` figyelmeztetések) · Karrier unit-csomag 656/656 PASS ·
`vk-sql-security-audit-f21` 6/6 PASS · negatív csomag 338/338 (nyitott és zárt kapu) · memóriavizsgálat 2 futás.

## 6. Nyitott

- A 4 új, más munkafolyamatból származó tábla célzott negatív esete (a tulajdonos munkafolyamat feladata; a csomag WARN-nal jelzi).
- Adminisztratív audit-álnevek jogi döntése (DPIA). Windows-on a szkriptek nem futottak (a negatív csomag és a memóriamérés Linux-only: `/proc`).
