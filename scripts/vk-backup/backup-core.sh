#!/usr/bin/env bash
# Védett Karrier – hotfix-visszaállítási mentés magja (a backup-and-restore-test.ps1 hívja, konténerben fut).
# Hatókör: a HOTFIX visszaállításához szükséges sémák (public + supabase_migrations) + a public->auth.users FK-khoz
# szükséges legkisebb adatkör (csak a hivatkozott auth.users azonosítók). NEM teljes Supabase katasztrófa-helyreállítás.
# Lépések: dump (pg-image, csak olvasó TLS, EGY konzisztens snapshot) -> encrypt (openssl-image, --network none) ->
#          [kötet törölve] -> decrypt (openssl-image, --network none) -> restore (pg-image, --network none).
set -Eeuo pipefail
umask 077
fail() { echo "STOP: $*" >&2; exit 1; }
isolated() { [ -z "$(ls /sys/class/net | grep -v '^lo$')" ] || fail "a konténer nem izolált (van hálózati interfész)"; }
trap 'rm -f /tmp/k.*' EXIT
W=/work   # docker-kötet a titkosítatlan adatnak; a wrapper minden ágon törli

keys() {  # jelmondatból két független kulcs (titkosítás / MAC), PBKDF2-vel, sóval
  local salt=$1
  ENC_K=$(openssl kdf -keylen 32 -kdfopt digest:SHA256 -kdfopt pass:"$VK_P" -kdfopt salt:"enc-$salt" -kdfopt iter:300000 PBKDF2 | tr -d ':')
  MAC_K=$(openssl kdf -keylen 32 -kdfopt digest:SHA256 -kdfopt pass:"$VK_P" -kdfopt salt:"mac-$salt" -kdfopt iter:300000 PBKDF2 | tr -d ':')
}

