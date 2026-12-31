#!/usr/bin/env bash
# Védett Karrier – egységes, teljesen automatizált tesztfuttatás (helyi, hivatalos Docker-alapú Supabase).
#
#   bash scripts/vk-test-env/run-local-docker.sh            # minden lépés, a végén leállítja a stacket
#   bash scripts/vk-test-env/run-local-docker.sh --keep     # a helyi Supabase fut tovább
#   bash scripts/vk-test-env/run-local-docker.sh --fresh    # a helyi Supabase-t nulláról építi újra
#   bash scripts/vk-test-env/run-local-docker.sh --fresh --parity   # production-paritás: PG 17.6.1.127 image + release-próbafuttatás
#
# Lépések: célvédelem → manifest/hash → alap+VK+hotfix → tesztfiókok → önálló hotfix API-teszt (F1 nélkül)
# → szintetikus legacy + F1 atomi + F2 lezárás → PostgREST/RLS → SQL-jogosultsági tesztek (eldobható
# postgres:16 konténer) → egységtesztek → typecheck → lint → build → next dev → E2E asztali+mobil
# → összesítő (.vk-test-env/report.md). Kilépési kód: 0 csak akkor, ha minden lépés sikeres.
# Újrafuttatható: az adatbázis-lépések idempotensek, a megszakadt futás maradványait (dev szerver,
# SQL-konténer) induláskor eltakarítja. A naplók nem tartalmaznak kulcsot vagy jelszót.
set -uo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD; STACK=.vk-test-env/supabase-local; LOGS=.vk-test-env/logs
KEEP=0; FRESH=0; PARITY=0
PARITY_PG=17.6.1.127   # a production Postgres image-verziója (read-only preflight, 2026-12-16)
for a in "$@"; do case $a in --keep) KEEP=1;; --fresh) FRESH=1;; --parity) PARITY=1;; esac; done
mkdir -p "$STACK" "$LOGS"; rm -f "$LOGS"/*.log
SB="npx --yes supabase@${VK_SUPABASE_CLI:-3}"; SQLC=vk-sql-tests-pg
declare -a NAMES=() STATUS=() SECS=()
FAILED=0
step() {  # step <név> <parancs...>  – a kimenet a naplóba, a konzolra csak az eredmény
  local name=$1; shift; local log="$LOGS/$(echo "$name" | tr ' /' '__').log"
  local t0=$SECONDS
  if "$@" > "$log" 2>&1; then STATUS+=("PASS"); else STATUS+=("FAIL"); FAILED=1; fi
  SECS+=($((SECONDS - t0))); NAMES+=("$name"); printf '%-44s %s  (%s mp)\n' "$name" "${STATUS[-1]}" "${SECS[-1]}"
  # FAIL esetén a CI-naplóban is látható legyen MELYIK ellenőrzés bukott (az artefaktum nem mindig érhető el): előbb a FAIL-sorok, aztán a napló vége
  [ "${STATUS[-1]}" = FAIL ] && { grep -E "^ *(FAIL|✗)|: FAIL" "$log" | head -20 | cut -c1-400; tail -15 "$log"; } | grep -viE "password|secret|eyJ" | sed 's/^/    /'
  return 0
}
need_pass() { [ "${STATUS[-1]}" = PASS ] || { echo "Megszakítva: a(z) '${NAMES[-1]}' lépés hibája után a függő lépések nem futnak."; report; exit 1; }; }
report() {
  { echo "# Védett Karrier – összesített tesztjelentés"; echo; echo "Futás: $(date -Iseconds)  ·  commit: $(git rev-parse --short HEAD)"; echo; echo "Cél: helyi Docker (nem hosztolt; élesítési bizonyítékként nem fogadható el)"; [ "$PARITY" = 1 ] && echo "Paritás: Supabase Postgres $PARITY_PG kérve (bizonyítékkategória: ALT-DOCKER-PARITY – nem hosztolt tesztkapu)"; echo
    echo "| Lépés | Eredmény | Idő (mp) | Részlet |"; echo "|---|---|---|---|"
    for i in "${!NAMES[@]}"; do
      local log="$LOGS/$(echo "${NAMES[$i]}" | tr ' /' '__').log"
      local d; d=$(grep -hoE '[0-9]+ PASS, [0-9]+ FAIL[^→]*|# (pass|fail) [0-9]+|exit=[0-9]+' "$log" 2>/dev/null | tr '\n' ' ' | cut -c1-90)
      echo "| ${NAMES[$i]} | ${STATUS[$i]} | ${SECS[$i]:-} | ${d} |"
    done; } > .vk-test-env/report.md
  echo "Összesítő: .vk-test-env/report.md · naplók: $LOGS/"
}
cleanup() {
  # saját szerver: a teljes saját folyamatcsoport (npx → next → next-server), más folyamat nem
  [ -n "${DEV:-}" ] && kill -- "-$DEV" 2>/dev/null
  docker rm -f "$SQLC" >/dev/null 2>&1
  [ "$KEEP" = 1 ] || (cd "$ROOT/$STACK" && $SB stop --no-backup >/dev/null 2>&1)
}
trap cleanup EXIT

# 0) Előfeltételek, megszakadt futás maradványai
command -v docker >/dev/null && docker info >/dev/null 2>&1 || { echo "MEGTAGADVA: futó Docker szükséges."; exit 2; }
docker rm -f "$SQLC" >/dev/null 2>&1
# egyetlen --no-save telepítés: az npm a külön telepítésnél a korábbi --no-save csomagokat eltávolíthatná
if [ ! -d node_modules/pg ] || [ ! -d node_modules/axe-core ] || [ ! -d node_modules/playwright ]; then
  npm i --no-save pg@8 axe-core@4 playwright@1 >/dev/null 2>&1; npx playwright install chromium >/dev/null 2>&1
fi

# 1) Helyi Supabase (csak db, auth, rest, kong) külön mappában – a repó migrációi nem futnak automatikusan
start_stack() (   # alhéj: a cd nem hat a futtatóra
  cd "$STACK" || exit 1
  [ "$FRESH" = 1 ] && $SB stop --no-backup >/dev/null 2>&1
  [ -d supabase ] || $SB init --yes >/dev/null || exit 1
  # paritás: a CLI a supabase/.temp/postgres-version alapján választ image-et; a tényleges verziót a preflight ellenőrzi
  if [ "$PARITY" = 1 ]; then mkdir -p supabase/.temp && echo "$PARITY_PG" > supabase/.temp/postgres-version; else rm -f supabase/.temp/postgres-version; fi
  set -o pipefail   # a CLI kiírja a helyi kulcsokat: a naplóba csak maszkolva kerülnek
  $SB status >/dev/null 2>&1 || $SB start -x studio,imgproxy,realtime,storage-api,edge-runtime,logflare,vector,supavisor,postgres-meta,mailpit 2>&1 \
    | sed -E 's/(eyJ|sb_secret_|sb_publishable_)[A-Za-z0-9._-]+/\1***/g; s/(JWT_SECRET[^,]*:)"[^"]*"/\1"***"/' || exit 1
  $SB status -o json 2>/dev/null | node -e '
    let j="";process.stdin.on("data",d=>j+=d).on("end",()=>{j=JSON.parse(j.slice(j.indexOf("{")));
    const e={VK_TEST_TARGET:"local",VK_TEST_SUPABASE_URL:j.API_URL,VK_TEST_DB_URL:j.DB_URL,VK_TEST_ANON_KEY:j.ANON_KEY,VK_TEST_SERVICE_ROLE_KEY:j.SERVICE_ROLE_KEY};
    require("fs").writeFileSync("../local.env",Object.entries(e).map(([k,v])=>`export ${k}=${JSON.stringify(v)}`).join("\n")+"\n",{mode:0o600})})'
)
step "helyi Supabase (Docker)" start_stack; need_pass
set -a; source .vk-test-env/local.env; set +a
[ "$FRESH" = 1 ] && rm -f .vk-test-env/credentials.local.json

