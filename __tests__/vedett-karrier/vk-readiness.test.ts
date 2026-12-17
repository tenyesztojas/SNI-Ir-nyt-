// Readiness-jelentés és A-technical kapu – pozitív és negatív esetek (szintetikus bemenetek, élesbe nem ír).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { decide, backupEvidence, preflightEvidence, evidenceValidity, secretScan } from '../../scripts/vk-release/readiness.mjs'
import { checkAltEvidence } from '../../scripts/vk-release/alt-evidence.mjs'

const dir = mkdtempSync(join(tmpdir(), 'vkrd-')), now = Date.parse('2026-12-17T12:00:00Z'), HEAD = 'a'.repeat(40)
const w = (n: string, s: string) => { const p = join(dir, n); writeFileSync(p, s); return p }
const ev = (o: Record<string, string> = {}) => ['Mód: PRODUCTION swrhxhbjkrbjrhlcepjb', 'Mentésazonosító: vk-karrier-20261217-110000',
  `Időpont (UTC): ${o.t ?? '2026-12-17T11:00:00'}Z`, 'Oszlopjog-ellenőrzés: OK (…)'].join('\r\n')

test('szakaszdöntés: GO csak ha minden blokkoló PASS; BLOCKED/NOT_RUN = NO-GO', () => {
  const d = decide([{ id: 'x', status: 'PASS', blocks: ['A', 'B'] }, { id: 'y', status: 'BLOCKED', blocks: ['B'] }, { id: 'z', status: 'NOT_RUN', blocks: ['C'] }])
  assert.equal(d.A.decision, 'GO'); assert.equal(d.B.decision, 'NO-GO'); assert.deepEqual(d.C.blockers, ['z:NOT_RUN'])
})
test('mentési bizonyíték: önteszt FAIL, régi NOT_RUN, verify nélkül NOT_RUN, friss+verify PASS', () => {
  assert.equal(backupEvidence(w('s.txt', 'Mód: SELFTEST – szintetikus adat.'), '', now).status, 'FAIL')
  assert.equal(backupEvidence(w('o.txt', ev({ t: '2026-12-15T11:00:00' })), 'vk-karrier-20261217-110000', now).status, 'NOT_RUN')
  assert.equal(backupEvidence(w('n.txt', ev()), undefined, now).status, 'NOT_RUN')
  assert.equal(backupEvidence(w('p.txt', ev()), 'vk-karrier-20261217-110000', now).status, 'PASS')
  assert.equal(backupEvidence(w('c.txt', ev().replace(/Oszlopjog.*$/, '')), 'vk-karrier-20261217-110000', now).status, 'FAIL')
})
test('preflight: csak friss production --phase=pre; PASS_WITH_MANUAL = BLOCKED; local = FAIL', () => {
  const pf = (o: object) => w(`pf${Math.random()}.json`, JSON.stringify({ schema: 'vk-preflight/1', target: { env: 'production' }, phase: 'pre', generated_at: '2026-12-17T11:30:00Z', result: 'PASS', state: 'none', checks: [], ...o }))
  const ht = Date.parse('2026-12-17T10:00:00Z')
  assert.equal(preflightEvidence(pf({}), ht, now).status, 'PASS')
  assert.equal(preflightEvidence(pf({ result: 'PASS_WITH_MANUAL', checks: [{ id: 'auth', status: 'MANUAL' }] }), ht, now).status, 'BLOCKED')
  assert.equal(preflightEvidence(pf({ target: { env: 'local' } }), ht, now).status, 'FAIL')
  assert.equal(preflightEvidence(pf({}), Date.parse('2026-12-17T11:45:00Z'), now).status, 'NOT_RUN')
  assert.equal(preflightEvidence(pf({ state: 'partial' }), ht, now).status, 'FAIL')
})
test('bizonyíték-érvényesség: változott hatókör vagy nem ős → érvénytelen', () => {
  const git = (out: Record<string, string>) => (c: string) => { for (const k in out) if (c.includes(k)) { if (out[k] === 'THROW') throw new Error(); return out[k] } return '' }
  const e = { commit: 'b'.repeat(40), scope: ['scripts/vk-backup'] }
  assert.equal(evidenceValidity(e, git({})).valid, true)
  assert.equal(evidenceValidity(e, git({ 'diff --name-only': 'scripts/vk-backup/x.ps1' })).valid, false)
  assert.equal(evidenceValidity(e, git({ 'is-ancestor': 'THROW' })).valid, false)
})
test('titokkeresés: tiltott fájl jelez, a találat értéke nem jelenik meg', () => {
  const hits = secretScan((c: string) => c.startsWith('git ls-files') ? 'a.ts\nscripts/vk-backup/backup-out/x.enc' : '')
  assert.equal(hits.length, 1); assert.match(hits[0], /tiltott fájl/)
})
test('A-technical alternatív bizonyíték: csak friss, azonos commit, A=GO, NOT_SATISFIED, kockázatelfogadással', () => {
  const ok = { schema: 'vk-readiness/1', commit: HEAD, generated_at: '2026-12-17T11:00:00Z', hosted_gate: 'NOT_SATISFIED',
    stages: { A: { decision: 'GO', blockers: [] } }, risk_acceptance: { accepted_by: 'Tulajdonos', scope: 'A-technical', commit: HEAD } }
  const f = (o: object) => w(`r${Math.random()}.json`, JSON.stringify({ ...ok, ...o }))
  assert.equal(checkAltEvidence(f({}), HEAD, now), null)
  assert.ok(checkAltEvidence(f({ commit: 'c'.repeat(40) }), HEAD, now))
  assert.ok(checkAltEvidence(f({ generated_at: '2026-12-15T11:00:00Z' }), HEAD, now))
  assert.ok(checkAltEvidence(f({ hosted_gate: 'PASS' }), HEAD, now))
  assert.ok(checkAltEvidence(f({ stages: { A: { decision: 'NO-GO', blockers: ['x'] } } }), HEAD, now))
  assert.ok(checkAltEvidence(f({ risk_acceptance: null }), HEAD, now))
  assert.ok(checkAltEvidence(undefined, HEAD, now))
})
test('release-check: az alapértelmezett cél változatlanul a szigorú (B-pilot: hosztolt jelentés + jóváhagyások)', () => {
  const s = readFileSync('scripts/vk-release/release-check.mjs', 'utf8')
  assert.match(s, /const target = env\.VK_RELEASE_STAGE_TARGET \?\? 'B-pilot'/)
  assert.match(s, /target !== 'A-technical'\) \{\n    const p = env\.VK_RELEASE_HOSTED_TEST_REPORT/)
  assert.match(s, /ok\(env\.VK_RELEASE_APPROVALS === 'legal,dpia,reference,placement'/)
  const r = spawnSync(process.execPath, ['scripts/vk-release/release-check.mjs', '--mode=preflight', '--stage=karrier'], { encoding: 'utf8', env: { ...process.env, VK_RELEASE_ENV: 'local', VK_RELEASE_PROJECT_REF: 'local', VK_RELEASE_STAGE_TARGET: 'X' } })
  assert.equal(r.status, 2)
})
test('titokkeresés: .example sablon nem találat, valódi .env igen', () => {
  const scan = (f: string) => secretScan((c: string) => c.startsWith('git ls-files') ? f : '')
  assert.equal(scan('.env.local.example').length, 0)
  assert.equal(scan('.env.local').length, 1); assert.equal(scan('.env').length, 1)
})
