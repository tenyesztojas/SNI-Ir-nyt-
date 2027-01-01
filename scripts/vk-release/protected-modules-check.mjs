#!/usr/bin/env node
/**
 * F31 – Védett Család és Védett Útvonal alapszintű non-regresszió (FAST_RELEASE_GATE és teljes mód).
 *  1. A védett modulok kódja bájtazonos a production commit (0a57e17) kódjával: `git diff --name-only` üres.
 *  2. A modulok saját egységtesztjei lefutnak; a sikertelenek halmaza ⊆ a production kódon is sikertelen alapvonal
 *     (docs/vedett-karrier/release/protected-modules-baseline.json). Új sikertelenség → FAIL. Az alapvonal nem bővíthető automatikusan.
 * Kilépés: 0 PASS · 1 FAIL · 2 hiba.
 */
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

export const PROTECTED_PATHS = ['app/csalad', 'app/vedett-utvonal', 'app/api/vedett-route', 'lib/family', 'lib/vedett-route', 'lib/rest-points',
  'components/family', 'components/vedett-utvonal', '__tests__/family', '__tests__/vedett-route', '__tests__/rest-points', '__tests__/hooks']
export const TEST_DIRS = ['__tests__/family', '__tests__/hooks', '__tests__/rest-points', '__tests__/vedett-route']

export function tapFailures(tap) {
  return [...new Set(tap.split(/\r?\n/).map(l => l.match(/^\s*not ok \d+ - (.+?)\s*(#.*)?$/)).filter(Boolean).map(m => m[1].trim()))]
}
export function judge({ diff, failing, baseline, counts }) {
  const extra = failing.filter(f => !baseline.includes(f))
  const ok = diff.length === 0 && extra.length === 0 && counts.pass > 0
  return { ok, extra, line: `VÉDETT MODULOK: ${ok ? 'PASS' : 'FAIL'} · production-diff: ${diff.length} fájl · tesztek: ${counts.pass} PASS, ${counts.fail} FAIL` +
    ` (ebből ismert production-alapvonal: ${counts.fail ? failing.length - extra.length : 0} név, új: ${extra.length})${extra.length ? ` · ÚJ: ${extra.slice(0, 5).join(' ¦ ')}` : ''}${diff.length ? ` · eltérő: ${diff.slice(0, 5).join(', ')}` : ''}` }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('protected-modules-check.mjs')) {
  try {
    const base = JSON.parse(readFileSync('docs/vedett-karrier/release/protected-modules-baseline.json', 'utf8'))
    const d = spawnSync('git', ['diff', '--name-only', base.production_commit, 'HEAD', '--', ...PROTECTED_PATHS], { encoding: 'utf8' })
    if (d.status !== 0) { console.log(`VÉDETT MODULOK: HIBA – git diff (${(d.stderr || '').trim().slice(0, 200)}); a production commit (${base.production_commit.slice(0, 7)}) elérhető?`); process.exit(2) }
    const diff = d.stdout.split(/\r?\n/).filter(Boolean)
    const files = TEST_DIRS.filter(x => existsSync(x)).flatMap(x => readdirSync(x).filter(f => /\.test\.tsx?$/.test(f)).map(f => join(x, f))).sort()
    const t = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 600000 })
    const tap = `${t.stdout}\n${t.stderr}`
    const num = k => Number((tap.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1] ?? 0)
    const r = judge({ diff, failing: tapFailures(tap), baseline: base.known_failing, counts: { pass: num('pass'), fail: num('fail') } })
    console.log(r.line)
    process.exit(r.ok ? 0 : 1)
  } catch (e) { console.log(`VÉDETT MODULOK: HIBA – ${e.message}`); process.exit(2) }
}
