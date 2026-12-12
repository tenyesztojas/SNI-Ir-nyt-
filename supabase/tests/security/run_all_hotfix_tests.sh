#!/usr/bin/env bash
# Biztonsági hotfix – összes regressziós teszt + együttes, kétszeri (idempotens) alkalmazás.
# ELDOBHATÓ, HELYI Postgres. Használat:
#   PGHOST=/tmp PGPORT=55432 PGUSER=postgres supabase/tests/security/run_all_hotfix_tests.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$DIR/../../.." && pwd)"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*|*pooler*) echo "Hosztolt adatbázis tiltott" >&2; exit 2;; esac
fail=0
for r in run_legacy_employer_guard_test.sh run_env_note_privacy_hotfix_test.sh run_legacy_write_approval_test.sh; do
  out="$("$DIR/$r" 2>&1)" || fail=1
  echo "$out"
  echo "$out" | grep -qE "FAIL|ERROR" && fail=1
done
db="hotfix_all_scratch_$$"
psql -q -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE $db"
trap "psql -q -d postgres -c 'DROP DATABASE IF EXISTS $db' >/dev/null" EXIT
run() { PGOPTIONS='-c search_path=public,extensions' psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$1"; }
run "$ROOT/supabase/tests/security/_supabase_stub.sql"
for m in 20260829_vedettmunka 20260903_vedett_karrier_foundation 20260903_vedett_karrier_sprint3 \
         20260903_vedett_karrier_sprint4 20260903_vedett_karrier_sprint5 20260903_vedett_karrier_sprint6; do
  run "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1; done
for pass in 1 2; do
  for m in 20261211000000_vedettmunka_employers_status_guard 20261211000050_vedett_karrier_env_note_column_privacy \
           20261211000060_vedett_karrier_legacy_owner_write_requires_approval; do
    run "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1 || { echo "FAIL: $m ($pass. alkalmazás)"; fail=1; }
  done
done
[ "$fail" = 0 ] && echo "PASS: a három hotfix-migráció együtt, kétszer is hibátlanul alkalmazható (idempotens)"
exit $fail
