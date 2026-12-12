# F1–F1.4 – Önálló munkáltatói rendszer, biztonsági javítások és átállás

**Frissítve:** 2026-12-12 · **Branch:** `feature/vedett-karrier-f1-on-hotfix` (a `hotfix/vedettmunka-employer-security` ágra épül) · **Állapot:** helyben implementálva és tesztelve, élesben nincs alkalmazva

## 1. Migrációk (Supabase-verziók, alkalmazási sorrend)

**A) Biztonsági hotfix – önállóan, a `main`-ről is telepíthető** (`docs/security/HOTFIX_20261212_EMPLOYER_SECURITY.md`)

| Verzió | Tartalom | Függőség |
|---|---|---|
| `20261211000000` | Régi `employers`: önjóváhagyás és jóváhagyott státuszú regisztráció tiltása (trigger) | `20260829_vedettmunka` |
| `20261211000050` | `employer_note` oszlopjog + tulajdonosi RPC (régi `employers` tulajdonos) | VK Sprint 3 |
| `20261211000060` | A régi kötésű VK-írás csak jóváhagyott munkáltatónak (5 policy szigorítása) | VK Sprint 3–6 |

**B) F1 – egyetlen atomi tranzakcióban** (`supabase/deploy/vedett_karrier_f1_atomic.sql`)

| Verzió | Tartalom | Függőség |
|---|---|---|
| `20261212000000` | `vk_employers`, auditnapló, RPC-k, új RLS, `vk_employer_id` (additív) | hotfix |
| `20261212000100` | `employer_note` jog megerősítése, a tulajdonosi RPC `vk_employers`-alapúra cserélve | `20261212000000` |
| `20261212000200` | Régi sorok archiválása, kaszkádvédelem, régi policyk eltávolítása | `20261212000000` |

- Az F1 verziók a hotfix után következnek (`20261212*` > `20261211*`), így a hotfix külön telepítése után sem
  ütköznek, és nem futnak újra hibásan. Mindegyik idempotens (ezt a tesztek kétszeri futtatással igazolják).
- A korábbi `20261210000000`/`20261211000100`/`20261211000200` számozás megszűnt; ezek sehol nem futottak.
- A verziók 14 jegyűek, egyediek, és az éles migrációs napló utolsó ismert verziója (`20261027000400`) után
  következnek. A `main` régi 8 jegyű, ismétlődő verziói miatt `supabase db push` helyett az alábbi ellenőrzött
  sorrend kötelező.
- Az atomi fájlt a `node scripts/vk/build-f1-atomic-deploy.mjs` állítja elő a három migrációból (sha256-jelölőkkel);
  a `--check` kapcsoló ellenőrzi, hogy a commitolt fájl naprakész.
- Visszaállítás: `supabase/deferred_migrations/ROLLBACK_20261212000200_vedett_karrier_vk_employers_cutover.sql`
  (lásd 5.2).

## 2. Átállás – tulajdonosi döntés: B) archiválás

Az éles adatbázis 1 régi kötésű `vk_job_roles` sora (és az esetleges régi telephelyek/lehetőségek):

- **archiválódik**: munkakör `archived`, lehetőség `closed`, telephely `is_active = false`; az előző állapot a
  `legacy_archived_from_*` mezőkben, az időpont a `legacy_archived_at` mezőben marad;
- nem törlődik sem a sor, sem a környezeti értékei, sem a munkavállalói kompatibilitási eredmények;
- a régi `employer_id` FK `ON DELETE SET NULL` lett: a régi munkáltató törlése sem töröl kaszkádban;
- nem publikus, és a régi tulajdonos sem olvashatja vagy módosíthatja (régi policyk eltávolítva, védő trigger);
- régi munkáltatói adat nem kerül át a `vk_employers` táblába.

## 3. Átmeneti állapot – nincs jogosultsági rés

- **Csak hotfix (F1 nélkül):** a régi úton csak *jóváhagyott* régi munkáltató írhat VK-sort. Ez az F1 előtti,
  jogos működés; függő, elutasított vagy önjóváhagyó munkáltató nem írhat (teszt: `run_legacy_write_approval_test.sh`,
  `run_vk_cutover_test.sh` A fázis).
