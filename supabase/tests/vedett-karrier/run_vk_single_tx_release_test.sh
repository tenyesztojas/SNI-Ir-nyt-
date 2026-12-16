#!/usr/bin/env bash
# Védett Karrier – az egyetlen tranzakciós release-fájl (supabase/deploy/vk_karrier_release_single_tx.sql) célzott tesztje
# eldobható HELYI Postgresen (a run_vk_atomic_deploy_test.sh mintájára; Supabase- és Vault-utánzattal).
# Pozitív: teljes telepítés, beépített utóellenőrzés, napló névvel, HMAC-kulcs, zárt kapuk, preflight-állapot none → complete.
# Negatív: hiba a végén → teljes visszagörgetés; hotfix nélkül → előfeltétel-STOP; nyitott kapu → utóellenőrzés-STOP;
#          meglévő HMAC-kulcs nem íródik felül; részleges állapot → preflight STOP.
# A paritásos (PG 17.6, Supabase-image) futás: scripts/vk-test-env/release-parity-test.mjs.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*|*pooler*) echo "Hosztolt adatbázis tiltott" >&2; exit 2;; esac
TX="$ROOT/supabase/deploy/vk_karrier_release_single_tx.sql"
node "$ROOT/scripts/vk-release/build-karrier-single-tx.mjs" --check || exit 1
DBS=(); fail=0; TMP=$(mktemp -d)
cleanup() { for d in "${DBS[@]}"; do psql -q -d postgres -c "DROP DATABASE IF EXISTS $d" >/dev/null; done; rm -rf "$TMP"; }
[ -n "${VK_KEEP_DB:-}" ] || trap cleanup EXIT
run() { PGOPTIONS='-c search_path=public,extensions -c client_min_messages=warning' psql -q -v ON_ERROR_STOP=1 -d "$1" -f "$2"; }
q() { psql -qtA -d "$1" -c "$2"; }
ok() { echo "PASS: $1"; }; bad() { echo "FAIL: $1"; fail=1; }
state() { VK_RELEASE_ENV=local VK_RELEASE_PROJECT_REF=local VK_RELEASE_DB_URL="postgresql://${PGUSER:-postgres}@localhost:${PGPORT:-5432}/$1" \
  PGHOST_SOCKET="${PGHOST:-}" node "$ROOT/scripts/vk-release/release-state.mjs" 2>/dev/null; }
prepare() { # $1=db $2=with_hotfix
  DBS+=("$1"); psql -q -d postgres -c "CREATE DATABASE $1"
  run "$1" "$ROOT/supabase/tests/security/_supabase_stub.sql" >/dev/null
  run "$1" "$ROOT/supabase/tests/security/_vault_stub.sql" >/dev/null
  q "$1" "CREATE SCHEMA IF NOT EXISTS supabase_migrations; CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations(version text PRIMARY KEY, statements text[], name text)" >/dev/null
  for m in 20260829_vedettmunka 20260903_vedett_karrier_foundation 20260903_vedett_karrier_sprint3 \
           20260903_vedett_karrier_sprint4 20260903_vedett_karrier_sprint5 20260903_vedett_karrier_sprint6; do
    run "$1" "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1; done
  run "$1" "$ROOT/supabase/tests/vedett_karrier_legacy_seed.sql" >/dev/null
  if [ "$2" = 1 ]; then
    for m in 20261211000000_vedettmunka_employers_status_guard 20261211000050_vedett_karrier_env_note_column_privacy \
             20261211000060_vedett_karrier_legacy_owner_write_requires_approval; do
      run "$1" "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1
      q "$1" "INSERT INTO supabase_migrations.schema_migrations(version,name) VALUES ('${m%%_*}','${m#*_}')" >/dev/null; done
  fi
}
gone() { [ -z "$(q "$1" "select to_regclass('public.vk_employers')")" ] && [ -z "$(q "$1" "select to_regclass('public.vk_settings')")" ] \
  && [ "$(q "$1" "select count(*) from vault.secrets where name ~ '^vk_legal_hmac_v'")" = 0 ] \
  && [ "$(q "$1" "select count(*) from supabase_migrations.schema_migrations where version >= '20261212'")" = 0 ]; }

D1="vk_stx_1_$$"; prepare "$D1" 1
[ "$(state "$D1")" = none ] && ok "preflight-állapot telepítés előtt: none" || bad "várt állapot: none ($(state "$D1"))"
if run "$D1" "$TX" >"$TMP/1.log" 2>&1; then ok "egy tranzakciós telepítés a hotfix után sikeres (beépített utóellenőrzéssel)"; else bad "telepítés hibázott: $(tail -3 "$TMP/1.log")"; fi
[ "$(q "$D1" "select count(*) from supabase_migrations.schema_migrations where version >= '20261211' and coalesce(name,'') <> ''")" = 9 ] \
  && ok "migrációs napló: 3 hotfix + 6 Karrier verzió, mind névvel" || bad "napló hiányos"
