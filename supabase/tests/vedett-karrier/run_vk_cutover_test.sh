#!/usr/bin/env bash
# Védett Karrier F1.2 – cutover, kaszkádvédelem, átmeneti rés és visszaállítás tesztje
# ELDOBHATÓ, HELYI Postgres-en. Használat:
#   PGHOST=/tmp PGPORT=55432 PGUSER=postgres supabase/tests/vedett-karrier/run_vk_cutover_test.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*|*pooler*) echo "Hosztolt adatbázis tiltott" >&2; exit 2;; esac
DBS=()
cleanup() { for d in "${DBS[@]}"; do psql -q -d postgres -c "DROP DATABASE IF EXISTS $d" >/dev/null; done; }
trap cleanup EXIT
prepare() {
  local db=$1; DBS+=("$db")
  psql -q -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE $db"
  run "$db" "$ROOT/supabase/tests/security/_supabase_stub.sql"
  for m in 20260829_vedettmunka 20260903_vedett_karrier_foundation 20260903_vedett_karrier_sprint3 \
           20260903_vedett_karrier_sprint4 20260903_vedett_karrier_sprint5 20260903_vedett_karrier_sprint6; do
    run "$db" "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1; done
  run "$db" "$ROOT/supabase/tests/vedett_karrier_legacy_seed.sql" >/dev/null
  psql -q -v ON_ERROR_STOP=1 -d "$db" -c "INSERT INTO auth.users(id) VALUES ('f0000000-0000-4000-8000-000000000006'); INSERT INTO public.vk_compatibility_results(user_id, career_profile_id, career_profile_version_hash, job_role_id, job_role_profile_version_hash) VALUES ('f0000000-0000-4000-8000-000000000006', gen_random_uuid(), 'h1', '13000000-0000-4000-8000-000000000013', 'h2')" >/dev/null
  for m in 20261211000000_vedettmunka_employers_status_guard 20261211000050_vedett_karrier_env_note_column_privacy 20261211000060_vedett_karrier_legacy_owner_write_requires_approval \
           20261212000000_vedett_karrier_vk_employers 20261212000100_vedett_karrier_env_note_privacy_vk_owner; do
    run "$db" "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1; done
}
run() { PGOPTIONS='-c search_path=public,extensions' psql -q -v ON_ERROR_STOP=1 -d "$1" "${@:3}" -f "$2"; }
phase() { run "$1" "$ROOT/supabase/tests/vedett_karrier_cutover_test.sql" -v phase="$2" 2>&1 | grep -E "PASS|FAIL|ERROR|DONE" | sed 's/.*NOTICE:  //'; }
cut() { run "$1" "$ROOT/supabase/migrations/20261212000200_vedett_karrier_vk_employers_cutover.sql" >/dev/null 2>&1 || run "$1" "$ROOT/supabase/migrations/20261212000200_vedett_karrier_vk_employers_cutover.sql"; }

A="vk_cutover_a_$$"; prepare "$A"
echo "== A: átmeneti állapot (csak additív)"; phase "$A" A
cut "$A"; cut "$A"   # idempotencia
echo "== B: cutover után";               phase "$A" B
C="vk_cutover_c_$$"; prepare "$C"; phase "$C" A >/dev/null; cut "$C"
run "$C" "$ROOT/supabase/deferred_migrations/ROLLBACK_20261212000200_vedett_karrier_vk_employers_cutover.sql" >/dev/null
echo "== C: visszaállítás után";         phase "$C" C
