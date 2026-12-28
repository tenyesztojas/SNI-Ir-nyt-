import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

// Valódi natív Node-folyamat (kapcsolók nélkül), ugyanazzal a regisztrációval, mint az f11-f13-db-test.mjs.
const CHAIN = ['lib/vedett-karrier/employer/completion.ts', 'lib/vedett-karrier/employer/quality.ts', 'lib/vedett-karrier/seed/vkmm-seed.ts', '__tests__/vedett-karrier/fixtures/synthetic-workplaces.ts']

test('F11–F13 ESM-lánc: a tranzitív kiterjesztés nélküli importok natív Node-ban feloldódnak (loader-regisztráció)', () => {
  const src = `import { register } from 'node:module'; import { pathToFileURL } from 'node:url'; import { resolve } from 'node:path'
register('./scripts/vk-test-env/render/tsx-loader.mjs', pathToFileURL(resolve('x')).href)
const files = ${JSON.stringify(CHAIN)}; const out = []
for (const f of files) { const m = await import(pathToFileURL(resolve(f)).href); out.push(Object.keys(m).length) }
const { computeProfileCompletionPct } = await import(pathToFileURL(resolve(files[0])).href)
process.stdout.write(JSON.stringify({ out, fn: typeof computeProfileCompletionPct }))`
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', src], { encoding: 'utf8', timeout: 60000 })
  assert.equal(r.status, 0, r.stderr); const j = JSON.parse(r.stdout)
  assert.ok(j.out.every((n: number) => n > 0)); assert.equal(j.fn, 'function')
})

test('F11–F13 ESM-lánc: loader nélkül a natív Node ténylegesen ERR_MODULE_NOT_FOUND-ot ad (a gyökérok reprodukálva)', () => {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e',
    `import { pathToFileURL } from 'node:url'; import { resolve } from 'node:path'; await import(pathToFileURL(resolve('${CHAIN[0]}')).href)`], { encoding: 'utf8', timeout: 60000 })
  assert.notEqual(r.status, 0); assert.match(r.stderr, /ERR_MODULE_NOT_FOUND/)
})

test('F11–F13: a DB-teszt a dinamikus importok ELŐTT regisztrálja a loadert, és a Windows-futtató is megadja', () => {
  const s = readFileSync('scripts/vk-test-env/f11-f13-db-test.mjs', 'utf8')
  const reg = s.indexOf("register('./render/tsx-loader.mjs', import.meta.url)"), imp = s.indexOf('await import(')
  assert.ok(reg > 0 && imp > reg)
  assert.match(readFileSync('scripts/vk-test-env/run-e2e-windows.ps1', 'utf8'), /--import \.\/scripts\/vk-test-env\/render\/register\.mjs scripts\/vk-test-env\/f11-f13-db-test\.mjs/)
})
