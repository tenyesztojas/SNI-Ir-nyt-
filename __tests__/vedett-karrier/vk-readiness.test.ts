// Readiness-jelentés és A-technical kapu – pozitív és negatív esetek (szintetikus bemenetek, élesbe nem ír).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { decide, backupEvidence, preflightEvidence, evidenceValidity, secretScan } from '../../scripts/vk-release/readiness.mjs'
import { checkAltEvidence } from '../../scripts/vk-release/alt-evidence.mjs'
import { evaluateDeps } from '../../scripts/vk-release/dep-gate.mjs'
import { classifyTestRun, e2eEvidence, e2eCoverage, referencePackageMatch } from '../../scripts/vk-release/readiness.mjs'
import { createHash } from 'node:crypto'
// Windows core.autocrlf: a forrásszöveg-ellenőrzések sorvégfüggetlenek (az elvárások változatlanok)
const readText = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')

const dir = mkdtempSync(join(tmpdir(), 'vkrd-')), now = Date.parse('2026-12-17T12:00:00Z'), HEAD = 'a'.repeat(40)
const REQ = ['deps.audit_production', 'tests.karrier_unit', 'build.production', 'prod.backup_restore', 'prod.ro_preflight', 'repo.secret_scan', 'tests.browser_e2e', 'approval.deploy_data']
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
    stages: { A: { decision: 'GO', blockers: [] } }, risk_acceptance: { accepted_by: 'Tulajdonos', scope: 'A-technical', commit: HEAD },
    checks: REQ.map(id => ({ id, status: 'PASS', commit: HEAD })) }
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
  const s = readText('scripts/vk-release/release-check.mjs')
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

// ---- Windows/Node 24 tesztfuttató: pontos osztályozás, nulla teszt sosem PASS ----
test('tesztfuttató: csak valódi TAP-összesítő + nulla hiba = PASS; minden más hibaosztály FAIL', () => {
  const tap = (t: number, p: number, f: number, c = 0) => `# tests ${t}\n# pass ${p}\n# fail ${f}\n# cancelled ${c}\n# skipped 0\n`
  assert.equal(classifyTestRun({ files: 3, status: 0, stdout: tap(519, 519, 0) }).status, 'PASS')
  const k = (o: object) => classifyTestRun({ files: 3, status: 0, stdout: '', ...o }).kind
  assert.equal(k({ stdout: 'ℹ tests 519\nℹ pass 519\nℹ fail 0' }), 'PARSE_ERROR')  // Node 24 spec-riporter kimenete
  assert.equal(k({ stdout: tap(0, 0, 0) }), 'NO_TESTS_RAN')
  assert.equal(k({ files: 0 }), 'MISSING_TESTS')
  assert.equal(k({ error: { code: 'ENOENT' } }), 'START_ERROR')
  assert.equal(k({ timedOut: true }), 'TIMEOUT')
  assert.equal(k({ status: 1, stdout: tap(519, 518, 1) }), 'TEST_FAILURE')
  assert.equal(k({ stdout: tap(10, 9, 0, 1) }), 'TEST_FAILURE')
  assert.equal(k({ status: 1, stdout: tap(5, 5, 0) }), 'NONZERO_EXIT')
  assert.match(classifyTestRun({ files: 3, status: 0, stdout: tap(519, 519, 0) }).detail, /tests 519 · pass 519 · fail 0/)
})

// ---- Függőségi biztonsági kapu: fail-closed, critical sosem menthető fel ----
const audit = (vias: { name: string, sev: string, id: string }[]) => ({
  metadata: { vulnerabilities: { critical: vias.filter(v => v.sev === 'critical').length, high: vias.filter(v => v.sev === 'high').length, moderate: 0, low: 0 } },
  vulnerabilities: Object.fromEntries(vias.map(v => [v.name, { via: [{ name: v.name, severity: v.sev, url: `https://github.com/advisories/${v.id}` }] }])) })
