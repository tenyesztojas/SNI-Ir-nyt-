#!/usr/bin/env bash
# Védett Karrier – teljesen automatizált tesztfuttatás helyi, hivatalos Docker-alapú Supabase-zel.
#
#   bash scripts/vk-test-env/run-local-docker.sh            # minden lépés
#   bash scripts/vk-test-env/run-local-docker.sh --keep     # a végén nem állítja le a stacket
#
# Lépések: supabase start (csak db, auth, rest, kong) → helyi env (.vk-test-env/local.env, gitignore-olt)
# → manifest + hash → alap + VK + hotfix → tesztfiókok → szintetikus legacy + F1 atomi csomag
# → PostgREST/RLS tesztek → next dev → E2E asztali és mobil. Hosztolt projektet nem érint, költsége nincs.
# A helyi Supabase kulcsai a CLI nyilvános fejlesztői kulcsai; a szkript akkor sem írja ki őket.
# Előfeltétel: Docker, Node 20+, npm ci; a supabase CLI-t, a pg-t és a playwrightot ideiglenesen telepíti.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD; STACK=.vk-test-env/supabase-local; KEEP=${1:-}
mkdir -p .vk-test-env "$STACK"
command -v docker >/dev/null || { echo "MEGTAGADVA: Docker szükséges."; exit 2; }
SB="npx --yes supabase@3"
[ -d node_modules/pg ] || npm i --no-save pg@8 >/dev/null
[ -d node_modules/playwright ] || { npm i --no-save playwright@1 >/dev/null; npx playwright install chromium >/dev/null; }

# 1) Helyi stack egy külön mappában (a repó migrációi így nem futnak automatikusan)
if ! (cd "$STACK" && $SB status >/dev/null 2>&1); then
  (cd "$STACK" && { [ -d supabase ] || $SB init --yes >/dev/null; } \
    && $SB start -x studio,imgproxy,realtime,storage-api,edge-runtime,logflare,vector,supavisor,postgres-meta,mailpit >/dev/null)
fi
(cd "$STACK" && $SB status -o json 2>/dev/null) | node -e '
  let j="";process.stdin.on("data",d=>j+=d).on("end",()=>{j=JSON.parse(j.slice(j.indexOf("{")));
  const e={VK_TEST_TARGET:"local",VK_TEST_SUPABASE_URL:j.API_URL,VK_TEST_DB_URL:j.DB_URL,VK_TEST_ANON_KEY:j.ANON_KEY,VK_TEST_SERVICE_ROLE_KEY:j.SERVICE_ROLE_KEY};
  require("fs").writeFileSync(".vk-test-env/local.env",Object.entries(e).map(([k,v])=>`export ${k}=${JSON.stringify(v)}`).join("\n")+"\n",{mode:0o600})})'
set -a; source .vk-test-env/local.env; set +a

# 2) Adatbázis + fiókok + RLS
node scripts/vk-test-env/manifest.mjs --check
node scripts/vk/build-f1-atomic-deploy.mjs --check
node scripts/vk-test-env/apply-db.mjs --apply --stop-before=fixture-legacy
node scripts/vk-test-env/create-test-users.mjs --confirm-emails
export VK_TEST_LEGACY_USER_ID=$(node -p 'require("./.vk-test-env/credentials.local.json").E2E_LEGACY_ID')
node scripts/vk-test-env/apply-db.mjs --apply --with-fixture
node scripts/vk-test-env/create-test-users.mjs --confirm-emails --register-b
node scripts/vk-test-env/postgrest-rls-test.mjs

# 3) Helyi Next.js szerver a helyi Supabase-zel
export NEXT_PUBLIC_SUPABASE_URL=$VK_TEST_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY=$VK_TEST_ANON_KEY \
  SUPABASE_SERVICE_ROLE_KEY=$VK_TEST_SERVICE_ROLE_KEY VK_EMPLOYER_REGISTRATION_OPEN=true NEXT_PUBLIC_SITE_URL=http://localhost:3000
npx next dev -p 3000 > .vk-test-env/next-dev.log 2>&1 & DEV=$!
trap 'kill $DEV 2>/dev/null || true; [ "$KEEP" = --keep ] || (cd "$ROOT/$STACK" && $SB stop >/dev/null 2>&1 || true)' EXIT
for i in $(seq 1 60); do curl -sf -o /dev/null http://localhost:3000/belepes && break; sleep 3; done
curl -sf -o /dev/null http://localhost:3000/vedett-karrier/munkaltato || true   # előfordítás

# 4) E2E: mindkét nézet, mindegyikhez új „A” munkáltató (a felületen regisztrál)
RC=0
for vp in desktop mobile; do
  node scripts/vk-test-env/create-test-users.mjs --confirm-emails --fresh-a >/dev/null
  C=.vk-test-env/credentials.local.json
  for k in EMPLOYER EMPLOYER2 ADMIN; do
    export E2E_${k}_EMAIL="$(node -p "require('./$C').E2E_${k}_EMAIL")"
    export E2E_${k}_PASSWORD="$(node -p "require('./$C').E2E_${k}_PASSWORD")"
  done
  E2E_BASE_URL=http://localhost:3000 E2E_VIEWPORT=$vp node scripts/e2e/vedett-karrier-employer-e2e.mjs || RC=1
done
exit $RC