[ "$(q "$D1" "select count(*) from supabase_migrations.schema_migrations where version like '20261211%'")" = 3 ] && ok "a hotfix nem futott újra (nincs duplikált napló)" || bad "hotfix-napló eltér"
[ "$(q "$D1" "select count(*) from vault.secrets where name = 'vk_legal_hmac_v1'")" = 1 ] && ok "HMAC-kulcs létrejött (érték nem olvasva)" || bad "HMAC-kulcs hiányzik"
[ "$(q "$D1" "select count(*) from public.vk_settings where enabled")" = 0 ] && ok "funkciókapcsolók zárva" || bad "nyitott kapcsoló"
[ "$(q "$D1" "select status from vk_job_roles where id='13000000-0000-4000-8000-000000000013'")" = archived ] && ok "szintetikus régi munkakör archiválva (F1 átállás)" || bad "archiválás hiányzik"
[ "$(state "$D1")" = complete ] && ok "preflight-állapot telepítés után: complete (újraindításkor a DB-lépés kimarad)" || bad "várt állapot: complete"

D2="vk_stx_2_$$"; prepare "$D2" 0
if run "$D2" "$TX" >"$TMP/2.log" 2>&1; then bad "hotfix nélkül is lefutott"; else grep -q "precondition: security hotfix" "$TMP/2.log" && ok "hotfix nélkül az előfeltétel leállít" || bad "más hiba: $(tail -2 "$TMP/2.log")"; fi
gone "$D2" && ok "hotfix nélkül semmi nem maradt alkalmazva" || bad "részleges alkalmazás (D2)"

D3="vk_stx_3_$$"; prepare "$D3" 1
sed 's/^COMMIT;$/SELECT 1\/0; COMMIT;/' "$TX" > "$TMP/fail.sql"
if run "$D3" "$TMP/fail.sql" >/dev/null 2>&1; then bad "a hibás tranzakció lefutott"; else ok "hiba a tranzakció végén: leállt"; fi
gone "$D3" && ok "teljes visszagörgetés: F1–F5 objektum, napló és HMAC-kulcs sem maradt" || bad "köztes állapot maradt (D3)"
[ "$(state "$D3")" = none ] && ok "hiba után a preflight-állapot: none (biztonságosan újraindítható)" || bad "várt állapot: none (D3)"

D4="vk_stx_4_$$"; prepare "$D4" 1
awk '/^-- >>>>> beépített utóellenőrzés/{print "INSERT INTO public.vk_settings(key, enabled) VALUES (\x27personal_features_enabled\x27, true) ON CONFLICT (key) DO UPDATE SET enabled = true;"} {print}' "$TX" > "$TMP/open.sql"
if run "$D4" "$TMP/open.sql" >"$TMP/4.log" 2>&1; then bad "nyitott kapuval is lefutott"; else grep -q "funkciókapcsoló nyitva" "$TMP/4.log" && ok "nyitott funkciókapcsoló: az utóellenőrzés visszagörget" || bad "más hiba: $(tail -2 "$TMP/4.log")"; fi
gone "$D4" && ok "nyitott kapu után semmi nem maradt alkalmazva" || bad "részleges alkalmazás (D4)"

D5="vk_stx_5_$$"; prepare "$D5" 1
q "$D5" "INSERT INTO supabase_migrations.schema_migrations(version,name) VALUES ('20261213000000','kezi')" >/dev/null
[ "$(state "$D5")" = partial ] && ok "részleges állapot (egy Karrier-verzió kézzel) → preflight STOP (partial)" || bad "részleges állapot nem észlelt"

D6="vk_stx_6_$$"; prepare "$D6" 1
q "$D6" "SELECT vault.create_secret('meglevo','vk_legal_hmac_v1','')" >/dev/null
run "$D6" "$TX" >/dev/null 2>&1
[ "$(q "$D6" "select count(*) from vault.secrets where name ~ '^vk_legal_hmac_v' and secret = 'meglevo'")" = 1 ] \
  && [ "$(q "$D6" "select count(*) from vault.secrets where name ~ '^vk_legal_hmac_v'")" = 1 ] && ok "meglévő HMAC-kulcs nem íródik felül" || bad "HMAC-kulcs felülírva"
exit $fail