# 2) Adatbázis, fiókok, hotfix önállóan, F1 + F2, valódi API
step "manifest és hash" node scripts/vk-test-env/manifest.mjs --check; need_pass
step "F1 atomi fájl naprakész" node scripts/vk/build-f1-atomic-deploy.mjs --check; need_pass
step "alap + VK + hotfix" node scripts/vk-test-env/apply-db.mjs --apply --stop-before=fixture-legacy; need_pass
step "tesztfiókok" node scripts/vk-test-env/create-test-users.mjs --confirm-emails; need_pass
if psql "$VK_TEST_DB_URL" -qAtc "select to_regclass('public.vk_employers') is null" | grep -q t; then
  step "hotfix önállóan: Auth+PostgREST" node scripts/vk-test-env/hotfix-api-test.mjs
else
  NAMES+=("hotfix önállóan: Auth+PostgREST"); STATUS+=("SKIP (F1 már telepítve; --fresh)"); echo "hotfix önállóan: SKIP (az F1 már telepítve – teljes ellenőrzéshez: --fresh)"
fi
if [ "$PARITY" = 1 ]; then
  step "release-paritás (PG 17.6, nem superuser, valódi release-fájl)" node scripts/vk-test-env/release-parity-test.mjs; need_pass
fi
export VK_TEST_LEGACY_USER_ID=$(node -p 'require("./.vk-test-env/credentials.local.json").E2E_LEGACY_ID')
step "legacy fixture + F1 atomi + F2 (A szakasz)" node scripts/vk-test-env/apply-db.mjs --apply --with-fixture --stop-before=f9-expert-validation; need_pass
# F45: a nyilvános indulás DB-deltája a production A szakasz állapotán (valódi generált fájl, ROLLBACK, negatív próbák)
step "indulási delta naprakész" node scripts/vk-release/build-launch-delta-tx.mjs --check; need_pass
step "indulási delta próbafuttatás (A szakasz állapotán)" node scripts/vk-test-env/launch-delta-rehearsal.mjs; need_pass
step "Karrier delta migrációk (F9–)" node scripts/vk-test-env/apply-db.mjs --apply --with-fixture; need_pass
step "B munkáltató" node scripts/vk-test-env/create-test-users.mjs --confirm-emails --register-b
VK_EXPECT_F2=1 step "PostgREST/RLS (valódi API)" node scripts/vk-test-env/postgrest-rls-test.mjs
step "referencia-import (szintetikus)" node scripts/vk-test-env/reference-import-test.mjs
step "megőrzési cleanup (dry-run, helyi)" node scripts/vk-test-env/retention-cleanup.mjs
if [ -f "${VK_REFERENCE_DIR:-.vk-test-env/reference}/vk-reference-data-v1.json" ]; then
  step "referenciacsomag (tényleges, helyi)" node scripts/vk-test-env/reference-data-check.mjs
