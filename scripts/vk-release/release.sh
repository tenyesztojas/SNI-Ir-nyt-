#!/usr/bin/env bash
# Védett Karrier – élesítési orchestrátor. ALAPÉRTELMEZÉS: DRY-RUN (csak terv + preflight, semmit nem módosít).
#
#   bash scripts/vk-release/release.sh --mode hotfix  [--execute --code-deployed]
#   bash scripts/vk-release/release.sh --mode karrier [--execute]
#   bash scripts/vk-release/release.sh --mode hotfix|karrier --smoke https://…      (deploy után)
#
# Környezet: lásd scripts/vk-release/release-check.mjs (VK_RELEASE_ENV, VK_RELEASE_PROJECT_REF, VK_RELEASE_DB_URL, …).
# Kódot NEM deployol; a deploy külön, jóváhagyott lépés (hotfix: a migrációk ELŐTT; Karrier: a migrációk UTÁN).
# Minden psql: -v ON_ERROR_STOP=1, egy tranzakció; bármely hiba = megszakítás. A DB URL soha nem kerül kiírásra.
set -euo pipefail
cd "$(dirname "$0")/../.."
MODE=""; EXECUTE=0; CODE_DEPLOYED=0; SMOKE=""
while [ $# -gt 0 ]; do case "$1" in
  --mode) MODE="$2"; shift 2;; --execute) EXECUTE=1; shift;; --code-deployed) CODE_DEPLOYED=1; shift;;
  --smoke) SMOKE="$2"; shift 2;; *) echo "Ismeretlen paraméter: $1" >&2; exit 2;; esac; done
[[ "$MODE" == hotfix || "$MODE" == karrier ]] || { echo "--mode hotfix|karrier kötelező" >&2; exit 2; }
CHECK="node scripts/vk-release/release-check.mjs --stage=$MODE"
psql_tx() {  # psql_tx <fájl…> – egy tranzakció, ON_ERROR_STOP
  local args=(); for f in "$@"; do args+=(-f "$f"); done
  PGCONNECT_TIMEOUT=15 psql "$VK_RELEASE_DB_URL" -X -q -v ON_ERROR_STOP=1 --single-transaction "${args[@]}"
}
abort() { echo "MEGSZAKÍTVA: $1" >&2; exit 1; }

if [ -n "$SMOKE" ]; then $CHECK --mode=smoke --url="$SMOKE" || abort "smoke"; exit 0; fi

echo "== Mód: $MODE · $( [ $EXECUTE = 1 ] && echo VÉGREHAJTÁS || echo DRY-RUN )"
$CHECK --mode=preflight || abort "preflight"

M=supabase/migrations
if [ "$MODE" = hotfix ]; then
  PLAN=("$M/20261211000000_vedettmunka_employers_status_guard.sql" "$M/20261211000050_vedett_karrier_env_note_column_privacy.sql"
        "$M/20261211000060_vedett_karrier_legacy_owner_write_requires_approval.sql")
  echo "Terv: (1) hotfix-kód deploy  (2) ${#PLAN[@]} migráció egy tranzakcióban  (3) postflight  (4) smoke"
else
  PLAN=("$M/20261213000000_vedettmunka_legacy_access_lockdown.sql" "$M/20261214000000_vedett_karrier_reference_provenance.sql"
        "$M/20261215000000_vedett_karrier_legal_consent.sql")
  echo "Terv: (1) F1 atomi  (2) F2+F4+F5 egy tranzakcióban  (3) HMAC-kulcs  (4) postflight  (5) kód deploy  (6) smoke"
fi
for f in "${PLAN[@]}"; do echo "  - $f ($(sha256sum "$f" | cut -c1-12))"; done
[ $EXECUTE = 1 ] || { echo "DRY-RUN: semmi nem módosult."; exit 0; }

if [ "$MODE" = hotfix ]; then
  [ $CODE_DEPLOYED = 1 ] || abort "a hotfix-kódot előbb deployolni kell (--code-deployed)"
  psql_tx "${PLAN[@]}" supabase/deploy/vk_record_versions_hotfix.sql || abort "hotfix-migráció (visszagörgetve)"
else
  node scripts/vk/build-f1-atomic-deploy.mjs --check || abort "F1 atomi fájl nem naprakész"
  PGCONNECT_TIMEOUT=15 psql "$VK_RELEASE_DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/deploy/vedett_karrier_f1_atomic.sql || abort "F1 (visszagörgetve)"
  psql_tx "${PLAN[@]}" supabase/deploy/vk_record_versions_karrier.sql || abort "F2–F5 (visszagörgetve)"
  PGCONNECT_TIMEOUT=15 psql "$VK_RELEASE_DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/deploy/vk_hmac_key_provision.sql || abort "HMAC-kulcs"
fi
$CHECK --mode=postflight || abort "postflight – forgalmat NEM szabad engedni; visszaállítás a runbook szerint"
echo "Kész. Következő: $( [ "$MODE" = hotfix ] && echo 'smoke' || echo 'Karrier-kód deploy, majd smoke' ) (release.sh --mode $MODE --smoke <url>)."
