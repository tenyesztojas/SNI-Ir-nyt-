// A natív Windows E2E-futtató (run-e2e-windows.ps1) ugyanazokat a Karrier tesztcsomagokat futtatja, mint a Linux CI
// integrált blokkja (run-local-docker.sh, „F8–F21 integrált csomagok” szakasz) – egy új csomag nem maradhat ki Windows alól.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const linux = readFileSync('scripts/vk-test-env/run-local-docker.sh', 'utf8')
const win = readFileSync('scripts/vk-test-env/run-e2e-windows.ps1', 'utf8')

test('a Linux integrált blokk minden tesztszkriptje szerepel a Windows-futtatóban', () => {
  const start = linux.indexOf('# F8–F21 integrált csomagok')
  assert.ok(start > 0, 'nincs integrált blokk a Linux-futtatóban')
  const block = linux.slice(start)
  const scripts = [...new Set([...block.matchAll(/scripts\/(?:vk-test-env|e2e)\/[\w.-]+\.mjs/g)].map((m) => m[0]))]
    .filter((s) => !s.endsWith('/register.mjs'))
  assert.ok(scripts.length >= 20, `túl kevés szkript: ${scripts.length}`)
  const missing = scripts.filter((s) => !win.includes(s))
  assert.deepEqual(missing, [], `Windows alól hiányzik: ${missing.join(', ')}`)
})

test('Windows: az F21 negatív csomag nyitott HTTP-kapuval fut, az Edge az executablePath-os csomagoknak is beállítva', () => {
  assert.match(win, /\$env:VK_HTTP_GATE = 'open'/)
  assert.match(win, /\$env:VK_CHROMIUM_PATH = \$edge/)
})

test('a c1 E2E nem függ külső pdftotext/cat programtól (natív Windows)', () => {
  const c1 = readFileSync('scripts/vk-test-env/c1-header-pref-e2e.mjs', 'utf8')
  assert.doesNotMatch(c1, /execFileSync\(\s*'(pdftotext|cat)'/)
  assert.match(c1, /from '\.\/pdf-text\.mjs'/)
})