else
  NAMES+=("referenciacsomag (tényleges, helyi)"); STATUS+=("SKIP (nincs csomag a VK_REFERENCE_DIR-ben)"); echo "referenciacsomag: SKIP"
fi

# 3) SQL-jogosultsági tesztek eldobható postgres konténerben (alap: postgres:16; VK_SQL_PG_IMAGE=postgres:17 a production főverziója)
sql_tests() {
  docker run -d --name "$SQLC" -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1:55433:5432 "${VK_SQL_PG_IMAGE:-postgres:16}" >/dev/null || return 1
  for i in $(seq 1 30); do docker exec "$SQLC" pg_isready -q && break; sleep 1; done; sleep 2
  export PGHOST=127.0.0.1 PGPORT=55433 PGUSER=postgres; local rc=0
  for r in supabase/tests/security/run_all_hotfix_tests.sh supabase/tests/security/run_env_note_privacy_test.sh \
           supabase/tests/security/run_legacy_lockdown_test.sh supabase/tests/vedett-karrier/run_vk_employers_test.sh \
           supabase/tests/vedett-karrier/run_vk_cutover_test.sh supabase/tests/vedett-karrier/run_vk_atomic_deploy_test.sh \
           supabase/tests/vedett-karrier/run_vk_legal_consent_test.sh supabase/tests/vedett-karrier/run_vk_single_tx_release_test.sh \
           supabase/tests/vedett-karrier/run_vk_test_env_migration_log_test.sh; do
    if out=$(bash "$r" 2>&1) && ! grep -qE "^FAIL|: FAIL|ERROR:" <<<"$out"; then echo "OK   $r ($(grep -c PASS <<<"$out") PASS)"; else echo "FAIL $r"; tail -5 <<<"$out"; rc=1; fi
  done
  echo "exit=$rc"; return $rc
}
step "SQL-jogosultsági tesztek" sql_tests
docker rm -f "$SQLC" >/dev/null 2>&1

