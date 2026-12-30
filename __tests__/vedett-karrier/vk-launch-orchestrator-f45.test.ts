// F45 – egy jóváhagyásos publikálási orchestrátor: 18 lépés, dry-run nem ír, jóváhagyás nélkül STOP,
// nyitott kapunál kritikus hibára automatikus zárás, folytatás a DB-delta újrafuttatása nélkül, bizonyítékellenőrzés.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { plan, run, approvalText, checkBackupEvidence, checkRehearsalEvidence, PROD_REF, STAGE_TARGET, aboveCeiling, PRODUCTION_CEILING } from '../../scripts/vk-release/launch-orchestrator.mjs'

const RC = 'a'.repeat(40)
function fakeOps(over: Record<string, any> = {}) {
  const calls: string[] = []
  const ops: any = { emergencyClose: async () => { calls.push('CLOSE'); return { ok: true } }, saveState: () => {} }
  for (const s of plan({ openMode: 'PUBLIC_LAUNCH' })) ops[s.id] = async () => { calls.push(s.id); return over[s.id] ?? { ok: true } }
  return { ops, calls }
}

test('terv: pontosan 18 lépés, kötött sorrend; production-írás csak a db, push és (nyitáskor) open lépés', () => {
  const p = plan({ openMode: 'PUBLIC_LAUNCH' })
  assert.equal(p.length, 18); assert.deepEqual(p.map(s => s.n), Array.from({ length: 18 }, (_, i) => i + 1))
  assert.deepEqual(p.filter(s => s.write).map(s => s.id), ['db', 'push', 'open'])
  assert.deepEqual(plan({ openMode: 'CLOSED' }).filter(s => s.write).map(s => s.id), ['db', 'push'])
  assert.ok(p.findIndex(s => s.id === 'approval') < p.findIndex(s => s.id === 'db'), 'a jóváhagyás az első írás előtt')
  assert.ok(p.findIndex(s => s.id === 'db') < p.findIndex(s => s.id === 'push'), 'a DB-delta (régi kóddal kompatibilis) a kódpublikálás előtt')
  assert.equal(STAGE_TARGET.PUBLIC_LAUNCH, 'C-public'); assert.equal(STAGE_TARGET.LIMITED_PILOT, 'B-pilot')
})

test('dry-run: egyetlen író vagy írás utáni lépés sem fut', async () => {
  const { ops, calls } = fakeOps()
  const r = await run({ rc: RC, openMode: 'PUBLIC_LAUNCH', execute: false, ops })
  assert.equal(r.status, 'DRY_RUN_PASS')
  for (const id of ['db', 'push', 'open', 'deploy', 'smoke-new', 'smoke-open', 'ro-post']) assert.ok(!calls.includes(id), id)
  assert.ok(calls.includes('approval') && calls.includes('backup'))
})

test('végrehajtás: hibás/hiányzó jóváhagyás → STOP az első írás előtt', async () => {
  const { ops, calls } = fakeOps({ approval: { ok: false, why: 'nem egyezik' } })
  const r = await run({ rc: RC, openMode: 'PUBLIC_LAUNCH', execute: true, ops })
  assert.equal(r.status, 'STOP'); assert.equal(r.stoppedAt, 'approval'); assert.ok(!calls.includes('db') && !calls.includes('push'))
})

test('kritikus hiba a nyitás után → automatikus kapuzárás; nyitás előtti hibánál nincs zárás és nincs DB-visszaállítás', async () => {
  let f = fakeOps({ 'smoke-open': { ok: false, why: '500' } })
  let r = await run({ rc: RC, openMode: 'PUBLIC_LAUNCH', execute: true, ops: f.ops })
  assert.equal(r.stoppedAt, 'smoke-open'); assert.equal(r.closed, true); assert.equal(f.calls.at(-1), 'CLOSE')
  f = fakeOps({ deploy: { ok: false, why: 'timeout' } })
  r = await run({ rc: RC, openMode: 'PUBLIC_LAUNCH', execute: true, ops: f.ops })
  assert.equal(r.stoppedAt, 'deploy'); assert.equal(r.closed, false); assert.ok(!f.calls.includes('CLOSE') && !f.calls.includes('open'))
})

test('folytatás: a már PASS lépések (köztük a DB-delta) nem futnak újra', async () => {
  const { ops, calls } = fakeOps()
  const r = await run({ rc: RC, openMode: 'CLOSED', execute: true, ops, state: { done: ['rc', 'git', 'env', 'gate', 'ro-pre', 'backup', 'rehearsal', 'approval', 'db'] } })
  assert.equal(r.status, 'PASS'); assert.ok(!calls.includes('db')); assert.ok(calls.includes('push'))
})

test('bizonyítékok és jóváhagyási szöveg', () => {
  const now = Date.parse('2027-01-02T12:00:00Z')
  assert.deepEqual(checkBackupEvidence({ project_ref: PROD_REF, backup_id: 'vk-x', restore_tested: true, created_at: '2027-01-02T01:00:00Z' }, now), [])
  assert.match(checkBackupEvidence({ project_ref: PROD_REF, backup_id: 'vk-x', restore_tested: true, created_at: '2026-12-30T01:00:00Z' }, now).join(), /nem friss/)
  assert.match(checkBackupEvidence({ project_ref: 'csyjctsgmmxubibwrapv', backup_id: 'x', restore_tested: false, created_at: '2027-01-02T11:00:00Z' }, now).join(), /production.*visszaállítási/)
  assert.deepEqual(checkRehearsalEvidence({ delta_sha256: 'd', result: 'PASS', category: 'ALT-DOCKER-PARITY' }, 'd'), [])
  assert.match(checkRehearsalEvidence({ delta_sha256: 'x', result: 'PASS', category: 'ALT-DOCKER-PARITY' }, 'd').join(), /más delta/)
  const t = approvalText({ rc: RC, deltaSha: 'd'.repeat(64), openMode: 'PUBLIC_LAUNCH', backupId: 'vk-1' })
  assert.match(t, new RegExp(RC)); assert.match(t, /PUBLIC_LAUNCH/); assert.match(t, /vk-1/); assert.match(t, /adatbázis-visszaállítás nem automatikus/)
})

test('érvénytelen bemenet: rossz sha vagy ismeretlen mód elutasítva', async () => {
  await assert.rejects(run({ rc: 'abc', ops: fakeOps().ops }), /40 jegyű/)
  await assert.rejects(run({ rc: RC, openMode: 'EMERGENCY_RESTRICTED', ops: fakeOps().ops }), /ismeretlen üzemmód/)
})

test('production-plafon: a kód plafonja fölötti mód (LIMITED_PILOT, PUBLIC_LAUNCH) nem nyitható kódváltozás nélkül', async () => {
  const gate = readFileSync('lib/vedett-karrier/gates/launch-gate.ts', 'utf8')
  assert.match(gate, new RegExp(`PRODUCTION_CEILING: LaunchMode = '${PRODUCTION_CEILING}'`), 'az orchestrátor plafonja egyezik a kódéval')
  assert.equal(aboveCeiling('PUBLIC_BROWSE'), false); assert.equal(aboveCeiling('PUBLIC_INFORMATION'), false)
  assert.equal(aboveCeiling('LIMITED_PILOT'), true); assert.equal(aboveCeiling('PUBLIC_LAUNCH'), true)
  const src = readFileSync('scripts/vk-release/launch-orchestrator.mjs', 'utf8')
  assert.match(src, /if \(aboveCeiling\(openMode\)\) return \{ ok: false/)
  assert.match(src, /hl\.server_mode === openMode/)
})
