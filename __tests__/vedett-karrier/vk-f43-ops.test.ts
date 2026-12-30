// F43 – üzemeltetési eszközök tiszta logikája: üzemmód-értékelés, migrációs SHA-drift, diagnosztikai maszkolás, dry-run invariánsok.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import * as ops from '../../scripts/vk-ops/lib.mjs'
import { LAUNCH_MODES } from '../../lib/vedett-karrier/gates/launch-gate.ts'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')

test('az ops üzemmódlistája azonos a központi kapuéval', () => assert.deepEqual(ops.LAUNCH_MODES, [...LAUNCH_MODES]))
test('evaluateLaunchMode: production – zárt kapuk + CLOSED/PUBLIC_BROWSE/EMERGENCY rendben', () => {
  const closed = { personal_features_enabled: false, employer_registration_enabled: false, pilot_enabled: false }
  for (const m of ['CLOSED', 'PUBLIC_INFORMATION', 'PUBLIC_BROWSE', 'EMERGENCY_RESTRICTED']) assert.equal(ops.evaluateLaunchMode(m, closed, 'production').ok, true, m)
  for (const m of ['LIMITED_PILOT', 'PUBLIC_LAUNCH', 'OPEN']) assert.equal(ops.evaluateLaunchMode(m, closed, 'production').ok, false, m)
  assert.equal(ops.evaluateLaunchMode('CLOSED', { ...closed, pilot_enabled: true }, 'production').ok, false)
  const missing = ops.evaluateLaunchMode(null, closed, 'production')
  assert.equal(missing.ok, true); assert.equal(missing.issues[0].severity, 'warn')
})
test('evaluateLaunchMode: helyi profil – nyitott kapuk megengedettek, ismeretlen mód kritikus', () => {
  assert.equal(ops.evaluateLaunchMode('PUBLIC_LAUNCH', { personal_features_enabled: true }, 'local').ok, true)
  assert.equal(ops.evaluateLaunchMode('public_launch', {}, 'local').ok, false)
})
test('compareMigrationShas: egyezés, eltérés, ellenőrizhetetlen, hiányzó, csak-naplóban', () => {
  const repo = [
    { file: '20260101000000_vedett_karrier_a.sql', version: '20260101000000', sha256: sha('A') },
    { file: '20260101000001_vedett_karrier_b.sql', version: '20260101000001', sha256: sha('B') },
    { file: '20260101000002_vedett_karrier_c.sql', version: '20260101000002', sha256: sha('C') },
    { file: '20260101000003_vedett_karrier_d.sql', version: '20260101000003', sha256: sha('D') },
    { file: '20260101000004_vedett_karrier_e.sql', version: '20260101000004', sha256: sha('E') },
  ]
  const log = [
    { version: '20260101000000', statements: ['A'] }, { version: '20260101000001', statements: ['B módosítva'] },
    { version: '20260101000002', statements: null }, { version: '20260101000003', statements: ['D1', 'D2'] }, { version: '20991231000000', statements: ['X'] },
  ]
  const r = ops.compareMigrationShas(repo, log, sha)
  assert.deepEqual(r.counts, { match: 1, mismatch: 1, unverifiable: 2, not_in_log: 1, log_only: 1 })
  assert.equal(r.ok, false)
  assert.equal(ops.compareMigrationShas(repo.slice(0, 1), log.slice(0, 1), sha).ok, true)
})
test('maskDiagnostics: titok kulcsnév szerint, e-mail/UUID/JWT/token szövegben, beágyazva is', () => {
  const m = ops.maskDiagnostics({ VK_TEST_SERVICE_ROLE_KEY: 'eyJabc.def.ghi-secret', nested: [{ msg: 'user a@b.hu 3f2b8c1e-1a2b-4c3d-8e9f-0123456789ab eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.dozjgNryP4J3jVm' }],
    url: 'postgres://postgres:titok@127.0.0.1:5432/postgres', n: 5, b: true })
  const s = JSON.stringify(m)
  assert.doesNotMatch(s, /secret|a@b\.hu|3f2b8c1e|titok|eyJhbGci/)
  assert.equal(m.n, 5); assert.equal(m.b, true)
})
test('vk-ops: az új parancsok csak olvasnak (READ ONLY munkamenet, nincs DELETE/UPDATE/INSERT a parancsokban)', () => {
  const s = readFileSync('scripts/vk-ops/vk-ops.mjs', 'utf8')
  assert.match(s, /set default_transaction_read_only = on/)
  for (const cmd of ["'launch-mode'()", "'migration-drift'()", 'async diagnose()']) assert.ok(s.includes(cmd), cmd)
  const body = s.slice(s.indexOf("async 'launch-mode'()"), s.indexOf('CHECKS.readiness'))
  assert.doesNotMatch(body, /\b(delete from|update \w+ set|insert into|truncate)\b/i)
  assert.match(s, /'launch-mode', 'reference'/); assert.match(s, /'migration-drift', 'drift'/)
})
test('nincs új production-cron (vercel.json Karrier-cron nélkül)', () => {
  const v = JSON.parse(readFileSync('vercel.json', 'utf8'))
  assert.equal((v.crons ?? []).some((c: { path: string }) => /karrier|vk-/i.test(c.path)), false)
})
