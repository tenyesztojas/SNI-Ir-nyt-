# F1–F1.3 – Önálló munkáltatói rendszer, biztonsági javítások és átállás

**Frissítve:** 2026-12-11 · **Branch:** `feature/vedett-karrier-f1-public` · **Állapot:** helyben implementálva és tesztelve, élesben nincs alkalmazva

## 1. Migrációk (Supabase-verziók, alkalmazási sorrend)

| Verzió | Fájl | Tartalom | Függőség |
|---|---|---|---|
| `20261210000000` | `…_vedett_karrier_vk_employers.sql` | `vk_employers`, auditnapló, RPC-k, új RLS, `vk_employer_id` (additív) | VK Sprint 1–6 |
| `20261211000000` | `…_vedettmunka_employers_status_guard.sql` | Régi `employers` önjóváhagyás tiltása (trigger) | csak `20260829_vedettmunka` – **önállóan is telepíthető** |
| `20261211000100` | `…_vedett_karrier_env_note_privacy.sql` | `employer_note` oszlopjog + tulajdonosi RPC | `20261210000000` |
| `20261211000200` | `…_vedett_karrier_vk_employers_cutover.sql` | Régi sorok archiválása, kaszkádvédelem, régi policyk eltávolítása | `20261210000000` |

- A verziók 14 jegyűek, egyediek, és az éles migrációs napló utolsó ismert verziója (`20261027000400`) után következnek.
- Ismert, nem e fázisban okozott eltérés: a `main` régebbi fájljai 8 jegyű, részben ismétlődő verziókat használnak
  (pl. 5 db `20260903_*`), az éles napló ezeket 14 jegyű verzióként tartja nyilván. Ezért `supabase db push`
  helyett a fenti négy fájlt **egyenként, ellenőrzötten** kell alkalmazni.
- Visszaállítás: `supabase/deferred_migrations/ROLLBACK_20261211000200_vedett_karrier_vk_employers_cutover.sql`.

## 2. Átállás – tulajdonosi döntés: B) archiválás

Az éles adatbázis 1 régi kötésű `vk_job_roles` sora (és az esetleges régi telephelyek/lehetőségek):

- **archiválódik**: munkakör `archived`, lehetőség `closed`, telephely `is_active = false`; az előző állapot a
  `legacy_archived_from_*` mezőkben, az időpont a `legacy_archived_at` mezőben marad;
- nem törlődik sem a sor, sem a környezeti értékei, sem a munkavállalói kompatibilitási eredmények;
- a régi `employer_id` FK `ON DELETE SET NULL` lett: a régi munkáltató törlése sem töröl kaszkádban;
- nem publikus, és a régi tulajdonos sem olvashatja vagy módosíthatja (régi policyk eltávolítva, védő trigger);
- régi munkáltatói adat nem kerül át a `vk_employers` táblába.

## 3. Átmeneti állapot

Ha csak az additív migráció fut, a régi employers-alapú policyk még élnek: egy régi munkáltató a régi úton VK-sort
hozhat létre, és az publikus lehet. Ez az F1 előtti, már meglévő rés (teszt: `run_vk_cutover_test.sh`, A fázis),
amelyet a cutover zár le. **Ezért a `20261210000000` és a `20261211000200` migrációt egy karbantartási lépésben,
egymás után kell alkalmazni**, a kód deployja előtt. A `20261211000000` (régi önjóváhagyás) ettől függetlenül,
akár azonnal telepíthető.

## 4. Biztonsági javítások (F1.1)

| Hiba | Javítás | Bizonyíték |
|---|---|---|
| Régi `employers`: önjóváhagyás közvetlen PostgREST-hívással | trigger: nem-admin nem állíthat `status`/`admin_note` mezőt, csak `pending_review` regisztráció | `supabase/tests/security/run_legacy_employer_guard_test.sh` (javítás előtt reprodukál, utána elutasít) |
| Régi admin server actionök: admin-ellenőrzés nélkül, service_role klienssel | `requireAdminUser()` a service_role kliens előtt | `__tests__/security/legacy-employer-admin-actions.test.ts` |
| `employer_note` olvasható volt közvetlen táblaolvasással | oszlopszintű SELECT-jog, tulajdonosi RPC | `supabase/tests/security/run_env_note_privacy_test.sh` |

## 5. Alkalmazási sorrend élesítéskor (külön jóváhagyással)

1. `20261211000000` – önállóan, bármikor (régi rendszer biztonsága).
2. Elkülönített teszt-adatbázis: `20261210000000` → `20261211000100` → `20261211000200`, majd a SQL- és E2E-tesztek.
3. Production: ugyanez a három migráció egy karbantartási lépésben, **a kód deployja előtt**.
4. Éles munkáltatói regisztráció csak a VK munkáltatói ÁSZF és adatkezelési tájékoztató elkészülte, valamint az
   elfogadás dokumentálása után nyitható meg.

## 6. Fennmaradó régi elemek

- A `vk_employer_workplaces`, `vk_job_roles`, `vk_opportunities` `employer_id` oszlopa és FK-ja (csak az archivált
  sorok történeti kötése; hozzáférést nem ad). Eltávolításuk a régi rendszer kivezetésekor dönthető el.
- A régi `/admin/vedettmunka` felület és a régi táblák változatlanok (kivezetés: külön fázis).
