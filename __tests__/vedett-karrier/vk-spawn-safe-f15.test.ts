import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { plan, quoteWin, spawnSyncSafe } from '../../scripts/vk-release/spawn-safe.mjs'

test('F15.2: Windows alatt egyetlen parancssor, argumentumtömb nélkül (nincs DEP0190); máshol shell nélkül', () => {
  assert.deepEqual(plan('npm', ['audit', '--omit=dev', '--json'], 'win32'), { file: 'npm.cmd audit --omit=dev --json', args: [], shell: true })
  assert.deepEqual(plan('npx', ['tsc', '--noEmit', '-p', '.'], 'linux'), { file: 'npx', args: ['tsc', '--noEmit', '-p', '.'], shell: false })
  assert.equal(quoteWin('C:\\Program Files\\x'), '"C:\\Program Files\\x"')
  for (const bad of ['a&b', 'x|y', '"q"', '%PATH%', 'a\nb', '^x', '<in']) assert.throws(() => quoteWin(bad), /nem biztonságos/)
})

test('F15.2: valódi futtatás – kilépési kód és kimenet megmarad, DEP0190 figyelmeztetés nincs', () => {
  const r = spawnSyncSafe('node', ['-e', 'process.stdout.write(String(1+1));process.exit(3)'], { encoding: 'utf8' })
  assert.equal(r.status, 3); assert.equal(r.stdout, '2'); assert.doesNotMatch(String(r.stderr), /DEP0190/)
})

test('F15.2: a release-szkriptekben nem maradt shell:true + argumentumtömb', () => {
  for (const f of ['scripts/vk-release/readiness.mjs', 'scripts/vk-release/dep-gate.mjs'])
    assert.doesNotMatch(readFileSync(f, 'utf8'), /shell:\s*(true|win|process\.platform)/, f)
})
