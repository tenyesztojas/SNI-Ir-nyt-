#!/usr/bin/env bash
# Régi employers önjóváhagyás – regressziós teszt ELDOBHATÓ, HELYI Postgres-en.
# 1) a javítás ELŐTT reprodukálja a hibát, 2) a javítás UTÁN igazolja a védelmet.
# Használat: PGHOST=/tmp PGPORT=55432 PGUSER=postgres supabase/tests/security/run_legacy_employer_guard_test.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*|*pooler*) echo "Hosztolt adatbázis tiltott" >&2; exit 2;; esac
run_case() {
  local fixed=$1 db="vm_guard_scratch_$$_$1"
  psql -q -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE $db"
  trap "psql -q -d postgres -c 'DROP DATABASE IF EXISTS $db' >/dev/null" RETURN
  local p="psql -q -v ON_ERROR_STOP=1 -d $db"
  PGOPTIONS='-c search_path=public,extensions' $p -f "$ROOT/supabase/tests/security/_supabase_stub.sql"
  PGOPTIONS='-c search_path=public,extensions' $p -f "$ROOT/supabase/migrations/20260829_vedettmunka.sql" >/dev/null 2>&1
  if [ "$fixed" = 1 ]; then
    PGOPTIONS='-c search_path=public,extensions' $p -f "$ROOT/supabase/migrations/20261211000000_vedettmunka_employers_status_guard.sql"
  fi
  PGOPTIONS='-c search_path=public,extensions' $p -v fixed="$fixed" -f "$ROOT/supabase/tests/vedettmunka_employers_status_guard_test.sql" 2>&1 \
    | grep -E "PASS|FAIL|ERROR|ALL|REPRODUCED" | sed 's/.*NOTICE:  //'
}
echo "== Javítás előtt"; run_case 0
echo "== Javítás után";  run_case 1
