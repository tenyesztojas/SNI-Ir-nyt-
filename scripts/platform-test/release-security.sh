#!/usr/bin/env bash
# Önálló platformbiztonsági release – kapuk + fast-forward push (alapértelmezés: DRY-RUN, semmit nem módosít).
#   bash scripts/platform-test/release-security.sh <release-sha> [--execute]
# --execute csak tulajdonosi jóváhagyás után. Nincs force push, nincs külön ág-push (az Preview-deployt indítana,
# amely a Védett Család tesztprojektjére mutat) – kizárólag <sha>:refs/heads/main fast-forward.
# Adatbázis-változás nincs. A Vercel-állapotot és a runtime-hibákat a Vercel-konnektor ellenőrzi; utána postflight:
#   node scripts/platform-test/postflight-security.mjs --base https://vedettsarok.hu
set -uo pipefail
SHA="${1:?add meg a release commitot}"; EXEC=0; [ "${2:-}" = --execute ] && EXEC=1
EXPECTED_MAIN="${EXPECTED_MAIN:-65ab770e340fe57aa4c45a26e270d4ec423a952f}"
fail() { echo "STOP: $*"; exit 1; }
SHA=$(git rev-parse --verify "$SHA^{commit}") || fail "ismeretlen commit"
REMOTE=$(git ls-remote origin refs/heads/main | cut -f1); [ -n "$REMOTE" ] || fail "a remote main nem olvasható"
[ "$REMOTE" = "$EXPECTED_MAIN" ] || fail "a remote main $REMOTE, nem a várt $EXPECTED_MAIN (közben változott – újra kell értékelni)"
git merge-base --is-ancestor "$REMOTE" "$SHA" || fail "nem fast-forward: $REMOTE nem őse a $SHA-nak"
# hatókör-kapu: nincs adatbázis-migráció, nincs Karrier-migráció a release-ben
BAD=$(git diff --name-only "$REMOTE" "$SHA" -- supabase/ | grep -v '^supabase/\.temp/' || true)
[ -z "$BAD" ] || fail "adatbázis-fájl változott: $BAD"
[ -z "$(git status --porcelain)" ] || fail "piszkos munkakönyvtár"
echo "PASS  remote main = $REMOTE · fast-forward → $SHA · DB-változás nincs · $(git rev-list --count "$REMOTE..$SHA") commit"
if [ "$EXEC" != 1 ]; then git push --dry-run origin "$SHA:refs/heads/main" 2>&1 | tail -2; echo "DRY-RUN – push nem történt (--execute csak jóváhagyás után)"; exit 0; fi
git push origin "$SHA:refs/heads/main" || fail "push elutasítva (nem kerüljük meg)"
[ "$(git ls-remote origin refs/heads/main | cut -f1)" = "$SHA" ] || fail "a remote main nem a release commit"
echo "PASS  main = $SHA. Következő: Vercel production READY + commit egyezés, runtime-hibák 30 percig, postflight."
