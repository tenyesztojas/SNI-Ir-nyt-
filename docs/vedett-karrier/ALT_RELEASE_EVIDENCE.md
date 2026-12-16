# Védett Karrier – 0 Ft-os alternatív release-bizonyíték, mentési hatókör, release-tranzakció

**Állapot:** előkészítve. A hosztolt tesztkapu (`release-check.mjs`, `VK_RELEASE_HOSTED_TEST_REPORT`) **változatlan és NEM teljesült**.
A jogi, DPIA-, referenciaadat- és munkaközvetítési kapu (`VK_RELEASE_APPROVALS`) változatlan.
Az alábbi bizonyíték külön kategória; csak tulajdonosi döntéssel fogadható el a hosztolt kapu helyett, és ez a döntés nem része ennek az anyagnak.

## 1. Bizonyítékkategóriák

| Kategória | Forrás | Mit igazol | Nem igazolja |
|---|---|---|---|
| `ALT-RO-PREFLIGHT` | `scripts/vk-release/preflight-readonly.mjs --phase=pre` production ellen (READ ONLY) | PG/Vault-verzió, nem superuser szerepkör, DDL-jog, Vault-jogok (titok olvasása nélkül), hotfix-állapot és -napló, release-állapot (none/complete/partial), F1-adatkonzisztencia, anon-RLS EXPLAIN, kapcsolat-tartalék, session-mód | a DDL tényleges lefutását a hosztolt platformon |
| `ALT-DOCKER-PARITY` | `run-local-docker.sh --fresh --parity` (PG 17.6.1.127, nem superuser `postgres`) | a **tényleges** release-fájl lefut szintetikus F1-adatokkal, beépített utóellenőrzéssel (ROLLBACK); hibainjektálás → teljes visszagörgetés; részleges állapot → STOP | hosztolt hálózat/pooler, platformkonfiguráció |
| `LOCAL-DOCKER` | `run-local-docker.sh` paritás nélkül | funkcionális regresszió | production-paritás |
| `BACKUP-RESTORE` | `scripts/vk-backup/*-karrier.ps1` + `verify-backup-evidence-karrier.ps1` | friss, titkosított, izoláltan visszaállított, manifest-egyező mentés | teljes Supabase katasztrófa-helyreállítást |

A jelentések mindegyike `hosted_gate: NOT_SATISFIED` mezőt hordoz; a „Cél:” sor a runner-jelentésben változatlanul „helyi Docker”.

**Elfogadási kritériumok (mind kötelező):** `ALT-RO-PREFLIGHT` eredménye `PASS` (vagy `PASS_WITH_MANUAL` igazolt kézi tételekkel:
Vercel-változónevek, Auth-beállítás) · `ALT-DOCKER-PARITY` minden lépése PASS, a jelentés commitja = a release commitja ·
`BACKUP-RESTORE` PASS ugyanazon a napon · a production preflight és a release között nincs séma-változás (a release előtt újrafuttatva).

**Fennmaradó kockázat:** a DDL tényleges lefutása a hosztolt platformon (zárolás, időtúllépés, platformspecifikus jogosultság).
Mérséklés: egyetlen tranzakció (`lock_timeout` 10 s), beépített utóellenőrzés, hiba esetén teljes visszagörgetés, friss mentés.

**STOP:** bármely FAIL; `partial` állapot; eltérő PG/Vault-verzió; superuser vagy hiányzó Vault-jog; hiányzó/elavult mentési bizonyíték;
nyitott funkciókapcsoló; nyitó környezeti változó (`VK_EMPLOYER_REGISTRATION_OPEN`, `VK_PERSONAL_FEATURES_OPEN`) productionben;
tranzakciós pooler (6543); a release-fájl `--check` hibája.

## 2. Release-tranzakció és állapotgép

`supabase/deploy/vk_karrier_release_single_tx.sql` (generált: `build-karrier-single-tx.mjs`): F1 törzs → F2 → F4 → F5 →
migrációs napló névvel → HMAC-kulcs (meglévőt nem ír felül) → beépített utóellenőrzés → **egy COMMIT**. A forrásokban nincs
tranzakción kívüli utasítás, ezért a teljes DB-rész atomi. A hotfix nem fut újra (az F1 törzs előfeltételként ellenőrzi).

A folyamat egésze **nem** atomi: a kód-deploy és a smoke külön lépés. Állapotgép (`release.sh`, `release-state.mjs`):
`none → DB_APPLIED → POSTFLIGHT_OK → [kód deploy, külön jóváhagyás] → SMOKE_OK`. Újraindításkor `complete` állapotnál a
DB-lépés kimarad; `partial` állapotnál STOP, a kód nem deployolható, a funkciókapuk zárva maradnak.
A funkciókapuk nyitása egyik lépésnek sem része.

## 3. Mentési hatókör (Karrier)

A release kizárólag a `public` és a `supabase_migrations` sémát írja, valamint egy új `vk_legal_hmac_v1` Vault-kulcsot hoz létre
(a production read-only preflight szerint VK-kulcs jelenleg nincs). Ezért a meglévő mentés hatóköre (public + supabase_migrations
+ hivatkozott auth.users azonosítók) **teljes** a release előtti állapot visszaállításához; Vault-export nem szükséges, és más modulok
titkainak kiolvasása tilos. A Karrier-változat (`backup-and-restore-test-karrier.ps1`) csak az azonosító-előtagban (`vk-karrier-`) és a
bizonyíték release-sorában tér el; az eredeti hotfix-szkriptek bájtazonosak (SHA256: `LOCAL_FIXES_SHA256` szerint).
A mentés csak a felhasználó helyi gépére kerül. A mentés a release ELŐTT készül (a dump-előellenőrzés a release előtti policyt várja).
A release utáni HMAC-kulcs megőrzése (álnevesítési folytonosság) külön tulajdonosi döntés; nem automatizált.

## 4. Zárt kapus telepítés és éles E2E

1. `release.sh --mode karrier` (dry-run) → 2. a release napján friss Karrier-mentés + `verify-backup-evidence-karrier.ps1` →
3. `--execute` (csak az összes kapu, köztük a jogi/DPIA/referencia/munkaközvetítési jóváhagyás után) → 4. postflight (`release-check`
+ `preflight-readonly --phase=post`: állapot complete, kulcs megvan, napló névvel, kapuk zárva) → 5. kód-deploy (külön jóváhagyás) →
6. smoke. Éles E2E csak jogi jóváhagyás után, valódi hozzájárulással, adatvédelmi tájékoztatással, dokumentált törléssel; a tesztfiók sem
kerülheti meg a hozzájárulási kaput, és funkciókapu ehhez sem nyitható.
