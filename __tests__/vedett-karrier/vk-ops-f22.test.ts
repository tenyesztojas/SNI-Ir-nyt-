// F22 – üzemeltetési automatizáció tiszta logikája (scripts/vk-ops/lib.mjs): célpont-védelem, dry-run kényszer,
// funkciókapu-profil, konfigurációs eltérés, cron-ellenőrzés, hibaösszesítés, mentési bizonyíték, migrációs állapot.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import * as ops from '../../scripts/vk-ops/lib.mjs'

test('célpont: production URL és adatbázis-URL mindig elutasítva, akkor is, ha a ref „engedélyezett”', () => {
  const env = { VK_TEST_PROJECT_REF: 'swrhxhbjkrbjrhlcepjb' }
  assert.equal(ops.classifyTarget(['https://swrhxhbjkrbjrhlcepjb.supabase.co'], env).ok, false)
  assert.equal(ops.classifyTarget(['postgres://postgres:x@db.swrhxhbjkrbjrhlcepjb.supabase.co:5432/postgres'], env).ok, false)
  assert.equal(ops.classifyTarget(['https://csyjctsgmmxubibwrapv.supabase.co'], { VK_TEST_PROJECT_REF: 'csyjctsgmmxubibwrapv' }).ok, false)
})
test('célpont: loopback rendben; idegen host, üres lista, VERCEL_ENV=production elutasítva', () => {
  assert.equal(ops.classifyTarget(['http://127.0.0.1:55321', 'postgres://p:x@127.0.0.1:55322/postgres']).ok, true)
  assert.equal(ops.classifyTarget(['https://example.com']).ok, false)
  assert.equal(ops.classifyTarget([]).ok, false)
  assert.equal(ops.classifyTarget(['http://127.0.0.1:1'], { VERCEL_ENV: 'production' }).ok, false)
  assert.equal(ops.classifyTarget(['https://abcdefghijklmnopqrst.supabase.co'], { VK_TEST_PROJECT_REF: 'abcdefghijklmnopqrst' }).ok, true)
})
test('dry-run kényszer: --apply / --force / --delete elutasítva', () => {
  for (const a of ['--apply', '--force', '--delete', '--no-dry-run']) assert.throws(() => ops.assertDryRunOnly(['expired', a]), /dry-run/)
  assert.equal(ops.assertDryRunOnly(['retention', '--out=x.json']), true)
})
test('funkciókapuk: production-profilban bármely nyitott kapu kritikus; hiányzó sor fail-closed figyelmeztetés', () => {
  const open = ops.evaluateGates([{ key: 'personal_features_enabled', enabled: true }, { key: 'employer_registration_enabled', enabled: false }, { key: 'pilot_enabled', enabled: false }], 'production')
  assert.equal(open.ok, false); assert.equal(open.issues[0].severity, 'critical')
  const closed = ops.evaluateGates([{ key: 'personal_features_enabled', enabled: false }, { key: 'employer_registration_enabled', enabled: false }], 'production')
  assert.equal(closed.ok, true); assert.ok(closed.issues.some((i: { key: string }) => i.key === 'pilot_enabled'))
  assert.equal(ops.evaluateGates([{ key: 'personal_features_enabled', enabled: true }], 'local').ok, true)
})
test('konfigurációs eltérés: titok értéke nem kerül a jelentésbe', () => {
  const r = ops.detectConfigDrift({ SUPABASE_SERVICE_ROLE_KEY: undefined, RATE_LIMIT_ENV: 'production' }, { SUPABASE_SERVICE_ROLE_KEY: 'eyJsecretsecret', RATE_LIMIT_ENV: 'development' })
  assert.equal(r.ok, false)
  assert.ok(!JSON.stringify(r).includes('eyJsecretsecret'))
  assert.equal(ops.detectConfigDrift({ A: (v: string) => v !== 'true' }, { A: 'false' }).ok, true)
})
test('cronok: a repó vercel.json-jában nincs Karrier-ütemezés, a meglévő (Útvonal/Akadémia) cronok megvannak', () => {
  const r = ops.checkCrons(JSON.parse(readFileSync('vercel.json', 'utf8')))
  assert.equal(r.ok, true); assert.deepEqual(r.missing_foreign, [])
  assert.equal(ops.checkCrons({ crons: [{ path: '/api/cron/vk-retention' }] }).ok, false)
})
test('hibaösszesítés: csoportosít útvonal szerint, az azonosítókat és titkokat kiszűri', () => {
  const s = ops.summarizeErrors([
    ' ⨯ Error: getJobRoleById: invalid input /vedett-karrier/kompatibilitas/11111111-2222-4333-8444-555555555555 user a@b.hu eyJaaaaaaaaaaaa.bbbb.cccc',
    ' ⨯ Error: getJobRoleById: invalid input /vedett-karrier/kompatibilitas/21111111-2222-4333-8444-555555555555',
    'GET /vedett-karrier 200 in 12ms',
  ])
  assert.equal(s.total, 2); assert.equal(s.groups.length, 1); assert.equal(s.groups[0].count, 2)
  assert.match(s.groups[0].route, /:id/); assert.ok(!/eyJ|a@b\.hu|1111-2222/.test(s.groups[0].sample))
})
test('mentési bizonyíték: kor, hiányzó fájl és ellenőrzőösszeg-eltérés', () => {
  const now = Date.parse('2026-12-29T12:00:00Z')
  const man = { created_at: '2026-12-29T02:00:00Z', files: [{ path: 'db.dump', sha256: 'aa', bytes: 10 }] }
  assert.equal(ops.evaluateBackupEvidence(man, { 'db.dump': 'aa' }, { now }).ok, true)
  assert.equal(ops.evaluateBackupEvidence(man, { 'db.dump': 'bb' }, { now }).ok, false)
  assert.equal(ops.evaluateBackupEvidence(man, {}, { now }).ok, false)
  assert.equal(ops.evaluateBackupEvidence({ ...man, created_at: '2026-12-26T00:00:00Z' }, { 'db.dump': 'aa' }, { now }).ok, false)
  assert.equal(ops.evaluateBackupEvidence(null, {}, { now }).ok, false)
})
test('migrációk: függő Karrier-migráció és hiányzó kulcsobjektum jelzése', () => {
  const files = ['20261215000000_vedett_karrier_legal_consent.sql', '20261229000500_vedett_karrier_f21_security_hardening.sql', '20261006_vedett_route_x.sql']
  const r = ops.compareMigrations(files, ['20261215000000'], { 'F21': false })
  assert.deepEqual(r.pending, ['20261229000500_vedett_karrier_f21_security_hardening.sql']); assert.deepEqual(r.missing_objects, ['F21']); assert.equal(r.ok, false)
  assert.equal(ops.compareMigrations(files, [], { a: true }).ok, true)
})
test('readiness: kihagyott ellenőrzés nem lehet „kész”', () => {
  assert.equal(ops.releaseReadiness({ a: { ok: true }, b: { skipped: true } }).ok, false)
  assert.equal(ops.releaseReadiness({ a: { ok: true }, b: { ok: false } }).verdict, 'NEM KÉSZ')
  assert.equal(ops.releaseReadiness({ a: { ok: true } }).ok, true)
})