# 4) Egységtesztek, typecheck, lint, build
# F25.5: a közös manifest (docs/vedett-karrier/release/test-manifest.json) – ugyanaz, mint a Windows CI-ben és a master runnerben
step "Karrier + biztonsági egységtesztek" bash -c 'set -o pipefail; node scripts/vk-test-env/unit-run.mjs --out=.vk-test-env/logs/unit-result.json 2>&1 | tail -4'
step "typecheck" npx tsc --noEmit -p .
step "lint" bash -c 'npx next lint > /tmp/vk-lint.$$ 2>&1; rc=$?; grep -c "Warning:" /tmp/vk-lint.$$ | sed "s/^/warnings: /"; grep " Error:" /tmp/vk-lint.$$; rm -f /tmp/vk-lint.$$; exit $rc'
export NEXT_PUBLIC_SUPABASE_URL=$VK_TEST_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY=$VK_TEST_ANON_KEY \
  SUPABASE_SERVICE_ROLE_KEY=$VK_TEST_SERVICE_ROLE_KEY VK_EMPLOYER_REGISTRATION_OPEN=true VK_PERSONAL_FEATURES_OPEN=true NEXT_PUBLIC_SITE_URL=http://localhost:3000
# A build fordítási ellenőrzés hálózat nélkül, titok nélkül.
build_check() (
  # hálózat nélküli, .invalid helykitöltők (egyezik a Windows-futtatóval); idegen projekt hosztneve tilos
  export VERCEL_ENV=preview NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_SUPABASE_URL=https://build-check.invalid \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=build-check-dummy SUPABASE_SERVICE_ROLE_KEY=build-check-dummy \
    UPSTASH_REDIS_REST_URL=https://build-check.invalid UPSTASH_REDIS_REST_TOKEN=build-check-dummy
  npx next build
)
step "next build" build_check

# 5) Böngészős E2E (helyi szerver), mindkét nézethez új „A” munkáltató
# E2E-szerver: alapból production build + next start (a dev-fordítás és a dev-ellenőrzések nélkül, a valós futásidőhöz
# közel); E2E_SERVER=dev esetén next dev. A build a HELYI stack nyilvános adataival készül (nem a fenti .invalid ellenőrzés).
# A 3000-es portnak szabadnak kell lennie: idegen (vagy korábbi) folyamatot nem állítunk le, és nem engedjük, hogy a tesztek
# egy másik szerver ellen fussanak (az hamis eredményt adna).
if (exec 3<>/dev/tcp/127.0.0.1/3000) 2>/dev/null; then echo "MEGTAGADVA: a 3000-es port foglalt – nem a saját szerver; nem állítom le"; exit 1; fi
if [ "${E2E_SERVER:-prod}" = dev ]; then SRVLOG="$LOGS/next-dev.log"; setsid npx next dev -p 3000 > "$SRVLOG" 2>&1 & DEV=$!
else
  # RATE_LIMIT_ENV=development: a meglévő, dokumentált kapcsoló – memóriás limiter, mint `next dev` alatt (helyi Upstash nincs);
  # a production fail-closed kapu változatlan, ez csak ebben a helyi folyamatban él.
  export RATE_LIMIT_ENV=development
  step "next build (E2E, helyi stack)" npx next build; need_pass
  git checkout -- next-env.d.ts 2>/dev/null
  SRVLOG="$LOGS/next-start.log"; setsid npx next start -p 3000 > "$SRVLOG" 2>&1 & DEV=$!
