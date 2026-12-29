// F25.4: a munkáltatói E2E korlátozott, idempotens infrastruktúra-helyreállítása
import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error – .mjs modul típus nélkül
import { isTransient, withInfraRetry } from '../../scripts/e2e/_infra-retry.mjs'

const quiet = { log: () => {}, sleep: async () => {} }
const e504 = Object.assign(new Error('{}'), { name: 'AuthRetryableFetchError', status: 504 })

test('átmeneti hiba: 504/AuthRetryableFetchError/hálózat igen; 400/422/üzleti hiba nem', () => {
  assert.equal(isTransient(e504), true)
  assert.equal(isTransient({ status: 502 }), true)
  assert.equal(isTransient(new Error('fetch failed')), true)
  assert.equal(isTransient({ status: 422, message: 'User already registered' }), false)
  assert.equal(isTransient(new Error('assertion')), false)
})

test('legfeljebb maxAttempts kísérlet, utána infra-hibával FAIL (nincs korlátlan ismétlés)', async () => {
  let n = 0; const events: unknown[] = []
  await assert.rejects(withInfraRetry('createUser', async () => { n++; throw e504 }, { ...quiet, events, maxAttempts: 3 }), (e: any) => e.infra === true && /3 kísérlet/.test(e.message))
  assert.equal(n, 3); assert.equal(events.length, 3)
  await assert.rejects(withInfraRetry('x', async () => 1, { ...quiet, maxAttempts: 0 }), /nincs korlátlan/)
  await assert.rejects(withInfraRetry('x', async () => 1, { ...quiet, maxAttempts: 99 }), /nincs korlátlan/)
})

test('idempotencia: ismétlés előtt ellenőrzi, hogy az előző kérés már létrehozta-e – ha igen, nem hoz létre újat', async () => {
  let creates = 0; const events: any[] = []
  const r = await withInfraRetry('createUser', async () => { creates++; throw e504 }, { ...quiet, events, exists: async () => ({ user: { id: 'u1' } }) })
  assert.deepEqual(r, { user: { id: 'u1' } }); assert.equal(creates, 1); assert.equal(events[0].recovered_existing, true)
})

test('nem átmeneti hiba azonnal továbbdobva, ismétlés nélkül; siker esetén nincs esemény', async () => {
  let n = 0
  await assert.rejects(withInfraRetry('createUser', async () => { n++; throw Object.assign(new Error('dup'), { status: 422 }) }, quiet), /dup/)
  assert.equal(n, 1)
  const events: unknown[] = []
  assert.equal(await withInfraRetry('ok', async () => 7, { ...quiet, events }), 7); assert.equal(events.length, 0)
  let k = 0
  assert.equal(await withInfraRetry('flaky', async () => { if (++k < 2) throw e504; return 'ok' }, { ...quiet, events }), 'ok'); assert.equal(events.length, 1)
})
