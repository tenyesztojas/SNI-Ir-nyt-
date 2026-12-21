#!/usr/bin/env bash
# Platform-regresszió (security/next15-standalone) – izolált helyi környezet, 0 Ft, csak saját erőforrások.
#   bash scripts/platform-test/run-platform-local.sh [--keep]
# Lépések: saját Supabase-stack (project_id: sni-platform-regress, PG 17.6.1.127, rövid JWT a session-frissítés
# próbájához) → a repó sémája + migrációi (apply-platform-db.mjs) → szintetikus felhasználó és admin (*.invalid) →
# next build (helyi stack nyilvános adataival) → next start (saját folyamatcsoport) → böngészős smoke (asztali + mobil).
# Nem használ production-, hosztolt- vagy Védett Család-tesztprojektet; más konténert/folyamatot nem állít le.
set -uo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD; BASE=.platform-test; STACK=$BASE/stack; LOGS=$BASE/logs; KEEP=0; [ "${1:-}" = --keep ] && KEEP=1
SB="npx --yes supabase@3"; PROJECT=sni-platform-regress; JWT=30; PORT=3000; DEV=""
export SUPABASE_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1
mkdir -p "$LOGS"
cleanup() { [ -n "$DEV" ] && kill -- "-$DEV" 2>/dev/null; [ "$KEEP" = 1 ] || (cd "$ROOT/$STACK" && $SB stop --project-id $PROJECT --no-backup >/dev/null 2>&1); }
trap cleanup EXIT
t() { local n=$1; shift; local t0=$SECONDS; if "$@" > "$LOGS/$n.log" 2>&1; then echo "PASS  $n ($((SECONDS - t0)) mp)"; else echo "FAIL  $n ($((SECONDS - t0)) mp)"; tail -12 "$LOGS/$n.log" | grep -viE "password|secret|eyJ"; exit 1; fi; }

if (exec 3<>/dev/tcp/127.0.0.1/$PORT) 2>/dev/null; then echo "MEGTAGADVA: a $PORT-es port foglalt – nem állítom le"; exit 1; fi
stack() (
  mkdir -p "$STACK" && cd "$STACK" || exit 1
  $SB stop --project-id $PROJECT --no-backup >/dev/null 2>&1   # csak a saját project_id (friss adatbázis)
  [ -d supabase ] || $SB init --yes >/dev/null || exit 1
  node -e '
    const f="supabase/config.jsonc", fs=require("fs"); let s=fs.readFileSync(f,"utf8")
    s=s.replace(/"project_id":\s*"[^"]*"/, `"project_id": "${process.argv[1]}"`).replace(/"jwt_expiry":\s*\d+/, `"jwt_expiry": ${process.argv[2]}`)
    fs.writeFileSync(f,s)' $PROJECT $JWT
  mkdir -p supabase/.temp && echo 17.6.1.127 > supabase/.temp/postgres-version
  $SB start -x studio,imgproxy,realtime,storage-api,edge-runtime,logflare,vector,supavisor,postgres-meta,mailpit 2>&1 | sed -E 's/(eyJ|sb_secret_|sb_publishable_)[A-Za-z0-9._-]+/\1***/g' || exit 1
  $SB status -o json 2>/dev/null | node -e 'let j="";process.stdin.on("data",d=>j+=d).on("end",()=>{j=JSON.parse(j.slice(j.indexOf("{")));
    require("fs").writeFileSync("../local.env",[["PT_API",j.API_URL],["PT_DB_URL",j.DB_URL],["PT_ANON",j.ANON_KEY],["PT_SERVICE",j.SERVICE_ROLE_KEY]].map(([k,v])=>`export ${k}=${JSON.stringify(v)}`).join("\n")+"\n",{mode:0o600})})'
)
t "helyi Supabase (sajat project_id, PG 17.6)" stack
set -a; . $BASE/local.env; set +a
[[ "$PT_API" =~ ^http://127\.0\.0\.1: ]] || { echo "MEGTAGADVA: nem helyi API"; exit 1; }
t "sema + migraciok" node scripts/platform-test/apply-platform-db.mjs
users() {
  node -e '
    const crypto=require("crypto"), fs=require("fs"); const out={}
    ;(async()=>{ for (const who of ["USER","ADMIN"]) {
      const email=`pt-${who.toLowerCase()}-${crypto.randomBytes(4).toString("hex")}@e2e.invalid`, password=crypto.randomBytes(18).toString("base64url")
      const r=await fetch(process.env.PT_API+"/auth/v1/admin/users",{method:"POST",headers:{apikey:process.env.PT_SERVICE,Authorization:"Bearer "+process.env.PT_SERVICE,"Content-Type":"application/json"},body:JSON.stringify({email,password,email_confirm:true})})
      const j=await r.json(); if(!r.ok) throw new Error(who+": "+r.status); out[`PT_${who}_EMAIL`]=email; out[`PT_${who}_PASSWORD`]=password; out[`PT_${who}_ID`]=j.id }
      fs.writeFileSync(".platform-test/credentials.local.json",JSON.stringify(out),{mode:0o600}) })().catch(e=>{console.error(e.message);process.exit(1)})' || return 1
  node -e 'const pg=require("pg"),c=new pg.Client({connectionString:process.env.PT_DB_URL});(async()=>{await c.connect();
    const id=require("./.platform-test/credentials.local.json").PT_ADMIN_ID; const r=await c.query("update public.profiles set role=$$admin$$ where id=$1",[id]);
    if(r.rowCount!==1) throw new Error("admin profil nem jött létre"); await c.end()})().catch(e=>{console.error(e.message);process.exit(1)})'
}
t "szintetikus felhasznalo + admin (*.invalid)" users
export NEXT_PUBLIC_SUPABASE_URL=$PT_API NEXT_PUBLIC_SUPABASE_ANON_KEY=$PT_ANON SUPABASE_SERVICE_ROLE_KEY=$PT_SERVICE NEXT_PUBLIC_SITE_URL=http://localhost:$PORT
export VEDETT_ROUTE_ENABLED=true   # csak ebben a helyi folyamatban (a kill switch productionben külön döntés)
export RATE_LIMIT_ENV=development   # meglévő kapcsoló: memóriás limiter (helyi Upstash nincs); a production kapu változatlan
t "next build (helyi stack)" npx next build
git checkout -- next-env.d.ts 2>/dev/null
setsid npx next start -p $PORT > "$LOGS/next-start.log" 2>&1 & DEV=$!
for i in $(seq 1 60); do kill -0 "$DEV" 2>/dev/null || break; curl -sf -o /dev/null http://localhost:$PORT/ && break; sleep 2; done
kill -0 "$DEV" 2>/dev/null || { echo "FAIL  next start – a saját szerver kilépett"; tail -5 "$LOGS/next-start.log"; exit 1; }
C=.platform-test/credentials.local.json
export PT_BASE_URL=http://localhost:$PORT PT_JWT_EXPIRY=$JWT
for k in USER ADMIN; do export PT_${k}_EMAIL="$(node -p "require('./$C').PT_${k}_EMAIL")" PT_${k}_PASSWORD="$(node -p "require('./$C').PT_${k}_PASSWORD")"; done
t "bongeszos smoke (asztali + mobil)" node scripts/platform-test/platform-smoke-e2e.mjs
t "MapLibre + éles CSP harness (asztali + mobil)" node scripts/platform-test/maplibre-csp-harness.mjs
echo "next start napló: 5xx=$(grep -c ' 500 ' "$LOGS/next-start.log" || true) · should-be-awaited=$(grep -c 'should be awaited' "$LOGS/next-start.log" || true)"