# Egysoros JSON manifest: sorok, RLS, tulajdonosok, ACL-ek, policyk, függvények (SECURITY DEFINER, search_path, tulajdonos,
# EXECUTE-jog), triggerek, GRANT-ok, érvényesített FK-k, migrációk, hotfix-célobjektumok. Személyes adat nincs benne.
MANIFEST_SQL=$(cat <<'SQL'
select jsonb_build_object('manifest_version', 2,
 'tables', (select jsonb_object_agg(n.nspname||'.'||c.relname, jsonb_build_object('rls', c.relrowsecurity, 'owner', pg_get_userbyid(c.relowner),
            'acl', coalesce(c.relacl::text,''),
            'rows', (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint))
            from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in ('public','supabase_migrations')),
 'policies', (select jsonb_agg(x order by x) from (select n.nspname||'.'||c.relname||'|'||p.polname||'|cmd='||p.polcmd::text||'|permissive='||p.polpermissive
            ||'|roles='||coalesce((select string_agg(case when r=0 then 'public' else pg_get_userbyid(r)::text end, ',' order by (case when r=0 then 'public' else pg_get_userbyid(r)::text end) COLLATE "C") from unnest(p.polroles) r),'')
            ||'|using='||md5(coalesce(pg_get_expr(p.polqual, p.polrelid),'<null>'))||'|check='||md5(coalesce(pg_get_expr(p.polwithcheck, p.polrelid),'<null>')) as x
            from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public') s),
 'functions', (select jsonb_agg(x order by x) from (select p.proname||'('||pg_get_function_identity_arguments(p.oid)||')|secdef='||p.prosecdef||'|owner='||pg_get_userbyid(p.proowner)
            ||'|cfg='||coalesce(array_to_string(p.proconfig,';'),'')||'|acl='||coalesce(p.proacl::text,'')||'|'||md5(p.prosrc) as x
            from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public') s),
 'triggers', (select jsonb_agg(x order by x) from (select c.relname||'|'||t.tgname||'|'||t.tgenabled::text as x from pg_trigger t join pg_class c on c.oid=t.tgrelid
            join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal) s),
 'grants', (select jsonb_agg(x order by x) from (select table_name||'|'||grantee||'|'||privilege_type as x from information_schema.role_table_grants
            where table_schema='public' and grantee in ('anon','authenticated','service_role')) s),
 'fks', (select jsonb_agg(x order by x) from (select sn.nspname||'.'||sc.relname||'|'||k.conname||'|ref='||tn.nspname||'.'||tc.relname
            ||'|cols='||(select string_agg(a.attname::text, ',' order by o) from unnest(k.conkey) with ordinality u(n,o) join pg_attribute a on a.attrelid=k.conrelid and a.attnum=u.n)
            ||'|refcols='||(select string_agg(a.attname::text, ',' order by o) from unnest(k.confkey) with ordinality u(n,o) join pg_attribute a on a.attrelid=k.confrelid and a.attnum=u.n)
            ||'|upd='||k.confupdtype::text||'|del='||k.confdeltype::text||'|match='||k.confmatchtype::text||'|deferrable='||k.condeferrable||'|validated='||k.convalidated as x
            from pg_constraint k join pg_class sc on sc.oid=k.conrelid join pg_namespace sn on sn.oid=sc.relnamespace
            join pg_class tc on tc.oid=k.confrelid join pg_namespace tn on tn.oid=tc.relnamespace where k.contype='f' and k.connamespace='public'::regnamespace) s),
 'migrations', (select jsonb_agg(version order by version) from supabase_migrations.schema_migrations),
 'hotfix_targets', jsonb_build_object(
    'employers', to_regclass('public.employers') is not null,
    'write_policies', (select count(*) from pg_policies where policyname in ('vk_employer_workplaces: employer_write_own','vk_job_roles: employer_write_own',
                       'job_role_env_values: employer_write_own','vk_opp_employer_own_insert','vk_opp_employer_own_update')),
    'is_admin', (select count(*) from pg_proc where proname='is_admin')))
SQL
)
LEGACY_MANIFEST_SQL=$(cat <<'SQL'
select jsonb_build_object(
 'tables', (select jsonb_object_agg(n.nspname||'.'||c.relname, jsonb_build_object('rls', c.relrowsecurity, 'owner', pg_get_userbyid(c.relowner),
            'acl', coalesce(c.relacl::text,''),
            'rows', (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint))
            from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in ('public','supabase_migrations')),
 'policies', (select jsonb_agg(x order by x) from (select schemaname||'.'||tablename||'|'||policyname||'|'||cmd||'|'||permissive||'|'||array_to_string(roles,',')||'|'||md5(coalesce(qual,'')||coalesce(with_check,'')) as x
            from pg_policies where schemaname='public') s),
 'functions', (select jsonb_agg(x order by x) from (select p.proname||'('||pg_get_function_identity_arguments(p.oid)||')|secdef='||p.prosecdef||'|owner='||pg_get_userbyid(p.proowner)
            ||'|cfg='||coalesce(array_to_string(p.proconfig,';'),'')||'|acl='||coalesce(p.proacl::text,'')||'|'||md5(p.prosrc) as x
            from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public') s),
 'triggers', (select jsonb_agg(x order by x) from (select c.relname||'|'||t.tgname||'|'||t.tgenabled::text as x from pg_trigger t join pg_class c on c.oid=t.tgrelid
            join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal) s),
 'grants', (select jsonb_agg(x order by x) from (select table_name||'|'||grantee||'|'||privilege_type as x from information_schema.role_table_grants
            where table_schema='public' and grantee in ('anon','authenticated','service_role')) s),
 'fks', (select jsonb_agg(x order by x) from (select conrelid::regclass::text||'|'||conname||'|'||confrelid::regclass::text||'|validated='||convalidated as x
            from pg_constraint where contype='f' and connamespace='public'::regnamespace) s),
 'migrations', (select jsonb_agg(version order by version) from supabase_migrations.schema_migrations),
 'hotfix_targets', jsonb_build_object(
    'employers', to_regclass('public.employers') is not null,
    'write_policies', (select count(*) from pg_policies where policyname in ('vk_employer_workplaces: employer_write_own','vk_job_roles: employer_write_own',
                       'job_role_env_values: employer_write_own','vk_opp_employer_own_insert','vk_opp_employer_own_update')),
    'is_admin', (select count(*) from pg_proc where proname='is_admin')))
SQL
)
# Kifejezés-deparse (pg_get_expr, regclass, típusnevek) a search_path-tól függ: rögzített pg_catalog útvonalon,
# SAVEPOINT-on belül számoljuk, utána ROLLBACK TO SAVEPOINT visszaállítja az eredeti beállítást.
pinned() { printf 'savepoint vkm; set local search_path = pg_catalog; %s; rollback to savepoint vkm; release savepoint vkm;\n' "$(echo "$1" | tr '\n' ' ')"; }
# A public táblák auth.users-ra mutató FK-oszlopainak összes nem NULL értéke (csak azonosító), ugyanabban a snapshotban.
AUTHIDS_SQL=$(cat <<'SQL'
with q as (select string_agg(format('select %I::text id from %s where %I is not null', a.attname, c.conrelid::regclass::text, a.attname), ' union ') s
  from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
  where c.contype='f' and c.connamespace='public'::regnamespace and c.confrelid='auth.users'::regclass)
select coalesce((select string_agg(x::text, ',' order by x::text) from q, unnest(xpath('/table/row/id/text()', query_to_xml(q.s, false, false, ''))) x), '');
SQL
)

verify_manifest() {
  { echo "begin; set local search_path = pg_catalog;"; echo "$MANIFEST_SQL" | tr '\n' ' '; echo "; rollback;"; } \
    | psql -X -q -At -v ON_ERROR_STOP=1 > "/out/$VK_F.restored.json" || fail "manifest (visszaállított)"
  cmp -s "/out/$VK_F.manifest.json" "/out/$VK_F.restored.json" || fail "a mentett és a visszaállított objektumok/tulajdonosok/jogok/FK-k/policyk/sorok eltérnek (manifest)"
}
legacy_verify() {   # korábbi (v1) manifestű mentés: a forrás szerepkör search_path-jával deparse-olva bájtazonosnak kell lennie
  [ -n "${VK_LEGACY_SP:-}" ] || fail "VK_LEGACY_SP (a forrás szerepkör search_path-ja) kötelező"
  [[ "$VK_LEGACY_SP" =~ ^[a-z_\"\$,\ ]+$ ]] || fail "érvénytelen VK_LEGACY_SP"
  grep -q '"manifest_version"' "/out/$VK_F.manifest.json" && fail "ez nem v1 manifest"
  { echo "begin; set local search_path = $VK_LEGACY_SP;"; echo "$LEGACY_MANIFEST_SQL" | tr '\n' ' '; echo "; rollback;"; } \
    | psql -X -q -At -v ON_ERROR_STOP=1 > "/out/$VK_F.restored.json" || fail "v1 manifest (visszaállított)"
  cmp -s "/out/$VK_F.manifest.json" "/out/$VK_F.restored.json" || fail "v1 manifest eltér (search_path: $VK_LEGACY_SP) – új production mentés szükséges"
  echo "OK legacy-verify (v1, search_path: $VK_LEGACY_SP)"
}
case "${1:-}" in
dump)
  [ -n "${VK_U:-}" ] || fail "hiányzó VK_U"
  if [ "${VK_SELFTEST:-}" = 1 ]; then export PGSSLMODE=disable; else export PGSSLMODE=verify-full PGSSLROOTCERT=/ca/root.crt; fi
  export PGAPPNAME=vk-backup-readonly PGOPTIONS='-c default_transaction_read_only=on'
  if [ "${VK_SELFTEST:-}" = 1 ]; then q="select 'true|'||(to_regclass('public.employers') is not null)::text||'|1'"
  else q="select (select ssl from pg_stat_ssl where pid=pg_backend_pid())::text||'|'||(to_regclass('public.employers') is not null)::text||'|'||(select count(*) from pg_policies where policyname='vk_job_roles: employer_write_own')"; fi
  chk=$(psql "$VK_U" -X -At -v ON_ERROR_STOP=1 -c "$q") || fail "kapcsolat/TLS"
  [ "$chk" = "true|true|1" ] || fail "nem a várt production séma vagy nincs TLS ($chk)"
  # Konzisztens snapshot: egy REPEATABLE READ READ ONLY tranzakció exportálja; a manifest, az auth-azonosítók és a pg_dump ugyanazt látja.
  coproc H { psql "$VK_U" -X -q -At -v ON_ERROR_STOP=1 2>&1; }
  echo "begin isolation level repeatable read read only; select pg_export_snapshot();" >&"${H[1]}"
  read -r -t 60 SNAP <&"${H[0]}" || fail "snapshot (tranzakciós pooler nem támogatott: közvetlen vagy 5432-es session kapcsolat kell)"
  [[ "$SNAP" =~ ^[0-9A-F]+-[0-9A-F]+-[0-9]+$ ]] || fail "snapshot: $SNAP"
  if [ "${VK_SELFTEST_WRITE:-}" = 1 ]; then   # öntesztben: párhuzamos írás a snapshot után – nem kerülhet a mentésbe
    PGOPTIONS='' psql "$VK_U" -X -q -v ON_ERROR_STOP=1 -c "insert into public.employers(status) values ('concurrent')" || fail "önteszt-írás"; fi
  echo "show search_path;" >&"${H[1]}"; read -r -t 30 SP0 <&"${H[0]}" || fail "search_path"
  pinned "$MANIFEST_SQL" >&"${H[1]}"
  read -r -t 300 MAN <&"${H[0]}" || fail "manifest"; [[ "$MAN" == \{* ]] || fail "manifest: $MAN"
  printf '%s\n' "$MAN" > $W/manifest.json
  echo "show search_path;" >&"${H[1]}"; read -r -t 30 SP1 <&"${H[0]}" || fail "search_path"
  [ "$SP0" = "$SP1" ] || fail "a manifest mellékhatásként módosította a search_path-t ($SP0 -> $SP1)"
  printf '%s\n' "$(echo "$AUTHIDS_SQL" | tr '\n' ' ')" >&"${H[1]}"
  read -r -t 300 IDS <&"${H[0]}" || fail "auth-azonosítók"; [[ "$IDS" =~ ^[0-9a-f,-]*$ ]] || fail "auth-azonosítók: $IDS"
  printf '%s\n' "$IDS" | tr ',' '\n' | sed '/^$/d' > $W/auth_ids.txt
  pg_dump "$VK_U" -Fc -n public -n supabase_migrations --snapshot="$SNAP" -f $W/db.dump || fail "pg_dump"
  echo "commit;" >&"${H[1]}"; exec {H[1]}>&-; wait "$H_PID" || fail "snapshot-tranzakció lezárása"
  pg_restore -l $W/db.dump > /dev/null || fail "a dump nem olvasható"
  echo "OK dump (snapshot $SNAP, auth-azonosító: $(wc -l < $W/auth_ids.txt))" ;;
encrypt)
  isolated
  [ -n "${VK_P:-}" ] && [ -n "${VK_F:-}" ] || fail "hiányzó környezet"
  [ -s $W/db.dump ] && [ -s $W/manifest.json ] && [ -f $W/auth_ids.txt ] || fail "nincs dump"
  tar -C $W -cf /tmp/k.tar db.dump auth_ids.txt || fail "csomagolás"
  salt=$(openssl rand -hex 16); iv=$(openssl rand -hex 16); keys "$salt"
  openssl enc -aes-256-cbc -K "$ENC_K" -iv "$iv" -in /tmp/k.tar -out /tmp/k.ct || fail "titkosítás"
  { printf 'VKBK2\n%s\n%s\n' "$salt" "$iv"; cat /tmp/k.ct; } > "/out/$VK_F.enc" || fail "írás"
  openssl dgst -sha256 -mac HMAC -macopt hexkey:"$MAC_K" -r "/out/$VK_F.enc" | cut -d' ' -f1 > "/out/$VK_F.enc.hmac" || fail "MAC"
  sha256sum /tmp/k.tar | cut -d' ' -f1 > "/out/$VK_F.sha256"; cp $W/manifest.json "/out/$VK_F.manifest.json"
  echo "OK encrypt" ;;
decrypt)
  isolated
  [ -n "${VK_P:-}" ] && [ -n "${VK_F:-}" ] || fail "hiányzó környezet"
  f="/out/$VK_F.enc"; [ "$(head -1 "$f")" = VKBK2 ] || fail "ismeretlen formátum"
  salt=$(sed -n 2p "$f"); iv=$(sed -n 3p "$f"); keys "$salt"
  mac=$(openssl dgst -sha256 -mac HMAC -macopt hexkey:"$MAC_K" -r "$f" | cut -d' ' -f1)
  [ -n "$mac" ] && [ "$mac" = "$(cat "/out/$VK_F.enc.hmac")" ] || fail "integritás (HMAC): sérült fájl vagy rossz jelmondat"
  tail -n +4 "$f" | openssl enc -d -aes-256-cbc -K "$ENC_K" -iv "$iv" -out /tmp/k.tar || fail "visszafejtés"
  [ "$(sha256sum /tmp/k.tar | cut -d' ' -f1)" = "$(cat "/out/$VK_F.sha256")" ] || fail "visszafejtett csomag ellenőrző összege eltér"
  tar -C $W -xf /tmp/k.tar || fail "kicsomagolás"
  echo "OK decrypt" ;;
restore)
  isolated
  [ -n "${VK_F:-}" ] || fail "hiányzó környezet"
  export PGHOST=localhost PGUSER=supabase_admin PGDATABASE=postgres
  for i in $(seq 1 90); do pg_isready -q && psql -X -Atc 'select 1' >/dev/null 2>&1 && break; sleep 2; done
  psql -X -Atc 'select 1' >/dev/null || fail "a helyi visszaállítási adatbázis nem indult"
  # friss, izolált célpéldány: a gyári public sémát a mentett változat váltja fel; az FK-khoz csak azonosító-csonkok kerülnek auth.users-be
  psql -X -q -v ON_ERROR_STOP=1 -c 'drop schema public cascade' || fail "célséma előkészítése"
  n=$(wc -l < $W/auth_ids.txt)
  if [ "$n" -gt 0 ]; then
    grep -qvE '^[0-9a-f-]{36}$' $W/auth_ids.txt && fail "érvénytelen azonosító"
    echo "insert into auth.users(id) select unnest(string_to_array(:'ids', ','))::uuid on conflict do nothing;" \
      | psql -X -q -v ON_ERROR_STOP=1 -v ids="$(paste -sd, $W/auth_ids.txt)" || fail "auth.users azonosító-csonkok"
  fi
  L="/out/$VK_F.restore.log"
  pg_restore --exit-on-error -d postgres $W/db.dump 2> "$L" || { tail -5 "$L" >&2; fail "pg_restore (napló: $VK_F.restore.log)"; }
  ! grep -qiE 'error|errors ignored|warning' "$L" || fail "a visszaállítási napló hibát/figyelmeztetést tartalmaz"
  if grep -q '"manifest_version"' "/out/$VK_F.manifest.json"; then verify_manifest; else legacy_verify; fi
  [ "$(psql -X -At -c "select count(*) from pg_constraint where contype='f' and connamespace='public'::regnamespace and not convalidated")" = 0 ] || fail "nem érvényesített FK"
  echo "OK restore (auth-csonk: $n)" ;;
verify)   # visszaállított példány újraellenőrzése (negatív tesztekhez is)
  isolated; export PGHOST=localhost PGUSER=supabase_admin PGDATABASE=postgres
  if grep -q "\"manifest_version\"" "/out/$VK_F.manifest.json"; then verify_manifest; else legacy_verify; fi; echo "OK verify" ;;
*) fail "használat: backup-core.sh dump|encrypt|decrypt|restore|verify" ;;
esac
