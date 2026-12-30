# Védett Karrier – üzemeltetési runbook (F43)

Minden eszköz **csak olvas / dry-run**. Production-ütemezést (cront) ez a runbook nem hoz létre, és nem is aktivál. A `vk-ops` production célpontot elutasít (`_guard.mjs` + `classifyTarget`), a munkamenete READ ONLY, és `--apply`/`--force` kapcsolót nem fogad el.

## 0. Környezet

```bash
set -a; . <helyi rlenv.sh>; set +a          # VK_TEST_SUPABASE_URL, VK_TEST_ANON_KEY, VK_TEST_SERVICE_ROLE_KEY, VK_TEST_DB_URL
export VK_TEST_TARGET=local E2E_BASE_URL=http://127.0.0.1:<port>   # az alkalmazás opcionális
```

## 1. Napi / indulás előtti ellenőrzés

| Lépés | Parancs | Elvárás |
|---|---|---|
| Health (alkalmazás, Auth, PostgREST, DB, Karrier health endpoint) | `node scripts/vk-ops/vk-ops.mjs health` | `ok: true`; `karrier_health.db = ok`, `cache_control = no-store` |
| Health endpoint közvetlenül | `curl -s $E2E_BASE_URL/api/vedett-karrier/health` | `{ ok, commit, mode, server_mode, db, checked_at }`, titok nélkül; a `commit` = RC-commit (Vercelen `VERCEL_GIT_COMMIT_SHA`) |
| Üzemmód és hatályos kapuk | `node scripts/vk-ops/vk-ops.mjs launch-mode [--profile=production]` | production-profil: mód ∈ {CLOSED, PUBLIC_INFORMATION, PUBLIC_BROWSE, EMERGENCY_RESTRICTED}, minden hatályos kapu `false` |
| Régi kapcsolók | `node scripts/vk-ops/vk-ops.mjs gates` | production-profil: mind `false` |
| Migrációs napló vs. fájlok (SHA256) | `node scripts/vk-ops/vk-ops.mjs migration-drift` | `mismatch: []`. Az `unverifiable` (több elemű vagy üres naplósor) NEM számít PASS-nak, tájékoztató. |
| Kulcsobjektumok | `node scripts/vk-ops/vk-ops.mjs migrations` | `missing_objects: []` |
| Lejárt elemek (dry-run) | `node scripts/vk-ops/vk-ops.mjs expired` | csak darabszám: lejárt megosztás, hash-alapú megosztási link, pilot-meghívó (30 nap felett), lejárt lehetőség/munkakör |
| Megőrzési cleanup (dry-run) | `node scripts/vk-ops/vk-ops.mjs retention` | `vk_retention_cleanup(true)` csak olvasó tranzakcióban, visszagörgetve |
| Maszkolt diagnosztika (megosztható) | `node scripts/vk-ops/vk-ops.mjs diagnose --out=diag.json` | titok: „(megadva, N karakter)”. E-mail, UUID, JWT és token maszkolva. Sorszintű adat nincs benne. |
| RLS-/jogosultság-audit | `node scripts/vk-test-env/w1-rls-audit.mjs --out=audit.json` | `P0 = 0`, `P1 = 0` (kilépési kód 0) |
| Összesítés | `node scripts/vk-ops/vk-ops.mjs readiness` | `failed: []`. A `skipped` lista az `errors`/`backup` ellenőrzés, ha nincs `--log`/`--backup-manifest`. |

## 2. Üzemmód váltása

1. Előtte futtasd: `launch-mode`, `gates`. Rögzítsd a jelenlegi módot.
2. **Adminfelület:** `/admin/vedett-karrier` → „Üzemmód (központi funkciókapu)” → „Adatbázis-üzemmód módosítása” → cél → kötelező indoklás (10–500 karakter) → megerősítés.
3. **Orchestrator / SQL (postgres-munkamenet, JWT nélkül):** `select public.vk_admin_set_launch_mode('PUBLIC_BROWSE', '<indoklás>');`
4. Ellenőrzés: `launch-mode` és `curl …/api/vedett-karrier/health` (`mode`). Az auditnapló: `select * from vk_admin_audit_events where target_kind='launch_mode' order by id desc limit 5;`
5. A szerveroldali mód (`VK_LAUNCH_MODE`) a telepítési környezet változója. Az üzemmód szűkítéséhez nem kell újratelepíteni (a DB-mód azonnal hat), a tágításhoz mindkét oldalnak engednie kell.

> A tágabb DB-mód önmagában semmit nem nyit meg, ha a `vk_settings` kapcsolók zártak (productionben zártak). A `vk_settings` nyitása tulajdonosi/jogi döntés: ez a runbook nem írja le.

## 3. Vészzárás (incidens)

```sql
select public.vk_launch_emergency_close('incidens #<azonosító>: <rövid leírás>');   -- admin vagy postgres; idempotens
```

Hatás azonnal, DB-szinten: minden személyes írás, megosztott link, pilot és új munkáltatói regisztráció zár. A saját meglévő adatok olvasása és törlése (hozzájárulás visszavonása) megmarad. A szakértői felület az alkalmazásban zár.
Alkalmazásszinten is: `VK_LAUNCH_MODE=EMERGENCY_RESTRICTED` + újratelepítés (opcionális, a DB-zárás már elég az adatvédelemhez).
Visszaállítás: `vk_admin_set_launch_mode('<előző mód>', '<incidens lezárva: …>')` csak az incidens lezárása és a tulajdonos jóváhagyása után.

## 4. Hibaelhárítás

| Tünet | Teendő |
|---|---|
| health `db: error` (503) | Supabase elérhetőség (`vk-ops health`), anon kulcs, `vk_launch_mode()` létezik-e (`launch-mode`: `mode: null` = migráció hiányzik) |
| `migration-drift` `mismatch` | A naplózott tartalom eltér a repótól: ne telepíts. Vesd össze a fájlt és a naplót, és dönts a release-felelőssel. |
| `w1-rls-audit` P0/P1 | Additív javító migráció a saját verziótartományban. Új futtatás után a P0+P1 értéknek 0-nak kell lennie. |
| Felhasználó nem éri el a saját adatát vészmódban | `vk_settings.personal_features_enabled` régi értéke `false` → a saját adat olvasása is zárt (szándékos: a mód csak szűkít). |
