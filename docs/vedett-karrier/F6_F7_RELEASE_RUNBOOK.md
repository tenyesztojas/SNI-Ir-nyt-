# F6/F7 – Élesítési és visszaállítási eljárás (Védett Karrier)

**Állapot:** előkészítve, NEM végrehajtva. Branch `feature/vedett-karrier-f1-on-hotfix`, hotfix `hotfix/vedettmunka-employer-security`.
**Orchestrátor:** `scripts/vk-release/release.sh --mode hotfix|karrier` – alapértelmezés DRY-RUN; `--execute` hajt végre; `--smoke <url>` a deploy után.
Ellenőrzés: `scripts/vk-release/release-check.mjs --mode=preflight|postflight|smoke --stage=hotfix|karrier` (READ ONLY tranzakció; kötelező
`VK_RELEASE_ENV`, `VK_RELEASE_PROJECT_REF`, `VK_RELEASE_DB_URL`; hibás paraméter → 2, nem teljesült feltétel → 1). Minden psql
`-v ON_ERROR_STOP=1`, egy tranzakció; a verziók ugyanabban a tranzakcióban kerülnek a migrációs naplóba. A DB URL csak maszkolva jelenik meg.

**Mentés (minden szakasz előtt, külön feltétel):** `VK_RELEASE_BACKUP_ID` (friss mentés/PITR-pont) és `VK_RELEASE_RESTORE_TESTED=yes`
(visszaállíthatóság igazolva, pl. mentés visszatöltése elkülönített projektbe). Ha nem igazolható: STOP.

## A) Önálló biztonsági hotfix (a Karrier-élesítéstől független, bármikor)
1. Mentés: Supabase-ban friss mentés/PITR-pont igazolása (Dashboard → Database → Backups). Ha nem igazolható: STOP.
2. `release-check.mjs --pre --stage=hotfix` (céladatbázis).
3. Kód: a hotfix branch deployja (régi admin actionök, jelentkezési végpont, employer_note olvasás).
4. Közvetlenül utána egy tranzakcióban: `psql -v ON_ERROR_STOP=1 --single-transaction -f 20261211000000_… -f 20261211000050_… -f 20261211000060_…`.
5. `release-check.mjs --smoke=<url> --stage=hotfix` + csak olvasó SQL a `docs/security/HOTFIX_20261212_EMPLOYER_SECURITY.md` szerint.
6. A 3–4. lépés közti rövid ablakban a munkáltatói környezeti-érték szerkesztő hibát ad (fail-closed, nincs szivárgás).

## B) Teljes Karrier-modul – előfeltételek (mind kötelező, a preflight ellenőrzi)
- a hotfix telepítve és a migrációs naplóban;
- `VK_RELEASE_HOSTED_TEST_REPORT`: hosztolt (nem helyi, nem production, nem tiltólistás) tesztprojekten lefutott `run-local-docker`-egyenértékű
  futás jelentése „Cél: hosztolt <ref>” sorral, FAIL nélkül. A helyi Docker-jelentés („Cél: helyi Docker”) NEM fogadható el;
- `VK_RELEASE_APPROVALS=legal,dpia,reference,placement` (jogi, DPIA, referenciaadat-validálás, munkaközvetítési minősítés);
- igazolt mentés és visszaállíthatóság.

## B) Teljes Karrier-modul (csak a jogi/DPIA/szakmai/munkaközvetítési jóváhagyás UTÁN; addig NEM futtatható)
Függőségek: hotfix → F1 (atomi: 20261212000000/000100/000200) → F2 20261213000000 → F4 20261214000000 → F5 20261215000000.
1. Mentés + `--pre --stage=karrier` (előfeltétel: hotfix telepítve).
2. F1: `psql -v ON_ERROR_STOP=1 -f supabase/deploy/vedett_karrier_f1_atomic.sql` (saját BEGIN/COMMIT, előfeltétel- és utóellenőrzéssel).
3. F2+F4+F5 egy tranzakcióban: `psql -v ON_ERROR_STOP=1 --single-transaction -f 20261213000000_… -f 20261214000000_… -f 20261215000000_… -f supabase/deploy/vk_record_versions_karrier.sql`.
4. HMAC-kulcs provisionálása (egyszer, a migráció után, a Supabase SQL Editorban; a kulcs az adatbázisban keletkezik,
   értéke nem jelenik meg, nem kerül repóba, naplóba vagy exportba):
   `supabase/deploy/vk_hmac_key_provision.sql` (idempotens; meglévő kulcsot nem ír felül; az orchestrátor futtatja)
   Kulcs nélkül minden jogi esemény rögzítése hibát ad (fail-closed). A `--pre` csak a kulcs NEVÉT ellenőrzi.