const entry = (o: object = {}) => ({ advisory: 'GHSA-h', package: 'z', decision: 'mitigated', accepted_by: 'Tulajdonos', rationale: 'r', evidence: 'e', review_by: '2027-01-31', ...o })
test('függőségi kapu: ismeretlen/hiányzó audit és sérült nyilvántartás FAIL (fail-closed)', () => {
  assert.equal(evaluateDeps(null, { entries: [] }, now).status, 'FAIL')
  assert.equal(evaluateDeps({ error: 'ENOTFOUND' }, { entries: [] }, now).status, 'FAIL')
  assert.equal(evaluateDeps(audit([]), null, now).status, 'FAIL')
  assert.equal(evaluateDeps(audit([]), { entries: [] }, now).status, 'PASS')
})
test('függőségi kapu: critical semmilyen nyilvántartási bejegyzéssel nem menthető fel', () => {
  const a = audit([{ name: 'm', sev: 'critical', id: 'GHSA-c' }])
  assert.equal(evaluateDeps(a, { entries: [entry({ advisory: 'GHSA-c', package: 'm', decision: 'not-exploitable' })] }, now).status, 'FAIL')
})
test('függőségi kapu: high csak érvényes, tulajdonos által aláírt, le nem járt értékeléssel', () => {
  const a = audit([{ name: 'z', sev: 'high', id: 'GHSA-h' }])
  assert.equal(evaluateDeps(a, { entries: [] }, now).status, 'FAIL')
  assert.equal(evaluateDeps(a, { entries: [entry({ accepted_by: null })] }, now).status, 'FAIL')
  assert.equal(evaluateDeps(a, { entries: [entry({ accepted_by: 'Claude (auto)' })] }, now).status, 'FAIL')
  assert.equal(evaluateDeps(a, { entries: [entry({ review_by: '2026-12-01' })] }, now).status, 'FAIL')
  assert.equal(evaluateDeps(a, { entries: [entry({ decision: 'ignore' })] }, now).status, 'FAIL')
  assert.equal(evaluateDeps(a, { entries: [entry({ package: 'other' })] }, now).status, 'FAIL')
  assert.equal(evaluateDeps(a, { entries: [entry()] }, now).status, 'PASS')
})
test('megkerülés: kockázatelfogadás + kézzel átírt A=GO nem írja felül a függőségi FAIL-t', () => {
  const checks = [{ id: 'owner.risk_acceptance', status: 'PASS', blocks: ['A'] }, { id: 'deps.audit_production', status: 'FAIL', blocks: ['A', 'B', 'C'] }]
  assert.equal(decide(checks).A.decision, 'NO-GO')
  const forged = { schema: 'vk-readiness/1', commit: HEAD, generated_at: '2026-12-17T11:00:00Z', hosted_gate: 'NOT_SATISFIED',
    stages: { A: { decision: 'GO', blockers: [] } }, risk_acceptance: { accepted_by: 'Tulajdonos', scope: 'A-technical', commit: HEAD },
    checks: REQ.map(id => ({ id, status: id === 'deps.audit_production' ? 'FAIL' : 'PASS', commit: HEAD })) }
  assert.match(String(checkAltEvidence(w('forged.json', JSON.stringify(forged)), HEAD, now)), /deps\.audit_production/)
  // BOM-os (PowerShell 5.1) fájl is olvasható, és ugyanúgy elutasított
  assert.match(String(checkAltEvidence(w('forged-bom.json', '\uFEFF' + JSON.stringify(forged)), HEAD, now)), /deps\.audit_production/)
})
test('release-check: a függőségi kapu minden szakaszra (A/B/C) fut, nem csak a cél-specifikus ágban', () => {
  const s = readText('scripts/vk-release/release-check.mjs')
  const i = s.indexOf('evaluateDeps(audit'), g = s.lastIndexOf('if (', i)
  assert.ok(i > 0)
  assert.equal(s.slice(g, s.indexOf('{', g)).trim(), "if (mode === 'preflight' && stage === 'karrier')")
  assert.doesNotMatch(s.slice(g, i), /target/)
})
test('readiness: a production-függőségi ellenőrzés az A szakaszt is blokkolja', () => {
  const s = readText('scripts/vk-release/readiness.mjs')
  assert.match(s, /add\('deps\.audit_production', d\.status, [^\n]*\['A', 'B', 'C'\]/)
})

test('böngészős E2E bizonyíték: azonos commit, friss, minden lépés PASS; SKIP/FAIL/más commit nem PASS', () => {
  const rep = (o: { commit?: string, at?: string, rows?: string[], sum?: string } = {}) => w(`e2e${Math.random()}.md`, ['\uFEFF# E2E', '', `Futás: ${o.at ?? '2026-12-17T10:00:00'}Z  ·  commit: ${o.commit ?? HEAD}`, '', '| Lépés | Eredmény |', '|---|---|',
    ...(o.rows ?? ['| a | PASS |', '| b | PASS |']), '', `Összesítés: ${o.sum ?? 'PASS'}`].join('\n'))
  assert.equal(e2eEvidence(rep(), HEAD, now).status, 'PASS')
  assert.equal(e2eEvidence(undefined, HEAD, now).status, 'NOT_RUN')
  assert.equal(e2eEvidence(rep({ commit: 'c'.repeat(40) }), HEAD, now).status, 'NOT_RUN')
  assert.equal(e2eEvidence(rep({ at: '2026-12-10T10:00:00' }), HEAD, now).status, 'NOT_RUN')
  assert.equal(e2eEvidence(rep({ rows: ['| a | PASS |', '| b | SKIP (korábbi hiba) |'], sum: 'FAIL' }), HEAD, now).status, 'FAIL')
  assert.equal(e2eEvidence(rep({ rows: [] }), HEAD, now).status, 'FAIL')
  assert.equal(e2eEvidence(rep({ sum: 'FAIL' }), HEAD, now).status, 'FAIL')
})
test('unit-diagnosztika: bukó tesztek minden szinten, hely, hibaüzenet; maszkolás', async () => {
  const { tapFailures, maskDiag } = await import('../../scripts/vk-release/readiness.mjs')
  const tap = ['# Subtest: F2', '    # Subtest: belső', '    not ok 1 - belső eset', '      ---', "      location: 'C:\\\\Users\\\\x\\\\repo\\\\__tests__\\\\vedett-karrier\\\\a.test.ts:5:3'",
    "      failureType: 'testCodeFailure'", "      error: 'postgresql://postgres:titok@127.0.0.1:5432/x eyJa.eyJb.c user@example.com password=abc'", '      ...',
    'not ok 2 - F2', '  ---', "  error: '1 subtest failed'", '  ...', 'ok 3 - más', '# tests 3', '# pass 1', '# fail 2'].join('\r\n')
  const f = tapFailures(tap)
  assert.equal(f.length, 2); assert.equal(f[0].name, 'belső eset'); assert.equal(f[0].depth, 1); assert.equal(f[0].failureType, 'testCodeFailure')
  assert.ok(f[0].location.startsWith('__tests__'), f[0].location)
  for (const bad of ['titok', 'eyJa', 'user@example.com', 'abc']) assert.ok(!f[0].error.includes(bad), bad)
  assert.equal(tapFailures('ok 1 - x\n# pass 1').length, 0)
  assert.ok(!maskDiag('SUPABASE_SERVICE_ROLE_KEY=xyz123').includes('xyz123'))
})
test('E2E hatókör-alapú bizonyíték: más commit csak azonos, tiszta hatókörrel; dirty/eltérő/hiányzó hatókör nem PASS', async () => {
  const S = 'e2e:' + 'd'.repeat(64), C = 'c'.repeat(40)
  const rep = (scope?: string, sum = 'PASS') => w(`e2es${Math.random()}.md`, ['# E2E', '', `Futás: 2026-12-17T10:00:00Z  ·  commit: ${C}`, ...(scope ? [`Hatókör: ${scope}`] : []), '',
    '| Lépés | Eredmény |', '|---|---|', '| a | PASS |', '', `Összesítés: ${sum}`].join('\n'))
  assert.equal(e2eEvidence(rep(S), HEAD, now, S).status, 'PASS')
  assert.equal(e2eEvidence(rep(S), HEAD, now, 'e2e:' + 'e'.repeat(64)).status, 'NOT_RUN')
  assert.equal(e2eEvidence(rep(), HEAD, now, S).status, 'NOT_RUN')
  assert.equal(e2eEvidence(rep('e2e:dirty'), HEAD, now, 'e2e:dirty').status, 'NOT_RUN')
  assert.equal(e2eEvidence(rep(S), HEAD, now, null).status, 'NOT_RUN')
  assert.equal(e2eEvidence(rep(S, 'FAIL'), HEAD, now, S).status, 'FAIL')
  const { scopeKey, SCOPES } = await import('../../scripts/vk-release/evidence-scope.mjs')
  assert.ok(SCOPES.e2e.includes('package-lock.json') && SCOPES.e2e.includes('scripts/e2e') && SCOPES.e2e.includes('supabase/migrations') && SCOPES.e2e.includes('lib'))
  assert.match(scopeKey('e2e'), /^e2e:([0-9a-f]{64}|dirty)$/); assert.throws(() => scopeKey('nincs'))
})
test('mentési önteszt hatóköre: a teljes lánc + .gitattributes (Windows-sorvég)', () => {
  const r = JSON.parse(readText('docs/vedett-karrier/evidence-registry.json'))
  const b = r.evidence.find((e: { id: string }) => e.id === 'backup-selftest')
  assert.deepEqual(b.scope, ['scripts/vk-backup', '.gitattributes']); assert.equal(b.production_evidence, false); assert.equal(b.hosted, false)
})
test('E2E bizonyíték: az első adatsor is számít (fejléc-kihagyási hiba regressziója)', () => {
  const p = w('e2e-first.md', ['# E2E', '', `Futás: 2026-12-17T10:00:00Z  ·  commit: ${HEAD}`, '', '| Lépés | Eredmény |', '|---|---|', '| a | FAIL – x |', '| b | PASS |', '', 'Összesítés: PASS'].join('\n'))
  const r = e2eEvidence(p, HEAD, now); assert.equal(r.status, 'FAIL'); assert.match(r.detail, /^2 lépés/)
})
// E2E funkcionális lefedettség: a strukturált results.json az elsődleges bizonyíték (a43c68a/0e9aa08 Windows regresszió:
// a napló „SKIP: desktop: nincs importált képességleírás” sort írt, a jelentés mégis „Belső SKIP: nincs” → hamis PASS).
// b1b1c3d Windows regresszió: a jelentés „Futás:” időpontja a futás VÉGE, ezért a korábban írt desktop/mobile results.json
// „régebbi a futásnál” lett; az aktuális futást ezért futásazonosító + commit + hatókör azonosítja, nem fájl-időbélyeg.
const RID = 'a'.repeat(32), SC = 'e2e:' + 'd'.repeat(64)
const EV = { runId: RID, startAt: Date.now() - 600e3, commit: HEAD, scope: SC }
const okR = (o: Record<string, unknown> = {}) => ({ evidence: { run_id: RID, commit: HEAD, scope: SC }, pass: 5, fail: 0, skip: 0, skips: [], ...o })
const mkCov = (files: Record<string, unknown>, log = '') => {
  const d = mkdtempSync(join(tmpdir(), 'vkcov-')), rd = join(d, 'r'), ld = join(d, 'l')
  for (const [g, j] of Object.entries(files)) { const gd = join(rd, g); mkdirSync(gd, { recursive: true }); writeFileSync(join(gd, 'results.json'), typeof j === 'string' ? j : JSON.stringify(j)) }
  mkdirSync(ld, { recursive: true }); if (log) writeFileSync(join(ld, 'e2e-E2E_Karrieriranytu_asztali_mobil_.log'), log)
  return { resultsDir: rd, logsDir: ld }
}
const FULL = { desktop: okR({ results: [{ status: 'PASS', name: 'a' }] }), mobile: okR({ results: [{ status: 'PASS', name: 'a' }] }), discovery: okR() }
test('E2E lefedettség: strukturált eredmény és napló alapján', () => {
  assert.equal(e2eCoverage(EV, mkCov(FULL)).status, 'PASS')
  // a jelentett hiba: a discovery SKIP-et írt → nem lehet PASS
  const r = e2eCoverage(EV, mkCov({ ...FULL, discovery: okR({ pass: 20, skip: 1, skips: ['desktop: magyar képességleírások – nincs importált v0.5 képességleírás'] }) }))
  assert.equal(r.status, 'BLOCKED'); assert.match(r.detail, /discovery: 1 SKIP/)
  // lépés-szintű SKIP a munkáltatói eredményben
  assert.equal(e2eCoverage(EV, mkCov({ ...FULL, desktop: okR({ skip: 1, results: [{ status: 'SKIP', name: 'x' }] }) })).status, 'BLOCKED')
  // hiányzó, olvashatatlan, skip-mező nélküli eredmény → nem PASS
  assert.equal(e2eCoverage(EV, mkCov({ desktop: FULL.desktop, mobile: FULL.mobile })).status, 'BLOCKED')
  assert.equal(e2eCoverage(EV, mkCov({ ...FULL, discovery: '{nem json' })).status, 'BLOCKED')
  assert.equal(e2eCoverage(EV, mkCov({ ...FULL, discovery: 'null' })).status, 'BLOCKED')
  assert.equal(e2eCoverage(EV, mkCov({ ...FULL, discovery: { evidence: { run_id: RID, commit: HEAD, scope: SC }, pass: 1 } })).status, 'BLOCKED')
  // a naplóban SKIP, a strukturált adatban nem → a napló felülírja (BLOCKED)
  const n = e2eCoverage(EV, mkCov(FULL, 'PASS: x\r\nSKIP: desktop: nincs importált képességleírás (nem jelölt sikeresnek)\r\n'))
  assert.equal(n.status, 'BLOCKED'); assert.match(n.detail, /napló/)
  // futásazonosító nélküli (régi) jelentés nem PASS
  assert.equal(e2eCoverage({ ...EV, runId: null }, mkCov(FULL)).status, 'BLOCKED')
  assert.equal(e2eCoverage(undefined, mkCov(FULL)).status, 'BLOCKED')
})
test('E2E lefedettség: Windows CRLF és UTF-8 BOM eredményfájl olvasható, a döntés változatlan', () => {
  const crlf = (o: unknown) => JSON.stringify(o, null, 2).replace(/\n/g, '\r\n')
  assert.equal(e2eCoverage(EV, mkCov({ desktop: '\uFEFF' + crlf(FULL.desktop), mobile: crlf(FULL.mobile), discovery: '\uFEFF' + crlf(FULL.discovery) })).status, 'PASS')
  const r = e2eCoverage(EV, mkCov({ ...FULL, discovery: '\uFEFF' + crlf(okR({ skip: 2, skips: ['a', 'b'] })) }))
  assert.equal(r.status, 'BLOCKED'); assert.match(r.detail, /discovery: 2 SKIP/)
})
test('E2E lefedettség: elavult, más futáshoz/commithoz/hatókörhöz tartozó eredmény nem számít – az időbélyegtől függetlenül', () => {
  // korábbi futás azonosítója (friss fájl-időbélyeggel is) → BLOCKED
  const old = e2eCoverage(EV, mkCov({ ...FULL, mobile: okR({ evidence: { run_id: 'b'.repeat(32), commit: HEAD, scope: SC } }) }))
  assert.equal(old.status, 'BLOCKED'); assert.match(old.detail, /mobile: más futás eredménye/)
  // futásazonosító nélküli (régi szkript) eredmény → BLOCKED
  assert.match(e2eCoverage(EV, mkCov({ ...FULL, desktop: { pass: 5, fail: 0, skip: 0 } })).detail, /desktop: más futás eredménye \(nincs futásazonosító\)/)
  assert.match(e2eCoverage(EV, mkCov({ ...FULL, desktop: okR({ evidence: { run_id: RID, commit: 'c'.repeat(40), scope: SC } }) })).detail, /desktop: más commit/)
  assert.match(e2eCoverage(EV, mkCov({ ...FULL, discovery: okR({ evidence: { run_id: RID, commit: HEAD, scope: 'e2e:' + 'e'.repeat(64) } }) })).detail, /discovery: más E2E-hatókör/)
  // a futás vége utáni időpont már nem befolyásolja: a jelentés vége később van, mint a desktop eredmény – mégis PASS
  assert.equal(e2eCoverage({ ...EV, startAt: Date.now() + 3600e3 }, mkCov(FULL)).status, 'PASS')
})
test('E2E bizonyíték: a jelentés futásazonosítója, kezdése, commitja és hatóköre kinyerhető', () => {
  const p = w(`e2e-run${Math.random()}.md`, ['\uFEFF# E2E', '', `Futás: 2026-12-17T10:30:00Z  ·  commit: ${HEAD}`, `Futásazonosító: ${RID}  ·  kezdés: 2026-12-17T10:20:00Z`, `Hatókör: ${SC}`, '',
    '| Lépés | Eredmény |', '|---|---|', '| a | PASS |', '', 'Összesítés: PASS'].join('\r\n'))
  const r = e2eEvidence(p, HEAD, Date.parse('2026-12-17T12:00:00Z'), SC)
  assert.equal(r.status, 'PASS'); assert.equal(r.runId, RID); assert.equal(r.commit, HEAD); assert.equal(r.scope, SC)
  assert.equal(r.startAt, Date.parse('2026-12-17T10:20:00Z'))
})
test('E2E lefedettség: a readiness futásazonosítóval dolgozik, a futtatók azonosítót írnak', () => {
  const src = readText('scripts/vk-release/readiness.mjs')
  assert.match(src, /e2eCoverage\(e2e\)/)
  assert.doesNotMatch(src, /e2e\.skips === 'nincs'/)
  assert.doesNotMatch(src.slice(src.indexOf('export function e2eCoverage'), src.indexOf('export function e2eEvidence')), /reportAt/)
  for (const f of ['scripts/e2e/vedett-karrier-discovery-e2e.mjs', 'scripts/e2e/vedett-karrier-employer-e2e.mjs']) assert.match(readText(f), /evidence: evidence\(\)/)
  const ps = readText('scripts/vk-test-env/run-e2e-windows.ps1')
  assert.match(ps, /\$env:VK_E2E_RUN_ID = \$RunId/)
  assert.match(ps, /Futásazonosító: \$RunId/)
  // StrictMode 2: a discovery-eredményben nincs 'results' mező – közvetlen tagelérés helyett JProp
  assert.doesNotMatch(ps, /\$j\.results/)
  assert.doesNotMatch(ps.slice(ps.indexOf('Belső SKIP-ek')), /LastWriteTime/)
})
test('referencia-E2E: csak a jelenlegi csomagfájlra (SHA256) érvényes; csomag nélkül BLOCKED', () => {
  const pkgDir = mkdtempSync(join(tmpdir(), 'vkref-')), body = '{"dataset":{"id":"x","version":"0.5.0"}}'
  writeFileSync(join(pkgDir, 'vk-reference-data-v1.json'), body)
  const h = createHash('sha256').update(body).digest('hex')
  const files = { reference: okR({ package: { id: 'x', version: '0.5.0', sha256: { data: h } } }) }
  const o = mkCov(files), cov = e2eCoverage(EV, { ...o, groups: ['reference'] })
  assert.equal(cov.status, 'PASS')
  assert.equal(referencePackageMatch(cov, { resultsDir: o.resultsDir, refDir: pkgDir }).status, 'PASS')
  writeFileSync(join(pkgDir, 'vk-reference-data-v1.json'), body + ' ')
  assert.match(referencePackageMatch(cov, { resultsDir: o.resultsDir, refDir: pkgDir }).detail, /más csomagfájlra/)
  assert.equal(referencePackageMatch(cov, { resultsDir: o.resultsDir, refDir: join(pkgDir, 'nincs') }).status, 'BLOCKED')
  // hiányzó referencia-eredmény (csomag nélküli futás) → BLOCKED, nem PASS
  assert.equal(e2eCoverage(EV, { ...mkCov({}), groups: ['reference'] }).status, 'BLOCKED')
  assert.equal(referencePackageMatch({ status: 'BLOCKED', detail: 'x' }).status, 'BLOCKED')
})
test('readiness: a tényleges referencia-E2E B/C kapu, az A szakaszt nem blokkolja', () => {
  const s = readText('scripts/vk-release/readiness.mjs')
  assert.match(s, /add\('reference\.functional_e2e', refCov\.status, [^\n]*\['B', 'C'\]/)
})
