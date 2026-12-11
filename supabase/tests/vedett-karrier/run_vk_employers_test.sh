#!/usr/bin/env bash
# Védett Karrier F1 – jogosultsági SQL-tesztek ELDOBHATÓ, HELYI Postgres-adatbázison.
# Soha ne futtasd hosztolt Supabase-projekten. Használat:
#   PGHOST=/tmp PGPORT=55432 PGUSER=postgres supabase/tests/vedett-karrier/run_vk_employers_test.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
DB="vk_employers_scratch_$$"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*) echo "Hosztolt adatbázis tiltott" >&2; exit 2;; esac
psql -q -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE $DB"
trap 'psql -q -d postgres -c "DROP DATABASE IF EXISTS $DB" >/dev/null' EXIT
run() { PGOPTIONS='-c search_path=public,extensions' psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$1"; }
run "$ROOT/supabase/tests/security/_supabase_stub.sql"
for m in 20260829_vedettmunka 20260903_vedett_karrier_foundation 20260903_vedett_karrier_sprint3 \
         20260903_vedett_karrier_sprint4 20260903_vedett_karrier_sprint5 20260903_vedett_karrier_sprint6 \
         20261210000000_vedett_karrier_vk_employers 20261210000000_vedett_karrier_vk_employers \
         20261211000000_vedettmunka_employers_status_guard 20261211000100_vedett_karrier_env_note_privacy; do
  run "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1 || { echo "Migráció hiba: $m" >&2; run "$ROOT/supabase/migrations/$m.sql"; }
done
run "$ROOT/supabase/tests/vedett_karrier_vk_employers_test.sql" 2>&1 | grep -E "PASS|FAIL|ERROR|ALL VK"
