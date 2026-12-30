# Védett Karrier – biztonsági és adatvédelmi bizonyítékok (F41)

Állapot: 2026-12-30 · Környezet: helyi Docker-Supabase (közös, konkurens tesztstack), kiinduló commit 2b8825f + W1 változásai.
Ez bizonyítékgyűjtés, nem megfelelőségi nyilatkozat. Production adatbázist nem érintettünk, a production-állapotra csak forrásból és helyi szimulációból következtetünk. A DPIA és a jogi jóváhagyás nyitott (lásd `docs/vedett-karrier/legal`).

## 1. Ellenőrzések

| # | Mi ellenőrizve | Eszköz | Eredmény | Nyitott tétel |
|---|---|---|---|---|
| S1 | RLS minden Karrier-táblán (46 tábla) | `scripts/vk-test-env/w1-rls-audit.mjs` (T1) | **46/46 bekapcsolva**, P0 = 0 | – |
| S2 | TRUNCATE/REFERENCES/TRIGGER jog anon/authenticated-nek | audit T2 | Előtte **P1 = 3**: TRUNCATE két Karrier-**nézeten** (`vk_public_job_role_env_values`, `vk_validation_current_decisions`), a 20261230000200 csak táblát fedett. Javítás: `20261231000010_vedett_karrier_w1_security_hardening.sql`. Utána 0. | – |
| S3 | anon írási jog (INSERT/UPDATE/DELETE) Karrier-táblán | audit T3 | Előtte 18 táblán volt anon írási jog (alapértelmezett Supabase-jogosztás). Az RLS minden esetben tiltotta: a policyk `auth.uid()`- vagy `service_role`-feltételesek. Javítás (védelmi mélység): anon írási jog visszavonva. Utána 0. | – |
| S4 | Feltétel nélküli (true) permisszív írási policy kliens-szerepkörre | audit T4 + `vk-sql-security-audit-f21.test.ts` | 0 találat | – |
| S5 | SECURITY DEFINER függvények `search_path`-e (85 db) | audit F1 + statikus unit-audit | Előtte **P1 = 3**: `vk_is_validation_expert`, `vk_validation_decision_guard`, `vk_validation_decision_log` értéke `search_path=public` volt, pg_temp nélkül. Ilyenkor a pg_temp implicit módon előre kerül, és egy ideiglenes tábla elfedheti a sémabeli táblát. Javítás: `public, pg_temp`. Utána 0. | Ha egy későbbi migráció `CREATE OR REPLACE`-szel újradefiniálja ezeket, a beállítást meg kell ismételni. Az audit ezt jelzi. |
| S6 | Belső (`vk__`) definer-függvény kliens által hívható | audit F2 | 0 | – |
| S7 | anon által futtatható definer-függvények átnézett listája | `security-negative-f21.mjs` A5 + unit | Az új `vk_launch_mode()` átnézve (csak az üzemmód neve), felvéve a listára. A mátrix- és képességfüggvények csak `service_role`-nak futtathatók. | `vk_shared_preference_status` (másik munkafolyamat, nem W1) átnézetlen → az integrátornak jelezve |
| S8 | Üzemmód-tábla védelme | `w1-launch-mode-db-test.mjs` | `vk_launch_mode_state`: RLS be, SELECT/TRUNCATE visszavonva. Anon, felhasználó és admin közvetlenül nem olvashatja és nem írhatja. Írni csak RPC-vel lehet, az írás naplózott. | – |
| S9 | Módváltás jogosultsága | `w1-launch-mode-db-test.mjs` | Nem admin, munkáltató, anon és service_role elutasítva (PostgREST és közvetlen SQL). Admin és postgres (orchestrator) engedélyezett. Rövid indoklás vagy ismeretlen mód → 22023. A váltás naplózott (actor, actor_label), azonos módra idempotens. | – |
| S10 | A mód csak szűkít; production-állapot zárt | `w1-launch-mode-db-test.mjs`, unit F39 | DB: 6 mód × 3 kulcs. Zárt régi kapcsolót a mód soha nem nyit. Tág módban (LIMITED_PILOT/PUBLIC_LAUNCH) zárt `vk_settings` mellett nincs olvasás és nincs regisztráció. Szerver: productionben minden módban zárt a személyes funkció, a megosztás, a pilot és a regisztráció. | – |
| S11 | Vészmód: saját adat olvasása/törlése megmarad, minden más zár | DB-teszt „mód × RLS” | EMERGENCY_RESTRICTED: saját olvasás ✔, saját törlés ✔, írás ✘, tokenes megosztás ✘, regisztráció ✘ | – |
| S12 | Naplózás: személyes adat nem kerül logba | `grep console.* lib/app/components/vedett-karrier` + `vk-f41-safe-log.test.ts` | 6 hívás naplózta a nyers DB-hibaüzenetet. Új modul: `lib/vedett-karrier/log/safe-log.ts`. Csak kódot és maszkolt üzenetet ad tovább (e-mail, UUID, token, JWT, telefonszám), a `details`/`hint` mezőt soha. Az egyetlen megmaradt `console.log` (kompatibilitás) csak munkakör-azonosítót és darabszámot naplóz. Unit-teszt őrzi: console.error/warn csak a safe-log modulban lehet. | `throw new Error(\`…${error.message}\`)` az adminadat-függvényekben megmaradt. A Postgres `message` sorértéket nem tartalmaz (a `details` igen, az nem kerül bele). |
| S13 | Health endpoint titok nélkül | unit + böngészős füstteszt | `/api/vedett-karrier/health`: csak `ok, commit, mode, server_mode, db, checked_at`, `no-store`. DB-hiba esetén nincs hibaszöveg, a mód `CLOSED`. | – |
| S14 | Diagnosztikai kimenet maszkolása | `vk-f43-ops.test.ts` (`maskDiagnostics`) | Titok kulcsnév szerint maszkolva („(megadva, N karakter)”). E-mail, UUID, JWT, token és jelszavas URL maszkolva. | – |
| S15 | Regresszió a meglévő negatív tesztkészleten | `security-negative-f21.mjs` (közös stack) | **402 PASS, 2 FAIL, 8 WARN**. Mindkét FAIL egy másik, még nem integrált munkafolyamat hash-alapú megosztási migrációjából ered (a közös stacken már fent van): A5 `vk_shared_preference_status`; C: a teszt a `share_token` oszlopot várja, amelyet az a migráció kiürít. Nem a W1 okozza. | Az integrátor: a hash-megosztás bevezetésével együtt frissíteni kell a C esetet és az A5 listát. |
| S16 | Admin-felület akadálymentessége (üzemmód-szakasz) | `w1-launch-mode-browser-smoke.mjs` (axe 4.x) | 0 kritikus vagy súlyos szabálysértés, mobil nézetben (390×844) | – |

