// F27 – megszakítástűrő tesztvégrehajtás: korlátos várakozás, atomi folyamatos eredménymentés (első hiba megőrzése),
// kemény határidő (WATCHDOG, 124), és a futtatók/tesztek bekötése (statikus őrök).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { withTimeout, ResultLog, atomicWriteJson } from '../../scripts/vk-test-env/_watchdog.mjs'

test('withTimeout: a függő ígéret időkorláttal, érthető hibával bukik; a gyors ígéret eredménye változatlan', async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 50, 'függő művelet'), (e: any) => e.code === 'VK_TIMEOUT' && /függő művelet/.test(e.message))
  assert.equal(await withTimeout(Promise.resolve(7), 1000, 'gyors'), 7)
  await assert.rejects(withTimeout(Promise.reject(new Error('eredeti')), 1000, 'x'), /eredeti/)
})

test('ResultLog: minden eset után atomi írás; az első FAIL megmarad egy későbbi PASS (újrapróba) után is', () => {
  const d = mkdtempSync(join(tmpdir(), 'vk-f27-')), f = join(d, 'r', 'results.json')
  const l = new ResultLog(f, { suite: 'x' })
  l.add('a', true); assert.equal(JSON.parse(readFileSync(f, 'utf8')).total, 1)
  l.add('b', false, 'első hiba'); l.add('b', true)
  const j = JSON.parse(readFileSync(f, 'utf8'))
  assert.equal(j.status, 'RUNNING'); assert.equal(j.first_failure.name, 'b'); assert.equal(j.first_failure.why, 'első hiba'); assert.equal(j.fail, 1)
  assert.deepEqual(readdirSync(join(d, 'r')), ['results.json'], 'nem marad ideiglenes fájl')
  atomicWriteJson(f, { ok: 1 }); assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), { ok: 1 })
})

test('előtöltött kemény határidő: WATCHDOG-sor az utolsó megkezdett esettel, takarítás, 124-es kilépés', () => {
  const d = mkdtempSync(join(tmpdir(), 'vk-f27w-')), marker = join(d, 'takaritva')
  const code = `import { caseStart, onWatchdog } from '${new URL('../../scripts/vk-test-env/_watchdog.mjs', import.meta.url).href}'
import { writeFileSync } from 'node:fs'
onWatchdog(() => writeFileSync(${JSON.stringify(marker)}, '1')); caseStart('[mobil] admin /lehetosegek'); setInterval(() => {}, 1000)`
  const r = spawnSync(process.execPath, ['--import', new URL('../../scripts/vk-test-env/_watchdog.mjs', import.meta.url).href, '--input-type=module', '-e', code],
    { env: { ...process.env, VK_E2E_MAX_SEC: '1' }, encoding: 'utf8', timeout: 20000 })
  assert.equal(r.status, 124, r.stdout + r.stderr)
  assert.match(r.stdout, /START \[mobil\] admin \/lehetosegek/); assert.match(r.stdout, /WATCHDOG: 1 s után leállítva – utolsó megkezdett eset: \[mobil\] admin \/lehetosegek/)
  assert.ok(existsSync(marker), 'a takarítás lefutott')
})

test('bekötés: admin E2E korlátos evaluate/navigáció + folyamatos eredmény; Windows-futtató watchdog-előtöltés, korlátos leállítás, életjel, QuickEdit', () => {
  const adm = readFileSync('scripts/vk-test-env/admin-pilot-browser-e2e.mjs', 'utf8')
  assert.match(adm, /withTimeout\(page\.evaluate/); assert.match(adm, /setDefaultNavigationTimeout\(45000\)/); assert.match(adm, /new ResultLog\(/); assert.match(adm, /caseStart\(label\)/)
  const win = readFileSync('scripts/vk-test-env/run-e2e-windows.ps1', 'utf8')
  assert.match(win, /--import \.\/scripts\/vk-test-env\/_watchdog\.mjs/); assert.match(win, /Invoke-VkSupervised \$name \$cmdline/); assert.doesNotMatch(win, /taskkill/, 'F28: a leállítás Job Objecttel, nem taskkill-lel'); assert.match(win, /e2e-heartbeat\.json/); assert.match(win, /Disable-VkQuickEdit/)
  assert.doesNotMatch(win, /& taskkill\.exe \/PID \$p\.Id \/T \/F 2>\$null \| Out-Null/, 'korlátlan taskkill nem maradhat')
  const m = readFileSync('scripts/vk-test-env/vk-master-runner.ps1', 'utf8'); assert.match(m, /Heartbeat-Info/); assert.match(m, /Disable-VkQuickEdit/)
  assert.match(readFileSync('scripts/vk-release/rc-launch-template.ps1', 'utf8'), /Disable-VkQuickEdit/)
  assert.match(readFileSync('scripts/vk-release/build-rc-package.sh', 'utf8'), /_quickedit\.ps1 scripts\/vk-test-env\/_vkproc\.ps1 scripts\/vk-test-env\/e2e-groups\.mjs/)
})