fi
for i in $(seq 1 60); do kill -0 "$DEV" 2>/dev/null || break; curl -sf -o /dev/null http://localhost:3000/belepes && break; sleep 3; done
kill -0 "$DEV" 2>/dev/null || { echo "HIBA: a saját E2E-szerver kilépett – lásd $SRVLOG"; tail -5 "$SRVLOG"; exit 1; }
curl -sf -o /dev/null http://localhost:3000/vedett-karrier/munkaltato; curl -s -o /dev/null http://localhost:3000/vedettmunka
e2e() {
  node scripts/vk-test-env/create-test-users.mjs --confirm-emails --fresh-a >/dev/null || return 1
  local C=.vk-test-env/credentials.local.json k
  for k in EMPLOYER EMPLOYER2 ADMIN; do
    export E2E_${k}_EMAIL="$(node -p "require('./$C').E2E_${k}_EMAIL")" E2E_${k}_PASSWORD="$(node -p "require('./$C').E2E_${k}_PASSWORD")"
  done
  E2E_BASE_URL=http://localhost:3000 E2E_VIEWPORT=$1 node scripts/e2e/vedett-karrier-employer-e2e.mjs
}
step "E2E asztali" e2e desktop
step "E2E mobil" e2e mobile
step "F2 régi URL-ek (HTTP)" node scripts/vk-test-env/legacy-sunset-http-test.mjs
step "Karrieriránytű E2E (asztali+mobil)" env E2E_BASE_URL=http://localhost:3000 node scripts/e2e/vedett-karrier-discovery-e2e.mjs
step "preferencia-fixture (valódi trigger)" node scripts/vk-test-env/preference-fixture-db-test.mjs
# F8–F21 integrált csomagok (DB/RLS, negatív, böngészős E2E desktop+mobil+axe) – szintetikus adat, saját tagelt fiókok, sorosan
step "F8 szintetikus v0.6 csomag" node scripts/vk-test-env/f8-synthetic-package.mjs
# F25.1: valódi O*NET 31.0 forráskompatibilitás (stabil Element ID, név, skála, tartomány, horgonyok) – csak a hivatalos fájlokkal;
# forrás nélkül SKIP (nem szintetikus helyettesítő, nem hamis PASS). VK_ONET_DIR = a kibontott db_31_0_text mappa.
if [ -f "${VK_ONET_DIR:-.vk-test-env/onet31/db_31_0_text}/Work Context Categories.txt" ]; then
  step "F25.1 O*NET 31.0 forráskompatibilitás (valódi fájl)" node scripts/vk-test-env/onet-real-regression.mjs --onet-dir="${VK_ONET_DIR:-.vk-test-env/onet31/db_31_0_text}" --out=.vk-test-env/onet-real-compat.json
else
  NAMES+=("F25.1 O*NET 31.0 forráskompatibilitás (valódi fájl)"); STATUS+=("SKIP (nincs hivatalos O*NET 31.0 a VK_ONET_DIR-ben)"); SECS+=(0); echo "O*NET 31.0 forráskompatibilitás: SKIP"