- **Az additív és a leválasztó migráció között nincs köztes állapot:** a három F1 migráció egyetlen tranzakcióban
  fut. Ha bármelyik lépés vagy az utóellenőrzés hibát ad, az egész visszagörgetődik, és a hotfix állapota marad
  (teszt: `run_vk_atomic_deploy_test.sh`, „befecskendezett hiba” eset).
- **Előfeltétel-ellenőrzés:** az atomi fájl leáll, ha a hotfix nincs telepítve (hiányzó trigger, olvasható
  `employer_note`, szigorítatlan policy). Így az F1 nem futhat sérülékeny alapra.
- **Az F1 migráció és az F1 kód deployja között** a régi (hotfix) kód fut: a régi kötésű munkakörök archiválva
  vannak, ezért a régi munkáltatói szerkesztő üres vagy hibát ad (fail-closed); a publikus oldalak működnek.

## 4. Biztonsági javítások (F1.1)

| Hiba | Javítás | Bizonyíték |
|---|---|---|
| Régi `employers`: önjóváhagyás közvetlen PostgREST-hívással | trigger: nem-admin nem állíthat `status`/`admin_note` mezőt, csak `pending_review` regisztráció | `supabase/tests/security/run_legacy_employer_guard_test.sh` (javítás előtt reprodukál, utána elutasít) |
| Régi admin server actionök: admin-ellenőrzés nélkül, service_role klienssel | `requireAdminUser()` a service_role kliens előtt | `__tests__/security/legacy-employer-admin-actions.test.ts` |
| `employer_note` olvasható volt közvetlen táblaolvasással | oszlopszintű SELECT-jog, tulajdonosi RPC | `supabase/tests/security/run_env_note_privacy_test.sh` |

## 5. Telepítési és visszaállítási terv (élesítés csak külön jóváhagyással)

### 5.1. Telepítés

1. **Hotfix** (bármikor, az F1-től függetlenül): a hotfix kódja, közvetlenül utána a `20261211000000` →
   `000050` → `000060` egy tranzakcióban. Csak olvasó ellenőrzés a hotfix-dokumentum szerint.
2. **Elkülönített Karrier teszt-Supabase:** `scripts/vk-test-env/karrier-test-env.ps1`
   (`docs/vedett-karrier/F1_4_KARRIER_TEST_ENV_POWERSHELL.md`), majd RLS- és E2E-tesztek.
3. **Production F1:** karbantartási lépésben az atomi fájl (SQL Editor vagy
   `psql -v ON_ERROR_STOP=1 -f supabase/deploy/vedett_karrier_f1_atomic.sql`), **utána** az F1 kód deployja.
   A fájl a `supabase_migrations.schema_migrations` táblába is beírja a három verziót, ha a tábla létezik.
4. Éles munkáltatói regisztráció csak a VK munkáltatói ÁSZF és adatkezelési tájékoztató elkészülte, valamint az
   elfogadás dokumentálása után nyitható meg (addig productionben kódszinten zárva).

### 5.2. Visszaállítás

- **F1 kód:** a commitok revertje.
- **F1 adatbázis:** a `ROLLBACK_20261212000200…` szkript adatvesztés nélkül visszaállítja a régi kötést és
  státuszokat, de **a hotfix szigorított formájában**: a régi policyk csak jóváhagyott munkáltatónak adnak írást,
  az `employer_note` oszlopjog és az önjóváhagyási trigger megmarad. A szkript nem nyitja újra a javított
  sérülékenységeket (teszt: `run_vk_cutover_test.sh`, C fázis). A `vk_employers` tábla és auditnaplója megmarad.
- **Hotfix:** rutinszerűen nem vonjuk vissza; csak az üzemi hibát okozó elem, azonnali pótlással.

## 6. Fennmaradó régi elemek

- A `vk_employer_workplaces`, `vk_job_roles`, `vk_opportunities` `employer_id` oszlopa és FK-ja (csak az archivált
  sorok történeti kötése; hozzáférést nem ad). Eltávolításuk a régi rendszer kivezetésekor dönthető el.
- A régi `/admin/vedettmunka` felület és a régi táblák változatlanok (kivezetés: külön fázis).
