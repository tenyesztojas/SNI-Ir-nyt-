// Regresszió (985429a production-rollback, 2026-12-22): a Zod 4 JIT-próbája (`Function("")`) a szigorú CSP alatt
// script-src eval sértést okozott. A kliensoldali indítófájl jitless módot állít be; a CSP nem kaphat 'unsafe-eval'-t.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('kliensoldali indítófájl: Zod jitless mód', () => {
  const s = readFileSync('instrumentation-client.ts', 'utf8')
  assert.match(s, /import \{ config \} from 'zod'/)
  assert.match(s, /config\(\{ jitless: true \}\)/)
})
test('production CSP: nincs unsafe-eval (a javítás nem a CSP lazításával történt)', () => {
  const m = readFileSync('middleware.ts', 'utf8')
  const prod = m.match(/:\s*`script-src 'self' 'nonce-\$\{nonce\}' 'strict-dynamic'[^`]*`;/)
  assert.ok(prod, 'production script-src sor'); assert.doesNotMatch(prod![0], /unsafe-eval/)
})
