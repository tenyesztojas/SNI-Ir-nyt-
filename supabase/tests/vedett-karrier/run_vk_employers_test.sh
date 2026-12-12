#!/usr/bin/env bash
# Védett Karrier F1–F1.2 – jogosultsági SQL-tesztek ELDOBHATÓ, HELYI Postgres-adatbázison.
# A migrációk a Supabase-verziók szerinti sorrendben futnak; a régi adat a cutover előtt jön létre.
# Soha ne futtasd hosztolt Supabase-projekten. Használat:
#   PGHOST=/tmp PGPORT=55432 PGUSER=postgres supabase/tests/vedett-karrier/run_vk_employers_test.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
DB="vk_employers_scratch_$$"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*|*pooler*) echo "Hosztolt adatbázis tiltott" >&2; exit 2;; esac
psql -q -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE $DB"
trap 'psql -q -d postgres -c "DROP DATABASE IF EXISTS $DB" >/dev/null' EXIT
run() { PGOPTIONS='-c search_path=public,extensions' psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$1"; }
mig() { run "$ROOT/supabase/migrations/$1.sql" >/dev/null 2>&1 || { echo "Migráció hiba: $1" >&2; run "$ROOT/supabase/migrations/$1.sql"; }; }
run "$ROOT/supabase/tests/security/_supabase_stub.sql"
for m in 20260829_vedettmunka 20260903_vedett_karrier_foundation 20260903_vedett_karrier_sprint3 \
         20260903_vedett_karrier_sprint4 20260903_vedett_karrier_sprint5 20260903_vedett_karrier_sprint6; do mig "$m"; done
run "$ROOT/supabase/tests/vedett_karrier_legacy_seed.sql" >/dev/null
# Biztonsági hotfix → F1 additív (kétszer: idempotencia) → F1.1 → F1.2 (kétszer), verziósorrendben
for m in 20261211000000_vedettmunka_employers_status_guard 20261211000050_vedett_karrier_env_note_column_privacy 20261211000060_vedett_karrier_legacy_owner_write_requires_approval \
         20261212000000_vedett_karrier_vk_employers 20261212000000_vedett_karrier_vk_employers \
         20261212000100_vedett_karrier_env_note_privacy_vk_owner \
         20261212000200_vedett_karrier_vk_employers_cutover 20261212000200_vedett_karrier_vk_employers_cutover; do mig "$m"; done
run "$ROOT/supabase/tests/vedett_karrier_vk_employers_test.sql" 2>&1 | grep -E "PASS|FAIL|ERROR|ALL VK"
