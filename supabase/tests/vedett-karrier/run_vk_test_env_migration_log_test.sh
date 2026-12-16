#!/usr/bin/env bash
# Tesztkörnyezet – Supabase migrációs napló (supabase_migrations.schema_migrations) az apply-db.mjs-ben, eldobható HELYI Postgresen.
# Pozitív: a napló a hosztolttal azonos szerkezetben létrejön; csak a ténylegesen alkalmazott, 14 jegyű verziójú migrációk
#          kerülnek bele (statements + name); ismételt futás idempotens; a preflight a naplót 42P01 nélkül olvassa.
# Negatív: napló nélkül a preflight FAIL (log.table, log.hotfix) – nem 42P01-es összeomlás és nem PASS;
#          sikertelen migráció → se séma, se naplóbejegyzés, se vk_test_env.applied sor (egy tranzakció).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
case "${PGHOST:-}" in *supabase.co*|*supabase.com*|*pooler*) echo "Hosztolt adatbázis tiltott" >&2; exit 2;; esac
D=vkscratch_mlog_$$; N=vkscratch_nolog_$$; fail=0
q() { psql -qtA -d "$1" -c "$2"; }
ok() { echo "PASS: $1"; }; bad() { echo "FAIL: $1"; fail=1; }
cleanup() { for d in $D $N; do psql -q -d postgres -c "DROP DATABASE IF EXISTS $d" >/dev/null; done; }
trap cleanup EXIT
url() { echo "postgresql://${PGUSER:-postgres}@localhost:${PGPORT:-5432}/$1"; }
apply() { VK_TEST_DB_URL="$(url $D)?host=${PGHOST:-/tmp}" node "$ROOT/scripts/vk-test-env/apply-db.mjs" --apply --local-scratch --stop-before=fixture-legacy >/tmp/vk_mlog_$$.log 2>&1; }
pre() { VK_RELEASE_ENV=local VK_RELEASE_PROJECT_REF=local VK_RELEASE_DB_URL="$(url $1)" PGHOST_SOCKET="${PGHOST:-/tmp}" \
  node "$ROOT/scripts/vk-release/preflight-readonly.mjs" --phase=pre --out="/tmp/vk_mlog_pre_$$.json" >/dev/null 2>/tmp/vk_mlog_pre_$$.err; echo $?; }
for d in $D $N; do psql -q -d postgres -c "CREATE DATABASE $d"
  for s in _supabase_stub _vault_stub; do PGOPTIONS='-c client_min_messages=warning' psql -q -v ON_ERROR_STOP=1 -d $d -f "$ROOT/supabase/tests/security/$s.sql" >/dev/null; done; done

# Negatív 1: napló nélküli adatbázis → preflight FAIL, nem 42P01
rc=$(pre $N)
grep -q 42P01 /tmp/vk_mlog_pre_$$.err && bad "preflight 42P01-gyel összeomlik napló nélkül" || true
[ "$rc" = 1 ] && node -e 'const r=require(process.argv[1]);const c=id=>r.checks.find(x=>x.id===id)?.status;process.exit(r.result==="FAIL"&&c("log.table")==="FAIL"&&c("log.hotfix")==="FAIL"?0:1)' "/tmp/vk_mlog_pre_$$.json" \
  && ok "napló nélkül: preflight FAIL (log.table, log.hotfix), nincs 42P01" || bad "napló nélküli preflight eredménye eltér (rc=$rc)"

# Negatív 2: a hotfix utolsó migrációja hibára fut → semmi nem marad utána
q $D "CREATE FUNCTION public.vk_t_block() RETURNS event_trigger LANGUAGE plpgsql AS \$\$BEGIN
  IF current_query() LIKE '%' || 'Karrier írás jóváhagyás nélkül' || '%' THEN RAISE EXCEPTION 'injektalt hiba'; END IF; END\$\$;
  CREATE EVENT TRIGGER vk_t_block ON ddl_command_end EXECUTE FUNCTION public.vk_t_block();" >/dev/null
apply && bad "a hibainjektált futás sikeresnek jelentette magát" || true
[ "$(q $D "select count(*) from supabase_migrations.schema_migrations where version='20261211000060'")" = 0 ] \
  && [ "$(q $D "select count(*) from vk_test_env.applied where step_id='hotfix-legacy-write'")" = 0 ] \
  && [ "$(q $D "select count(*) from supabase_migrations.schema_migrations where version in ('20261211000000','20261211000050')")" = 2 ] \
  && ok "sikertelen migráció: nincs naplósor és nincs applied sor (visszagörgetve); a korábbiak megmaradtak" || bad "hibás migráció után napló-inkonzisztencia"
q $D "DROP EVENT TRIGGER vk_t_block; DROP FUNCTION public.vk_t_block()" >/dev/null

# Pozitív: folytatás, ismételt futás, tartalom
apply && apply && ok "folytatás és ismételt futás sikeres (idempotens)" || { bad "apply-db sikertelen"; tail -5 /tmp/vk_mlog_$$.log; }
[ "$(q $D "select string_agg(version||':'||name, ',' order by version) from supabase_migrations.schema_migrations")" = \
  "20261211000000:vedettmunka_employers_status_guard,20261211000050:vedett_karrier_env_note_column_privacy,20261211000060:vedett_karrier_legacy_owner_write_requires_approval" ] \
  && ok "a napló pontosan a 3 ténylegesen alkalmazott hotfix-migrációt tartalmazza (a 20260903-as, nem egyedi verziók nem)" || bad "napló tartalma eltér: $(q $D "select string_agg(version, ',') from supabase_migrations.schema_migrations")"
[ "$(q $D "select count(*) from supabase_migrations.schema_migrations where statements is null or array_length(statements,1) <> 1 or statements[1] = ''")" = 0 ] \
  && ok "minden naplósor tartalmazza az alkalmazott SQL-t (statements)" || bad "statements hiányzik"
rc=$(pre $D)
grep -q 42P01 /tmp/vk_mlog_pre_$$.err && bad "preflight 42P01" || true
node -e 'const r=require(process.argv[1]);const c=id=>r.checks.find(x=>x.id===id)?.status;process.exit(c("log.table")==="PASS"&&c("log.hotfix")==="PASS"&&r.state==="none"?0:1)' "/tmp/vk_mlog_pre_$$.json" \
  && ok "preflight: log.table és log.hotfix PASS, állapot none (rc=$rc; a verziókapuk helyi PG16-on nem relevánsak)" || bad "preflight naplóellenőrzés eltér (rc=$rc)"
rm -f /tmp/vk_mlog_*$$*
[ $fail = 0 ] && echo "EREDMÉNY: PASS" || { echo "EREDMÉNY: FAIL"; exit 1; }
