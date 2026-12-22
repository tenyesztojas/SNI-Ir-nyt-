import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { nextAction } from '../../scripts/vk-release/resume-machine.mjs'

const RC = '0a57e17a65cead2ac80b9f82a557ed6786d29d18', BASE = '1f7170ce54a9d0000000000000000000000000aa', OTHER = 'f'.repeat(40)
const base = { rc: RC, prodBase: BASE, db: 'complete', remoteMain: BASE, rcContainsRemote: true }

test('A szakasz valódi esete: DB kész, push elakadt workflow-jogosultság miatt → STOP, DB nem fut újra', () => {
  const r = nextAction({ ...base, pushError: { code: 'WORKFLOW_SCOPE', retryable: false } })
  assert.equal(r.step, 'X2_PUSH'); assert.equal(r.stop, true); assert.match(r.reason, /workflow/)
  assert.notEqual(r.action, 'APPLY_DB_RELEASE')
})

test('teljes folytatási út a DB_APPLIED állapotból a DONE-ig', () => {
  assert.equal(nextAction(base).action, 'PUSH_FF')
  assert.equal(nextAction({ ...base, pushError: { code: 'NETWORK', retryable: true } }).action, 'RETRY_PUSH_FF')
  const pushed = { ...base, remoteMain: RC }
  assert.equal(nextAction(pushed).action, 'WAIT_FOR_DEPLOYMENT')
  assert.equal(nextAction({ ...pushed, vercel: { sha: RC, state: 'BUILDING', isProduction: false } }).action, 'WAIT_FOR_READY')
  assert.equal(nextAction({ ...pushed, vercel: { sha: RC, state: 'READY', isProduction: false } }).action, 'PROMOTE_RC')
  const live = { ...pushed, vercel: { sha: RC, state: 'READY', isProduction: true }, prevProductionDeployment: 'dpl_prev' }
  assert.equal(nextAction(live).action, 'RUN_SMOKE')
  assert.equal(nextAction({ ...live, smoke: 'pass', monitorMinutes: 10 }).action, 'MONITOR')
  assert.deepEqual(nextAction({ ...live, smoke: 'pass', monitorMinutes: 30 }), { step: 'DONE', action: 'NONE', reason: 'minden lépés teljesült' })
})

test('invariánsok: részleges DB, ismeretlen DB, eltérő main, inkonzisztencia → STOP; force soha', () => {
  assert.equal(nextAction({ ...base, db: 'partial' }).stop, true)
  assert.equal(nextAction({ ...base, db: null }).stop, true)
  assert.equal(nextAction({ ...base, remoteMain: OTHER, rcContainsRemote: false }).stop, true)
  assert.equal(nextAction({ ...base, db: 'none', remoteMain: RC }).stop, true, 'kód élesben, DB nélkül')
  assert.equal(nextAction({ ...base, db: 'none' }).action, 'APPLY_DB_RELEASE')
  assert.equal(nextAction({ ...base, rc: 'rövid' }).stop, true)
  const all = [base, { ...base, remoteMain: RC }, { ...base, pushError: { code: 'NON_FAST_FORWARD', retryable: false } }]
  for (const f of all) assert.doesNotMatch(JSON.stringify(nextAction(f)), /FORCE/i)
  assert.equal(nextAction({ ...base, pushError: { code: 'NON_FAST_FORWARD', retryable: false } }).stop, true)
})

test('hibakezelés: deployment hiba → STOP; smoke-hiba / futásidejű hiba → csak kód-rollback, DB-visszaállítás soha', () => {
  const pushed = { ...base, remoteMain: RC }
  assert.equal(nextAction({ ...pushed, vercel: { sha: RC, state: 'ERROR', isProduction: false } }).stop, true)
  const live = { ...pushed, vercel: { sha: RC, state: 'READY', isProduction: true }, prevProductionDeployment: 'dpl_prev' }
  const rb = nextAction({ ...live, smoke: 'fail' })
  assert.equal(rb.action, 'ROLLBACK_CODE'); assert.equal(rb.target, 'dpl_prev'); assert.match(rb.reason, /DB marad/)
  assert.equal(nextAction({ ...live, prevProductionDeployment: undefined, smoke: 'fail' }).stop, true)
  assert.equal(nextAction({ ...live, smoke: 'pass', runtimeErrors: 2, monitorMinutes: 40 }).action, 'ROLLBACK_CODE')
  for (const f of [live, { ...live, smoke: 'fail' }]) assert.doesNotMatch(nextAction(f).action, /RESTORE|DB_ROLLBACK/)
})