5. `--pre --stage=karrier`: a `vk_settings` kapcsolók ZÁRVA (sor nincs vagy `enabled=false`), a listázható megosztási policy nincs.
6. Alkalmazáskód deployja (az F1 kód a migrációk UTÁN). Környezeti változók: `VK_EMPLOYER_REGISTRATION_OPEN` és `VK_PERSONAL_FEATURES_OPEN` NINCS beállítva; productionben a kód ettől függetlenül zárt.
7. `--smoke=<url> --stage=karrier`: régi URL-ek átirányítanak, régi végpont 410, munkáltatói regisztráció zárt, megosztási oldal no-store/noindex/no-referrer, nyilvános böngészés 200.
8. A `supabase/test-env/karrier/95_local_feature_flags.sql` productionben TILOS (kapcsolókat nyit és tesztkulcsot hoz létre).
9. Funkciónyitás (később, külön jóváhagyással): `vk_settings` sor `enabled=true` (service_role) ÉS a kódban a production-kapu módosítása. Egyik sem része ennek az eljárásnak.

## HMAC-kulcs rotációja
1. Új verzió: `vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'), 'vk_legal_hmac_v2', …)` – innentől az új események `hmac-v2:` előtagot kapnak.
2. A régi kulcs (v1) NEM törölhető, amíg v1-es bizonyíték megőrzési ideje tart: a `vk_legal_subject_refs(uuid)` (service_role) minden
   verzióval kiszámolja az álneveket az adatvédelmi megkeresésekhez. A meglévő sorokat nem írjuk át.
3. Kompromittált kulcs: új verzió azonnal; a régi kulcs hozzáférésének szűkítése; incidenskezelés. Az álnevesítés nem anonimizálás.

## Automatikus megszakítási feltételek
- nincs igazolt friss mentés; hiányzik a HMAC-kulcs; `release-check` nem 0; migráció hibája (a tranzakció visszagörget);
- smoke: régi végpont nem 410/401, regisztráció vagy személyes funkció nyitott, megosztási fejlécek hiányoznak, 5xx;
- hosztolt tesztkörnyezet hiánya miatt production-tesztelés NEM megengedett: a B) eljárás csak helyi Docker-futtatás (`run-local-docker.sh --fresh`) zöld eredménye után indulhat.

## Visszaállítás (a javított biztonsági rések nem nyílnak újra)
| Szakasz | Lépés | Biztonsági megjegyzés |
|---|---|---|
| Kód | előző deployment visszaállítása (Vercel „Instant Rollback”) | a hotfix-kód csak hibás elemenként, azonnali pótlással vonható vissza |
| F5 | `vk_settings` zárva marad; kód-rollback elég. Adatbázis-visszalépés csak mentésből | a RESTRICTIVE kapu és a tokenes RPC maradjon; a régi `work_pref_doc_shared_read` policy NEM állítható vissza |
| F2 | `ROLLBACK_20261213000000_…` + F2 kód revert | a hotfix trigger/oszlopjog megmarad (teszt: run_legacy_lockdown_test.sh) |
| F1 | `ROLLBACK_20261212000200_…` | a régi policyk szigorított (jóváhagyott) formában jönnek vissza (teszt: cutover C fázis) |
| Hotfix | rutinszerűen NEM | csak hibás elem, azonnali pótlással |
| Végső | PITR / mentés visszaállítása – **nem automatikus Karrier-rollback** (a megosztott adatbázis minden modult érint); külön tulajdonosi döntés | visszatöltés után a forgalom visszaengedése ELŐTT: `release.sh --mode hotfix --execute --code-deployed` (a hotfix újraalkalmazása, ha a mentés régebbi), majd `release-check --mode=postflight --stage=hotfix` PASS |
