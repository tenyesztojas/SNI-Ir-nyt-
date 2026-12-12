#!/usr/bin/env bash
# VK írás jóváhagyás nélkül (régi tulajdonmodell) – regressziós teszt ELDOBHATÓ, HELYI Postgres-en.
# 1) a javítás ELŐTT reprodukálja a hibát, 2) a javítás UTÁN igazolja a védelmet.
# Használat: PGHOST=/tmp PGPORT=55432 PGUSER=postgres supabase/tests/security/run_legacy_write_approval_test.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*|*pooler*) echo "Hosztolt adatbázis tiltott" >&2; exit 2;; esac
run_case() {
  local fixed=$1 db="vk_legacy_write_scratch_$$_$1"
  psql -q -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE $db"
  trap "psql -q -d postgres -c 'DROP DATABASE IF EXISTS $db' >/dev/null" RETURN
  local p="psql -q -v ON_ERROR_STOP=1 -d $db"
  PGOPTIONS='-c search_path=public,extensions' $p -f "$ROOT/supabase/tests/security/_supabase_stub.sql"
  for m in 20260829_vedettmunka 20260903_vedett_karrier_foundation 20260903_vedett_karrier_sprint3 \
           20260903_vedett_karrier_sprint4 20260903_vedett_karrier_sprint5 20260903_vedett_karrier_sprint6; do
    PGOPTIONS='-c search_path=public,extensions' $p -f "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1
  done
  if [ "$fixed" = 1 ]; then
    PGOPTIONS='-c search_path=public,extensions' $p -f "$ROOT/supabase/migrations/20261211000060_vedett_karrier_legacy_owner_write_requires_approval.sql" >/dev/null
  fi
  PGOPTIONS='-c search_path=public,extensions' $p -v fixed="$fixed" -f "$ROOT/supabase/tests/vedett_karrier_legacy_write_approval_test.sql" 2>&1 \
    | grep -E "PASS|FAIL|ERROR|ALL|REPRODUCED" | sed 's/.*NOTICE:  //'
}
echo "== Javítás előtt"; run_case 0
echo "== Javítás után";  run_case 1
