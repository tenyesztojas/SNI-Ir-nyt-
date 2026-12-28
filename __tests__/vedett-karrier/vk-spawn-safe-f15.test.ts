import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { plan, quoteWin, spawnSyncSafe, resolveNpmCli } from '../../scripts/vk-release/spawn-safe.mjs'

const WIN_NODE = 'C:\\Program Files\\nodejs\\node.exe'
const winHas = (set: string[]) => ({ execPath: WIN_NODE, env: {}, exists: (p: string) => set.includes(p) })

test('F15.2: node minden platformon process.execPath-szal, shell nélkül (Windows gyökérok: node → node.cmd)', () => {
  assert.deepEqual(plan('node', ['-e', 'x'], 'win32', winHas([])), { file: WIN_NODE, args: ['-e', 'x'], shell: false })
  assert.deepEqual(plan('node', ['a b'], 'linux', { execPath: '/usr/bin/node' }), { file: '/usr/bin/node', args: ['a b'], shell: false })
})

test('F15.2: npm/npx Windows-on shell nélkül, az npm saját CLI-szkriptjével; git közvetlenül (nem git.cmd)', () => {
  const npmCli = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js', npxCli = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npx-cli.js'
  assert.deepEqual(plan('npm', ['audit', '--omit=dev', '--json'], 'win32', winHas([npmCli])), { file: WIN_NODE, args: [npmCli, 'audit', '--omit=dev', '--json'], shell: false })
  assert.deepEqual(plan('npx', ['tsc', '--noEmit'], 'win32', winHas([npxCli])), { file: WIN_NODE, args: [npxCli, 'tsc', '--noEmit'], shell: false })
  assert.deepEqual(plan('git', ['push', 'origin', 'x'], 'win32', winHas([])), { file: 'git', args: ['push', 'origin', 'x'], shell: false })
  assert.deepEqual(plan('npx', ['tsc', '--noEmit', '-p', '.'], 'linux'), { file: 'npx', args: ['tsc', '--noEmit', '-p', '.'], shell: false })
  // npm_execpath (npm-szkriptből indítva) elsőbbséget kap
  const alt = 'D:\\nvm\\v24\\node_modules\\npm\\bin\\npm-cli.js'
  assert.equal(resolveNpmCli('npx', { platform: 'win32', execPath: WIN_NODE, env: { npm_execpath: alt }, exists: (p: string) => p === alt.replace('npm-cli', 'npx-cli') }), alt.replace('npm-cli', 'npx-cli'))
})

test('F15.2: tartalék (nincs npm-cli.js): egyetlen idézett parancssor tömb nélkül (nincs DEP0190), metakarakter elutasítva', () => {
  assert.deepEqual(plan('npm', ['audit', '--omit=dev', '--json'], 'win32', winHas([])), { file: 'npm.cmd audit --omit=dev --json', args: [], shell: true })
  assert.equal(quoteWin('C:\\Program Files\\x'), '"C:\\Program Files\\x"')
  for (const bad of ['a&b', 'x|y', '"q"', '%PATH%', 'a\nb', 'a\rb', '^x', '<in', '>out', '!v!']) {
    assert.throws(() => quoteWin(bad), /nem biztonságos/)
    assert.throws(() => plan('npm', ['run', bad], 'win32', winHas([])), /nem biztonságos/)
  }
})

test('F15.2: valódi futtatás – kilépési kód és kimenet megmarad, DEP0190 figyelmeztetés nincs', () => {
  const r = spawnSyncSafe('node', ['-e', 'process.stdout.write(String(1+1));process.exit(3)'], { encoding: 'utf8' })
  assert.equal(r.status, 3); assert.equal(r.stdout, '2'); assert.doesNotMatch(String(r.stderr), /DEP0190/)
})

test('F15.2 negatív: szóköz, idézőjel, százalék, & és | szó szerint jut át – nincs shell-értelmezés, nincs injektálás', () => {
  const evil = 'a b "c" %PATH% & echo PWNED | x ^ < > !v! ; $(id) `id`'
  const r = spawnSyncSafe('node', ['-e', 'process.stdout.write(process.argv[1]);process.stderr.write("E");process.exit(4)', evil], { encoding: 'utf8', shell: true } as object)
  assert.equal(r.status, 4); assert.equal(r.stdout, evil); assert.equal(r.stderr, 'E')
})

test('F15.2: a release-szkriptekben nem maradt shell:true + argumentumtömb', () => {
  for (const f of ['scripts/vk-release/readiness.mjs', 'scripts/vk-release/dep-gate.mjs', 'scripts/vk-release/push-ff.mjs', 'scripts/vk-release/resume.mjs'])
    assert.doesNotMatch(readFileSync(f, 'utf8'), /shell:\s*(true|win|process\.platform)/, f)
})
