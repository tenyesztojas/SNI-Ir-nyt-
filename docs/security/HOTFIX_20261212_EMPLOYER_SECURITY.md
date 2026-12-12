# Biztonsági hotfix – munkáltatói jogosultságok (2026-12-12)

**Branch:** `hotfix/vedettmunka-employer-security` (a `main` `4041388` commitjára épül)
**Hatály:** csak biztonsági javítások; új termékfunkció és adatmódosítás nincs. Független az F0/F1 Védett Karrier fejlesztéstől.

## 1. Javított sérülékenységek

| # | Sérülékenység | Javítás | Típus | Bizonyíték |
|---|---|---|---|---|
| 1 | Régi `employers`: a munkáltató saját maga `approved`-ra állíthatta a státuszát | BEFORE INSERT/UPDATE trigger | migráció `20261211000000` | `run_legacy_employer_guard_test.sh` |
| 2 | Regisztráció eleve `approved` státusszal | ugyanaz a trigger (INSERT ág) | migráció `20261211000000` | ugyanaz |
| 3 | Régi admin server actionök admin-ellenőrzés nélkül, service_role klienssel | `requireAdminUser()` | kód (`app/vedettmunka/actions.ts`) | `legacy-employer-admin-actions.test.ts` |
| 4 | Jelentkezési végpont: bejelentkezés nélkül, nem publikált hirdetésre, hamisítható `user_id`/`employer_id` naplózással, escape nélküli HTML (service_role) | munkamenet kötelező, publikált státusz, szerveroldali azonosítók, escape | kód (`app/api/vedettmunka/jelentkezes/route.ts`) | `legacy-application-endpoint.test.ts` |
| 5 | `employer_note` olvasható közvetlen táblaolvasással | oszlopszintű SELECT-jog + tulajdonosi RPC | migráció `20261211000050` + kód | `run_env_note_privacy_hotfix_test.sh` |
| 6 | Nem jóváhagyott munkáltató közvetlen API-val VK-munkakört/lehetőséget hozhatott létre (akár aktívat, nyilvánosan) | a régi VK írási policyk jóváhagyást követelnek | migráció `20261211000060` | `run_legacy_write_approval_test.sh` |

A 4. és 6. pont a 2026-12-11-i vizsgálat során, a service_role-útvonalak és a jóváhagyás-megkerülés
ellenőrzésekor került elő.

## 2. Telepítés (élesítés csak külön jóváhagyással)

1. Kód és migrációk egy karbantartási lépésben, **először a kód, közvetlenül utána a migrációk**.
   - Fordított sorrendben a régi kód `select('*')`-a és `employer_note`-os upsertje jogosultsági hibát adna a
     munkáltatói szerkesztőben.
   - A kód deployja és a `20261211000050` közötti rövid ablakban a munkáltatói környezeti-érték szerkesztő oldal
     hibát ad, mert a tulajdonosi RPC (`vk_get_own_job_role_env_notes`) még nem létezik. Ez fail-closed: adatot nem
     szivárogtat, csak az adott oldal nem töltődik be. A publikus oldalak és a többi munkáltatói oldal működik.
   - Az ablak a migrációk azonnali futtatásával percekre szűkíthető.
2. Migrációk sorrendje: `20261211000000` → `20261211000050` → `20261211000060`. Mindhárom idempotens és tranzakción
   belül futtatható (nincs `CONCURRENTLY` vagy más tranzakción kívüli utasítás); ajánlott egy tranzakcióban:
   `psql --single-transaction -f …000000… -f …000050… -f …000060…`, vagy az SQL Editorban `BEGIN; … COMMIT;`.
3. Ellenőrzés (csak olvasás):
   ```sql
   select tgname from pg_trigger where tgrelid = 'public.employers'::regclass and tgname = 'trg_vm_employers_status_guard';
   select has_column_privilege('anon', 'public.job_role_env_values', 'employer_note', 'SELECT');   -- false
   select policyname, with_check from pg_policies where policyname like '%employer_write_own' or policyname like 'vk_opp_employer_own_%';
   ```

## 3. Visszaállítás

A hotfix visszavonása a sérülékenységeket nyitná újra, ezért nem része a rutinszerű visszaállításnak.
Ha egy javítás üzemi hibát okoz, csak az érintett elemet szabad visszavonni, és azonnal pótolni:

- kód: a megfelelő commit revertje;
- `20261211000050`: `GRANT SELECT ON public.job_role_env_values TO anon, authenticated;` – a szivárgást újranyitja;
- a többi migráció visszavonása nem ajánlott.

## 4. Viszony az F1 csomaghoz

- Az F1 branch erre a hotfixre épül; az F1 migrációi a hotfix után következő verziókat kapnak.
- A `vk_get_own_job_role_env_notes` függvényt az F1 azonos szignatúrával, a `vk_employers`-alapú tulajdonra cseréli.
- A `20261211000060` policyjait az F1 cutover név szerint eltávolítja; az F1 visszaállító szkriptje a jóváhagyást
  megkövetelő (javított) változatot állítja vissza, nem az eredetit.
