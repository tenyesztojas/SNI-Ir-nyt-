#!/usr/bin/env bash
# Védett Karrier F1 – atomi telepítő tesztje ELDOBHATÓ, HELYI Postgres-en.
#  1. hotfix után sikeres atomi telepítés + a teljes jogosultsági csomag (93 ellenőrzés)
#  2. hotfix nélkül: az előfeltétel-ellenőrzés leállít, semmi nem marad alkalmazva
#  3. hiba a tranzakció végén: teljes visszagörgetés (nincs köztes állapot)
#  4. kétszeri alkalmazás: idempotens
# Használat: PGHOST=/tmp PGPORT=55432 PGUSER=postgres supabase/tests/vedett-karrier/run_vk_atomic_deploy_test.sh
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*|*pooler*) echo "Hosztolt adatbázis tiltott" >&2; exit 2;; esac
ATOMIC="$ROOT/supabase/deploy/vedett_karrier_f1_atomic.sql"
node "$ROOT/scripts/vk/build-f1-atomic-deploy.mjs" --check || exit 1
DBS=(); fail=0
cleanup() { for d in "${DBS[@]}"; do psql -q -d postgres -c "DROP DATABASE IF EXISTS $d" >/dev/null; done; }
trap cleanup EXIT
run() { PGOPTIONS='-c search_path=public,extensions -c client_min_messages=warning' psql -q -v ON_ERROR_STOP=1 -d "$1" -f "$2"; }
q() { psql -qtA -d "$1" -c "$2"; }
ok() { echo "PASS: $1"; }; bad() { echo "FAIL: $1"; fail=1; }
prepare() { # $1=db $2=with_hotfix
  DBS+=("$1"); psql -q -d postgres -c "CREATE DATABASE $1"
  run "$1" "$ROOT/supabase/tests/security/_supabase_stub.sql" >/dev/null
  for m in 20260829_vedettmunka 20260903_vedett_karrier_foundation 20260903_vedett_karrier_sprint3 \
           20260903_vedett_karrier_sprint4 20260903_vedett_karrier_sprint5 20260903_vedett_karrier_sprint6; do
    run "$1" "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1; done
  run "$1" "$ROOT/supabase/tests/vedett_karrier_legacy_seed.sql" >/dev/null
  if [ "$2" = 1 ]; then
    for m in 20261211000000_vedettmunka_employers_status_guard 20261211000050_vedett_karrier_env_note_column_privacy \
             20261211000060_vedett_karrier_legacy_owner_write_requires_approval; do
      run "$1" "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1; done
  fi
}
# 1 + 4
D1="vk_atomic_1_$$"; prepare "$D1" 1
if run "$D1" "$ATOMIC" >/dev/null 2>&1; then ok "atomi telepítés a hotfix után sikeres"; else bad "atomi telepítés hibázott"; fi
[ "$(q "$D1" "select status from vk_job_roles where id='13000000-0000-4000-8000-000000000013'")" = archived ] && ok "a régi munkakör archiválva" || bad "archiválás hiányzik"
if run "$D1" "$ATOMIC" >/dev/null 2>&1; then ok "ismételt atomi telepítés is hibátlan (idempotens)"; else bad "ismételt telepítés hibázott"; fi
out="$(PGOPTIONS='-c search_path=public,extensions' psql -q -v ON_ERROR_STOP=1 -d "$D1" -f "$ROOT/supabase/tests/vedett_karrier_vk_employers_test.sql" 2>&1)"
n=$(echo "$out" | grep -c "NOTICE:  PASS"); echo "$out" | grep -q "ALL VK EMPLOYER AUTHORIZATION TESTS PASSED" && ok "teljes jogosultsági csomag az atomi telepítés után: $n ellenőrzés" || { bad "jogosultsági csomag"; echo "$out" | grep -E "FAIL|ERROR" | head -3; }
# 2
D2="vk_atomic_2_$$"; prepare "$D2" 0
if run "$D2" "$ATOMIC" >/tmp/atomic2.log 2>&1; then bad "hotfix nélkül is lefutott"; else grep -q "precondition: security hotfix" /tmp/atomic2.log && ok "hotfix nélkül az előfeltétel leállít" || bad "váratlan hiba: $(grep ERROR /tmp/atomic2.log | head -1)"; fi
[ -z "$(q "$D2" "select to_regclass('public.vk_employers')")" ] && ok "hotfix nélkül semmi nem maradt alkalmazva" || bad "részleges alkalmazás"
# 3
D3="vk_atomic_3_$$"; prepare "$D3" 1
sed 's/^COMMIT;$/SELECT 1\/0; COMMIT;/' "$ATOMIC" > /tmp/atomic_fail.sql
if run "$D3" /tmp/atomic_fail.sql >/dev/null 2>&1; then bad "a hibás tranzakció lefutott"; else ok "hiba a tranzakció végén: a telepítő leállt"; fi
[ -z "$(q "$D3" "select to_regclass('public.vk_employers')")" ] && ok "teljes visszagörgetés: vk_employers nem jött létre" || bad "köztes állapot maradt"
[ "$(q "$D3" "select status from vk_job_roles where id='13000000-0000-4000-8000-000000000013'")" = active ] && ok "teljes visszagörgetés: a régi sor érintetlen" || bad "a régi sor megváltozott"
[ "$(q "$D3" "select count(*) from pg_policies where policyname='vk_job_roles: employer_write_own'")" = 1 ] && ok "teljes visszagörgetés: a régi policyk érintetlenek" || bad "policy-változás maradt"
exit $fail