## 2. Megmaradt P2-tételek (tudatosan nem javítva)

- `vk_public_job_role_env_values` nézet `security_invoker` nélkül, anon SELECT-tel. Ez szándékos, átnézett definer-nézet: csak a nyilvános munkakör-értékeket adja, és a `security-negative-f21` A3/A4 lefedi.
- `public.is_admin()` (közös platformfüggvény, nem Karrier) `search_path=public`, pg_temp nélkül. Más modulokat is érint, ezért W1 nem módosítja. Javaslat: platformszintű `ALTER FUNCTION … SET search_path = public, pg_temp`.
- PUBLIC EXECUTE néhány nem-belső Karrier-függvényen (audit F3), pl. `vk_current_legal_version`. A függvények belső ellenőrzése dönt, a lista az audit kimenetében szerepel.

## 3. Reprodukálás

```bash
VK_TEST_TARGET=local node scripts/vk-test-env/w1-rls-audit.mjs --out=audit.json                    # P0/P1 = 0 → kilépés 0
VK_TEST_TARGET=local node --experimental-strip-types scripts/vk-test-env/w1-launch-mode-db-test.mjs   # 28/28
VK_TEST_TARGET=local E2E_BASE_URL=http://127.0.0.1:3401 node scripts/vk-test-env/w1-launch-mode-browser-smoke.mjs   # 7/7
node --test --experimental-strip-types __tests__/vedett-karrier/vk-f39-launch-gate.test.ts __tests__/vedett-karrier/vk-f41-safe-log.test.ts __tests__/vedett-karrier/vk-f43-ops.test.ts
```
