#!/usr/bin/env node
/**
 * Védett Karrier – Release Candidate befagyasztás (RC_FREEZE.json).
 *   node scripts/vk-release/rc-freeze.mjs --evidence=<evidence.json> [--check]
 * A befagyasztott commit az, amelyik ezt a fájlt tartalmazza (önmaga SHA-ját nem tartalmazhatja): a jegyzék a
 * kiindulási (szülő) commitot, a production alapot, a migrációs manifesztet és a releváns fájlok SHA256-át rögzíti.
 * A SHA256 szövegfájlnál LF-re normalizált tartalomra vonatkozik (sorvég-független), bináris fájlnál a nyers bájtokra.
 * --check: a munkakönyvtár fájljai egyeznek-e a rögzített SHA256-okkal (a master runner a worktree-ben ezzel ellenőrizhet).
 * Külső (jogi, szakmai, natív Windows) kaput NEM jelöl teljesítettnek – azok az external_blockers listában maradnak.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

const OUT = 'docs/vedett-karrier/release/RC_FREEZE.json'
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3)
// sorvég-független: Windows-checkout (core.autocrlf, .gitattributes text=auto) CRLF-et ír – szövegfájlnál LF-re normalizálva hash-elünk
const sha = (f) => { const b = readFileSync(f); const t = b.includes(0) ? b : Buffer.from(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1'); return createHash('sha256').update(t).digest('hex') }
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim()

const manifest = JSON.parse(readFileSync('supabase/test-env/karrier/MANIFEST.json', 'utf8'))
// F25: a befagyasztás lefedi az alkalmazáskódot (Karrier app/lib/components/API), az ÖSSZES migrációt, a teszteket, a futtatókat,
// a manifesteket (teszt-, migrációs, módszertani), a CI-munkafolyamatokat és a lockfile-okat
const files = git('ls-files', 'supabase/migrations', 'supabase/test-env/karrier', 'scripts/vk-test-env', 'scripts/vk-release',
  'scripts/e2e', 'package.json', 'package-lock.json', 'middleware.ts', 'next.config.mjs', 'next.config.js', 'next.config.ts', 'tsconfig.json',
  'app/vedett-karrier', 'app/api/vedett-karrier', 'app/admin/vedett-karrier', 'lib/vedett-karrier', 'components/vedett-karrier', '__tests__',
  // F45: az indulási delta és a 0a57e17 óta módosított közös fájlok is a befagyasztás részei
  'supabase/deploy', 'app/globals.css', 'components/HeaderClient.tsx', 'components/Footer.tsx', 'app/belepes', '.eslintrc.json',
  'docs/vedett-karrier/release/test-manifest.json', 'docs/vedett-karrier/reference/v06-methodology.json', 'docs/vedett-karrier/reference/v06-source-mapping.json',
  '.github/workflows/vk-linux-ci.yml', '.github/workflows/vk-windows-ci.yml')
  .split('\n').filter((f) => f && existsSync(f) && f !== OUT).sort()

if (process.argv.includes('--check')) {
  const fz = JSON.parse(readFileSync(OUT, 'utf8'))
  const bad = Object.entries(fz.files_sha256).filter(([f, h]) => !existsSync(f) || sha(f) !== h).map(([f]) => f)
  if (bad.length) { console.error(`RC_FREEZE: ${bad.length} eltérő fájl: ${bad.slice(0, 5).join(', ')}`); process.exit(1) }
  console.log(`RC_FREEZE rendben: ${Object.keys(fz.files_sha256).length} fájl SHA256 egyezik (alap: ${fz.parent_commit.slice(0, 7)})`); process.exit(0)
}

const evPath = arg('evidence'); if (!evPath) { console.error('--evidence=<json> kötelező'); process.exit(2) }
const ev = JSON.parse(readFileSync(evPath, 'utf8'))
const freeze = {
  status: 'FROZEN_RC',
  scope: 'Védett Karrier 1.0 (F8–F45) – PUBLIC LAUNCH Release Candidate (helyi/CI bizonyítékokkal; production telepítési engedélyt NEM jelent)',
  frozen_commit_rule: 'a befagyasztott commit az, amely ezt a fájlt bevezeti; minden későbbi változás új RC-t igényel',
  parent_commit: git('rev-parse', 'HEAD'),
  production_base_commit: '0a57e17a65cead2ac80b9f82a557ed6786d29d18',
  branch: 'claude/wizardly-ritchie-cqikhn',
  generated_at: new Date().toISOString(),
  migration_manifest: { order: manifest.order.map((o) => ({ id: o.id, path: o.path, sha256: existsSync(o.path) ? sha(o.path) : null })), excluded: manifest.excluded },
  evidence: ev.evidence,
  open_critical_items: ev.open_critical_items ?? [],
  reference_data_processed: 'a tulajdonosi futás igazolja (master-report: F8.4 + v0.6 import + v0.5/v0.6 referencia-E2E PASS) – a UAT-kapu ezt a futásból ellenőrzi',
  external_blockers: ev.external_blockers,
  files_sha256: Object.fromEntries(files.map((f) => [f, sha(f)])),
}
writeFileSync(OUT, JSON.stringify(freeze, null, 1) + '\n')
console.log(`RC_FREEZE.json: ${files.length} fájl, ${freeze.migration_manifest.order.length} manifesztlépés, alap ${freeze.parent_commit.slice(0, 7)}`)
