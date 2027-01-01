#!/usr/bin/env bash
# Védett Karrier – RC-átadócsomag (F25): git bundle (production 0a57e17..fejlesztési ág), master runner + öntesztek,
# kiadási dokumentumok, SHA256SUMS, PS 5.1 indítóblokk (.ps1.txt) – egyetlen ZIP + .sha256.
#   bash scripts/vk-release/build-rc-package.sh <kimeneti mappa> [ág]
# Privát forrást (v0.5, KSH, O*NET-fájl), titkot vagy diagnosztikát NEM csomagol.
set -euo pipefail
O=${1:?kimeneti mappa kell}; BR=${2:-claude/wizardly-ritchie-cqikhn}; BASE=0a57e17a65cead2ac80b9f82a557ed6786d29d18
R=$(git rev-parse --show-toplevel); cd "$R"
[ -z "$(git status --porcelain)" ] || { echo "STOP: a munkakönyvtár nem tiszta – csak commitolt állapot csomagolható"; exit 1; }
HEAD=$(git rev-parse HEAD); SH=${HEAD:0:7}
[ "$(git rev-parse "$BR")" = "$HEAD" ] || { echo "STOP: a HEAD nem az átadandó ág ($BR) csúcsa"; exit 1; }
rm -rf "$O"; mkdir -p "$O/pkg"
git bundle create "$O/pkg/vk-karrier-rc-$SH.bundle" "$BASE..$BR" >/dev/null 2>&1
git bundle verify "$O/pkg/vk-karrier-rc-$SH.bundle" >/dev/null 2>&1 || echo "(bundle verify: az előfeltétel-commit ebben a klónban nem teljes – Windows-on a 0a57e17-et tartalmazó repóban ellenőrződik)"
cp scripts/vk-test-env/vk-master-runner.ps1 scripts/vk-test-env/_quickedit.ps1 scripts/vk-test-env/_vkproc.ps1 scripts/vk-test-env/e2e-groups.mjs scripts/vk-test-env/test/master-runner-worktree.test.ps1 "$O/pkg/"
for f in RELEASE_READINESS.md BLOCKERS.md RC_FREEZE.json MASTER_DEVELOPMENT_STATE.json REQUIREMENTS_TRACEABILITY_MATRIX.md; do cp "docs/vedett-karrier/release/$f" "$O/pkg/"; done
for f in OWNER_UAT_CHECKLIST.md OWNER_DECISION_PACKET.md PRODUCTION_DEPLOYMENT_PLAN.md PRODUCTION_ROLLBACK_PLAN.md; do cp "docs/vedett-karrier/launch/$f" "$O/pkg/"; done
cp docs/vedett-karrier/launch/PUBLIC_LAUNCH_1_0_LEZARAS.md "$O/pkg/"
cp docs/vedett-karrier/launch/LAUNCH_STAGE_DECISIONS.md docs/vedett-karrier/release/F31_FAST_RELEASE_GATE.md docs/vedett-karrier/release/TEST_RISK_CLASSIFICATION.md docs/vedett-karrier/release/F32_UAT_ROOT_CAUSE.md "$O/pkg/"
( cd "$O/pkg"; sha256sum $(ls) > ../sums.tmp; mv ../sums.tmp SHA256SUMS.txt )
# F29: először a ZIP készül el, utána az indító – így a külső indítóblokk a TELJES ZIP SHA256-át is tartalmazza, és a
# kicsomagolás ELŐTT ellenőrzi (az indító ezért nincs a ZIP-ben: a saját csomagjának hash-ét nem tartalmazhatná)
( cd "$O/pkg" && python3 -I -c "
import zipfile, os, sys
z = zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED)
[z.write(f) for f in sorted(os.listdir('.'))]; z.close()" "$O/vk-karrier-rc-$SH.zip" )
( cd "$O" && sha256sum "vk-karrier-rc-$SH.zip" | tee "vk-karrier-rc-$SH.zip.sha256" )
ZIPSHA=$(cut -c1-64 "$O/vk-karrier-rc-$SH.zip.sha256")
python3 -I - "$O" "$HEAD" "$SH" "$R/scripts/vk-release/rc-launch-template.ps1" "$ZIPSHA" <<'PY'
import sys, pathlib
o, head, sh, tplp, zipsha = sys.argv[1:6]
sums = [l.split('  ') for l in pathlib.Path(o, 'pkg', 'SHA256SUMS.txt').read_text().splitlines()]
w = max(len(n) for _, n in sums) + 2
hashes = '\n'.join(f"            '{n}'{' ' * (w - len(n))}= '{h.upper()}'" for h, n in sums)
tpl = pathlib.Path(tplp).read_text(encoding='utf-8-sig')   # a sablon BOM-os (PS 5.1); a .ps1.txt-be nem kerül BOM-karakter
for k in ('@@HEAD@@', '@@SH@@', '@@HASHES@@', '@@N@@', '@@ZIPSHA@@'): assert k in tpl, k
assert len(zipsha) == 64
out = tpl.replace('@@HEAD@@', head).replace('@@SH@@', sh).replace('@@HASHES@@', hashes).replace('@@N@@', str(len(sums))).replace('@@ZIPSHA@@', zipsha.upper())
pathlib.Path(o, f'vk-start-rc-{sh}.ps1.txt').write_text(out, encoding='utf-8')
PY

