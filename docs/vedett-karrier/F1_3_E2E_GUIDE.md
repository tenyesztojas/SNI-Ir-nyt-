# F1.3 – Tesztkörnyezet és böngészős E2E (futtatási útmutató)

> **F1.4 (2026-12-12):** a tesztkörnyezet telepítése és futtatása most a
> `docs/vedett-karrier/F1_4_KARRIER_TEST_ENV_POWERSHELL.md` szerint, egy új, csak a Védett Karrierhez használt
> Supabase projekten történik (`scripts/vk-test-env/karrier-test-env.ps1`). Az alábbi rész háttér-információ.

**Állapot (2026-12-11):** a böngészős E2E és a hosztolt adatbázis-tesztek **nem futottak le**; az alábbi okok
miatt csak a reprodukálható szkript és ez az útmutató készült el. Nem jelöljük őket sikeresnek.

## 1. Miért nem futott a megosztott teszt-Supabase-en?

A `csyjctsgmmxubibwrapv` (vedettsarok-auth-test) projekt csak olvasó ellenőrzése (2026-12-11):

- nincs benne egyetlen Védett Karrier- vagy régi VédettMunka-tábla sem (csak `profiles` és a Védett Család táblái);
- nincs `supabase_migrations` napló (a migrációkat eddig kézzel alkalmazták);
- 2 Auth-fiók van, mindkettő a Védett Család E2E-tesztjéhez tartozik.

Az F1 migrációk alkalmazásához előbb a teljes régi VédettMunka- és VK-alapláncot (`20260829_vedettmunka`,
`20260903_*` × 5) kellene telepíteni egy másik modul tesztkörnyezetébe. Ez ellenőrizetlen, nagy terjedelmű séma-
módosítás lenne megosztott környezetben, ezért nem futtattuk. A böngészős E2E-hez továbbá a branch tesztdeployja
kellene, ami pusht igényel (tiltott).

## 2. Javasolt elkülönített környezet

Egy **új, csak a Védett Karrierhez létrehozott** Supabase-projekt (pl. `vedettsarok-karrier-test`) és egy hozzá
kötött Vercel Preview (vagy helyi `next dev`). Ne a Védett Család tesztprojektje, és ne production.

1. Supabase: Auth → e-mail-megerősítés maradjon bekapcsolva; tesztfiókokat a felhasználó regisztrál és erősít meg.
2. SQL Editor, a projektazonosító ellenőrzése után, ebben a sorrendben, fájlonként:
   `20260829_vedettmunka` → `20260903_vedett_karrier_foundation` → `…_sprint3` → `…_sprint4` → `…_sprint5` →
   `…_sprint6` → `20261212000000_vedett_karrier_vk_employers` → `20261211000000_vedettmunka_employers_status_guard` →
   `20261212000100_vedett_karrier_env_note_privacy_vk_owner` → `20261212000200_vedett_karrier_vk_employers_cutover`.
   (A `public.profiles` táblának és a `role` oszlopnak léteznie kell – az alap `supabase/schema.sql` szerint.)
3. Tesztfiókok (szintetikus e-mail-címekkel, a felhasználó által kezelt postafiókokkal):
   - munkáltató A, munkáltató B (mindkettő normál `user`);
   - admin: a fiók `profiles.role` értékét a tulajdonos állítja `admin`-ra az SQL Editorban.
   - Munkáltató B-t az E2E előtt regisztrálni és jóváhagyni kell (a 10. lépés idegen munkáltatóként használja).
4. Alkalmazás környezeti változói: a teszt-Supabase URL és anon kulcs, valamint
   `VK_EMPLOYER_REGISTRATION_OPEN=true` (productionben ez hatástalan: ott a regisztráció zárt marad).

## 3. Adatbázis-jogosultsági tesztek

A `supabase/tests/` alatti SQL-tesztek saját Supabase-stubot hoznak létre (szerepkörök, `auth.users`), ezért
**csak eldobható, helyi Postgres-en** futtathatók – hosztolt projekten nem. Futtatás (PostgreSQL 16):

```bash
export PGHOST=/tmp PGPORT=55432 PGUSER=postgres
supabase/tests/security/run_legacy_employer_guard_test.sh    # régi önjóváhagyás: előtte/utána
supabase/tests/security/run_env_note_privacy_test.sh         # employer_note: előtte/utána
supabase/tests/vedett-karrier/run_vk_employers_test.sh       # 93 jogosultsági ellenőrzés, végső állapot
supabase/tests/vedett-karrier/run_vk_cutover_test.sh         # archiválás, kaszkád, átmeneti rés, visszaállítás
```

A szerepkörök (anon, authenticated, munkáltató, másik munkáltató, admin, függő, elutasított, felfüggesztett)
mindegyikét a `run_vk_employers_test.sh` fedi le.

## 4. Böngészős E2E

```bash
npm i --no-save playwright && npx playwright install chromium   # ha nincs telepítve
export E2E_BASE_URL=https://<elkülönített-teszt-deploy>
export E2E_EMPLOYER_EMAIL=… E2E_EMPLOYER_PASSWORD=…
export E2E_EMPLOYER2_EMAIL=… E2E_EMPLOYER2_PASSWORD=…
export E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=…
E2E_VIEWPORT=desktop node scripts/e2e/vedett-karrier-employer-e2e.mjs
E2E_VIEWPORT=mobile  node scripts/e2e/vedett-karrier-employer-e2e.mjs
```

- A szkript production-domainre nem indul el.
- Lépései: 1. regisztráció · 2. függő állapot · 3. munkakör-létrehozás elutasítása · 4. admin jóváhagyás ·
  5. telephely · 6. munkakör · 7. munkakörnyezeti értékek és aktiválás · 8. lehetőség · 9. publikus megjelenés ·
  10. másik munkáltató elutasítása · 11. felfüggesztés · 12. publikus eltűnés · 13. tiltott módosítás ·
  14. visszaállítás · 15. ismételt működés.
- Eredmény: `e2e-results/<viewport>/results.json` és lépésenkénti képernyőkép. Hiba után a függő lépések SKIP
  állapotot kapnak. A 7. lépés a varázsló kártyáit általános szelektorokkal tölti ki; első futtatáskor ennek a
  szelektorait érdemes ellenőrizni.
- A szkript szintetikus adatokat hoz létre („E2E-SZINTETIKUS …”). Ezeket a teszt után nem törli; a tesztprojektben
  maradnak, vagy a projekttel együtt dobhatók el.
