#!/usr/bin/env bash
# F2 – régi VédettMunka hozzáférés-lezárás: előtte reprodukál, utána zár, visszaállítás után nyit (hotfix marad).
# ELDOBHATÓ, HELYI Postgres: PGHOST=/tmp PGPORT=55432 PGUSER=postgres supabase/tests/security/run_legacy_lockdown_test.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*|*pooler*) echo "Hosztolt adatbázis tiltott" >&2; exit 2;; esac
db="vm_lockdown_scratch_$$"
psql -q -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE $db"
trap "psql -q -d postgres -c 'DROP DATABASE IF EXISTS $db' >/dev/null" EXIT
P="psql -q -v ON_ERROR_STOP=1 -d $db"; export PGOPTIONS='-c search_path=public,extensions'
$P -f "$ROOT/supabase/tests/security/_supabase_stub.sql" >/dev/null
for m in 20260829_vedettmunka 20260830_vedettmunka_legal 20260901_vm_attributes 20261211000000_vedettmunka_employers_status_guard; do
  $P -f "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1 || $P -f "$ROOT/supabase/migrations/$m.sql" >/dev/null
done
$P -c "INSERT INTO auth.users(id) VALUES ('11111111-1111-4111-8111-111111111111');
       INSERT INTO public.employers(user_id, company_name, address, contact_name, contact_email) VALUES ('11111111-1111-4111-8111-111111111111','Szintetikus régi Kft','Teszt utca 1','Teszt','legacy@example.test')" >/dev/null
t() { PGOPTIONS="$PGOPTIONS -c t.phase=$1" $P -f "$ROOT/supabase/tests/vedettmunka_legacy_lockdown_test.sql" 2>&1 | grep -E "PASS|FAIL|ERROR|REPRODUCED" | sed 's/.*NOTICE:  //'; }
echo "== Lezárás előtt"; t before
$P -f "$ROOT/supabase/migrations/20261213000000_vedettmunka_legacy_access_lockdown.sql" >/dev/null
$P -f "$ROOT/supabase/migrations/20261213000000_vedettmunka_legacy_access_lockdown.sql" >/dev/null   # idempotens
echo "== Lezárás után"; t after
$P -f "$ROOT/supabase/deferred_migrations/ROLLBACK_20261213000000_vedettmunka_legacy_access_lockdown.sql" >/dev/null
echo "== Visszaállítás után"; t rollback
