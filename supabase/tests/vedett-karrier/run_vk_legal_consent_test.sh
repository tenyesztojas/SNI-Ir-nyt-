#!/usr/bin/env bash
# F5 jogi napló / hozzájárulási kapu – ELDOBHATÓ, HELYI Postgres: PGHOST=/tmp PGPORT=55432 PGUSER=postgres
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*|*pooler*) echo "Hosztolt adatbázis tiltott" >&2; exit 2;; esac
db="vk_legal_scratch_$$"; psql -q -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE $db"
trap "psql -q -d postgres -c 'DROP DATABASE IF EXISTS $db' >/dev/null" EXIT
P="psql -q -v ON_ERROR_STOP=1 -d $db"; export PGOPTIONS='-c search_path=public,extensions'
$P -f "$ROOT/supabase/tests/security/_supabase_stub.sql" >/dev/null
$P -f "$ROOT/supabase/tests/security/_vault_stub.sql" >/dev/null
for m in 20260829_vedettmunka 20260903_vedett_karrier_foundation 20260903_vedett_karrier_sprint3 20260903_vedett_karrier_sprint4 \
         20260903_vedett_karrier_sprint5 20260903_vedett_karrier_sprint6; do $P -f "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1; done
for m in 20261211000000_vedettmunka_employers_status_guard 20261211000050_vedett_karrier_env_note_column_privacy \
         20261211000060_vedett_karrier_legacy_owner_write_requires_approval; do $P -f "$ROOT/supabase/migrations/$m.sql" >/dev/null; done
$P -f "$ROOT/supabase/deploy/vedett_karrier_f1_atomic.sql" >/dev/null 2>&1
for m in 20261213000000_vedettmunka_legacy_access_lockdown 20261214000000_vedett_karrier_reference_provenance \
         20261215000000_vedett_karrier_legal_consent 20261215000000_vedett_karrier_legal_consent; do $P -f "$ROOT/supabase/migrations/$m.sql" >/dev/null 2>&1; done
$P -f "$ROOT/supabase/tests/vedett_karrier_legal_consent_test.sql" 2>&1 | grep -E "PASS|FAIL|ERROR" | sed 's/.*NOTICE:  //'
# Versenyhelyzet: írás a folyamatban lévő visszavonás alatt → a visszavonás után sem maradhat adat
C="'c3000000-0000-4000-8000-0000000000c3'"
$P -q -c "INSERT INTO auth.users(id) VALUES ($C)" >/dev/null
$P -q -c "INSERT INTO vk_settings(key, enabled) VALUES ('personal_features_enabled', true) ON CONFLICT (key) DO UPDATE SET enabled = true" >/dev/null
$P -q >/dev/null <<SQL
SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub', $C, false);
SELECT vk_record_legal_event('terms_accepted'); SELECT vk_record_legal_event('privacy_acknowledged');
SELECT vk_record_legal_event('age_18_confirmed'); SELECT vk_record_legal_event('personalization_consent_given');
SQL
( $P -q >/dev/null 2>&1 <<SQL
BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', $C, true);
SELECT vk_withdraw_personalization(); SELECT pg_sleep(3); COMMIT;
SQL
) & W=$!
sleep 1
if $P -q -c "SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub', $C, false); INSERT INTO user_skills(user_id, skill_id, proficiency) SELECT auth.uid(), id, 'basic' FROM skills LIMIT 1" >/dev/null 2>&1; then race=wrote; else race=denied; fi
wait $W
left=$($P -qAt -c "SELECT count(*) FROM user_skills WHERE user_id = $C")
if [ "$race" = denied ] && [ "$left" = 0 ]; then echo "PASS: versenyhelyzet: a visszavonás alatt indított írás elutasítva, nem maradt adat"; else echo "FAIL: versenyhelyzet ($race, maradt: $left)"; exit 1; fi