fi
SYN=.vk-test-env/f8-synthetic/out/vk-reference-data-v0.6.0.json
step "F8 lefedettség v0.5→v0.6 (szintetikus bemenet, SZINTETIKUS jelöléssel)" node scripts/vk-test-env/reference-coverage-audit.mjs --compare --v05=.vk-test-env/f8-synthetic/input/base.json --v06=$SYN --out=.vk-test-env/f8-synthetic/audit-v05-v06
step "F8 alternatív jelöltek: import → validációs köteg → tételek (DB/RLS, tranzakcióban izolált)" node scripts/vk-test-env/reference-alternatives-db-test.mjs
RG="node --import ./scripts/vk-test-env/render/register.mjs"
export VK_APP_URL=http://localhost:3000 E2E_BASE_URL=http://localhost:3000
step "F11–F13 DB/RLS" $RG scripts/vk-test-env/f11-f13-db-test.mjs
step "F9 validáció DB/RLS" node scripts/vk-test-env/validation-db-test.mjs --package=$SYN
step "F9 munkafelület DB/RLS" node scripts/vk-test-env/validation-workspace-db-test-f9.mjs
step "W2 F12 profil + F9 DB-oldali szűrés/tömeges DB/RLS" node scripts/vk-test-env/w2-f12-f9-db-test.mjs
step "F17/F18 DB/RLS" node scripts/vk-test-env/discovery-db-test.mjs
step "F13/F20 admin DB/RLS" node scripts/vk-test-env/admin-pilot-db-test.mjs
step "F19 preferencialap v2 DB/RLS" node scripts/vk-test-env/preferencialap-v2-db-test.mjs
step "F21 negatív biztonsági csomag (nyitott kapu)" env E2E_BASE_URL=http://localhost:3000 VK_HTTP_GATE=open node scripts/vk-test-env/security-negative-f21.mjs
step "Karrier böngészős E2E (valódi CSS)" node scripts/vk-test-env/karrier-browser-e2e-local.mjs --package=$SYN
step "F9 munkafelület E2E" node scripts/vk-test-env/validation-workspace-e2e-f9.mjs
step "W2 F12 profilszerkesztés + F9 tömeges további vizsgálat E2E" node scripts/vk-test-env/w2-f12-f9-browser-e2e.mjs
step "F17/F18 E2E" node scripts/vk-test-env/discovery-browser-e2e.mjs
step "F13/F20 admin E2E" node scripts/vk-test-env/admin-pilot-browser-e2e.mjs
step "F40 akadálymentességi söprés (7 nézet)" node scripts/vk-test-env/a11y-sweep-f40.mjs
step "F39 üzemmód DB-teszt" node scripts/vk-test-env/w1-launch-mode-db-test.mjs
step "F41 RLS-/jogosultsági audit" node scripts/vk-test-env/w1-rls-audit.mjs
step "F39 üzemmód böngészős smoke" node scripts/vk-test-env/w1-launch-mode-browser-smoke.mjs
step "F28–F30 kezdőlap + onboarding + Iránytű E2E" node scripts/vk-test-env/w2-onboarding-e2e.mjs
step "F34 megosztási token biztonsági teszt" env VK_W3_BASE=http://localhost:3000 VK_W3_SERVER_LOG="${SRVLOG:-}" node scripts/vk-test-env/w3-share-security-test.mjs
step "F32/F34 böngészés + bejelentés + megosztás E2E" node scripts/vk-test-env/w3-browse-share-e2e.mjs
step "F35/F36/F37 munkáltatói életciklus E2E" node scripts/vk-test-env/w4-employer-e2e.mjs
step "F38 admin mobil E2E (375 px)" node scripts/vk-test-env/w4-admin-mobile-e2e.mjs
step "F11/F16/F19 fejléc + preferencialap E2E" node scripts/vk-test-env/c1-header-pref-e2e.mjs
step "F16 útvonal-leltár (zsákutca, hiba-/betöltési állapot)" node scripts/vk-test-env/f16-route-inventory.mjs
step "F16 teljes felhasználói folyamat E2E (desktop+mobil 320/375, axe)" node scripts/vk-test-env/f16-flow-e2e.mjs
step "F12 12 munkáltatói forgatókönyv E2E" node scripts/vk-test-env/f12-scenario-units.mjs --out=e2e-results/f12/results.json --unit-timeout=900
step "CSP-smoke" node scripts/vk-test-env/csp-local-smoke.mjs
step "UAT-fiókok (szintetikus)" $RG scripts/vk-test-env/uat-setup.mjs --package=$SYN
step "UAT-füstpróba" node scripts/vk-test-env/uat-smoke.mjs
# a tényleges referenciacsomag funkcionális E2E-je (a szintetikus Karrieriránytű-E2E után visszaállítja a valódi adatot)
if [ -f "${VK_REFERENCE_DIR:-.vk-test-env/reference}/vk-reference-data-v1.json" ]; then
  step "Referenciaadat E2E (tényleges csomag)" env E2E_BASE_URL=http://localhost:3000 node scripts/e2e/vedett-karrier-reference-e2e.mjs
else
  NAMES+=("Referenciaadat E2E (tényleges csomag)"); STATUS+=("SKIP (nincs csomag a VK_REFERENCE_DIR-ben)"); SECS+=(0); echo "Referenciaadat E2E: SKIP"
fi

# F25.5: a tesztcsoportok belső FAIL/SKIP/BLOCKED eredményeinek strukturált összesítése (a lépés-PASS ezt nem fedi el).
# Tájékoztató lépés: a belső SKIP (pl. hiányzó privát referenciacsomag) itt is látszik, de nem alakítja át a lépések eredményét.
node scripts/vk-test-env/aggregate-internal.mjs --logs="$LOGS" --out=.vk-test-env/internal-results.json 2>&1 | tail -6 || true

report
exit $FAILED
