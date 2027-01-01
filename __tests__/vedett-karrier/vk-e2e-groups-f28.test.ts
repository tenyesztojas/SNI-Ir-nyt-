/**
 * F28 – tesztcsoport-katalógus, atomi csoportrekordok, bizonyítékalapú újrafelhasználás, végső jelentés (NOT_RUN is).
 * Platformfüggetlen (Linux és natív Windows CI).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
// @ts-ignore – .mjs modul
import * as G from '../../scripts/vk-test-env/e2e-groups.mjs'

const runner = readFileSync('scripts/vk-test-env/run-e2e-windows.ps1', 'utf8')
const tmp = () => mkdtempSync(join(tmpdir(), 'vk-f28-'))
const HEAD = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const pick = (id: string) => G.CATALOG.find((g: any) => g.id === id)

test('katalógus: egyedi, stabil azonosítók; a függőségek létező csoportra mutatnak', () => {
  const ids = G.CATALOG.map((g: any) => g.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const g of G.CATALOG) for (const d of g.deps) assert.ok(ids.includes(d), `${g.id} → ${d}`)
  for (const g of G.CATALOG) assert.match(g.id, /^[a-z0-9-]+$/)
})

test('paritás: a futtató minden csoportja szerepel a katalógusban, és a katalógus minden csoportja a futtatóban', () => {
  const literal = [...runner.matchAll(/^\s*(?:Step|Resumable) '([^']+)'/gm)].map(m => m[1])
  const intBlock = runner.slice(runner.indexOf('$Int = @('), runner.indexOf('$script:IntTotal = $Int.Count'))
  const integrated = [...intBlock.matchAll(/^\s*@\('([^']+)', ['"]/gm)].map(m => m[1])
  assert.ok(integrated.length >= 25, `integrált csoportok: ${integrated.length}`)
  const dynamic = ['bongeszo (pg + playwright 1.0; rendszer-Edge vagy Chromium)', 'next start (sajat folyamat, szabad port, helyi kulcsok)', 'E2E munkaltatoi folyamat (desktop)', 'E2E munkaltatoi folyamat (mobile)']
  const all = [...literal, ...integrated, ...dynamic]
  const missing = all.filter(n => !G.findGroup(n)); assert.deepEqual(missing, [], 'futtatóban van, katalógusban nincs')
  const notInRunner = G.CATALOG.filter((g: any) => !all.some(n => (g.name instanceof RegExp ? g.name.test(n) : g.name === n))).map((g: any) => g.id)
  assert.deepEqual(notInRunner, [], 'katalógusban van, futtatóban nincs')
})

test('minden újrafelhasználható csoport parancssora kiolvasható a futtató forrásából', () => {
  for (const g of G.CATALOG.filter(G.reusable)) assert.ok(G.commandFor(runner, g.name), `${g.id}: nincs parancssor`)
  assert.equal(G.commandFor(runner, 'F40 akadálymentességi söprés (7 nézet)'), 'node scripts/vk-test-env/a11y-sweep-f40.mjs')
})

test('ujjlenyomat: tartalmazza a tranzitív importokat; infrastruktúra és kimenet-előállító nem újrafelhasználható', () => {
  const g = pick('f40-a11y'); const f = G.fingerprint(g)
  assert.ok(f && /^[0-9a-f]{64}$/.test(f.fp))
  assert.ok(f.inputs.includes('scripts/vk-test-env/_watchdog.mjs') || f.inputs.some((x: string) => x.includes('discovery-fixtures')), 'tranzitív import')
  assert.equal(G.fingerprint(pick('stack')), null); assert.equal(G.fingerprint(pick('f8-synthetic')), null)
  assert.equal(G.decide({ dir: tmp(), name: 'paritasos futtato -Keep (valtozatlan, sajat stack)', runId: 'r' }).action, 'RUN')
  const db = G.fingerprint(pick('f39-db')); assert.ok(db && db.fp !== f.fp)
})

test('atomi rekord + sérült ellenőrzőpont: a módosított rekordot a döntés elutasítja (RUN, nem REUSE)', () => {
  const dir = tmp(); const log = join(dir, 'x.log'); writeFileSync(log, 'PASS  minden rendben\n')
  const r = G.record({ dir, name: 'F40 akadálymentességi söprés (7 nézet)', status: 'PASS', sec: 12, exit: 0, log, runId: 'run-a', commit: HEAD })
  const file = join(dir, 'groups', 'f40-a11y.json'); assert.ok(existsSync(file) && existsSync(join(dir, 'groups', 'run-run-a', 'f40-a11y.json')))
  assert.equal(G.readRecord(file).record.status, 'PASS')
  const j = JSON.parse(readFileSync(file, 'utf8')); j.status = 'PASS'; j.seconds = 999; writeFileSync(file, JSON.stringify(j))
  assert.match(G.readRecord(file).error, /sérült/)
  writeFileSync(file, '{ csonka'); assert.match(G.readRecord(file).error, /olvashatatlan/)
  const d = G.decide({ dir, name: 'F40 akadálymentességi söprés (7 nézet)', runId: 'run-b' }); assert.equal(d.action, 'RUN')
  assert.ok(r.record_sha256)
})

test('megszakított futás: a befejezett csoportok megmaradnak, a többi NOT_RUN; a jelentés nem szigorú PASS', () => {
  const dir = tmp(); const log = join(dir, 'ok.log'); writeFileSync(log, 'PASS  x\n')
  G.record({ dir, name: 'F39 üzemmód DB-teszt', status: 'PASS', sec: 3, exit: 0, log, runId: 'int-1', commit: HEAD })
  G.record({ dir, name: 'F11/F16/F19 fejlec + preferencialap E2E (PDF is)', status: 'TIMEOUT', sec: 1800, exit: 124, log, runId: 'int-1', commit: HEAD })
  const rep = G.report({ dir, runId: 'int-1' })
  assert.equal(rep.counts.PASS, 1); assert.equal(rep.counts.TIMEOUT, 1); assert.equal(rep.counts.NOT_RUN, G.CATALOG.length - 2 - rep.counts['N/A']); assert.equal(rep.counts['N/A'], 3)   // F32: 3 (F30-ban 2) csak -Uat módú csoport N/A
  assert.equal(rep.strict_pass, false)
  assert.match(G.reportMd(rep), /NOT_RUN/)
  // egy másik futás rekordjai nem keverednek bele
  assert.equal(G.report({ dir, runId: 'int-2' }).counts.NOT_RUN, G.CATALOG.length - 3)   // F32: 3 csak -Uat módú csoport N/A
})

test('folytatás: azonos ujjlenyomatú, belsőleg tiszta korábbi PASS → REUSE (tiszta munkakönyvtárban); belső SKIP vagy WATCHDOG → RUN', () => {
  const dir = tmp(); const name = 'F39 üzemmód DB-teszt'
  const clean = join(dir, 'c.log'); writeFileSync(clean, 'PASS  a\nPASS  b\n')
  G.record({ dir, name, status: 'PASS', sec: 3, exit: 0, log: clean, runId: 'prev', commit: HEAD })
  const g = pick('f39-db'); const fp = G.fingerprint(g); const dirty = G.dirtyInputs(g, fp.inputs)
  const d = G.decide({ dir, name, runId: 'next' })
  if (dirty) assert.equal(d.action, 'RUN', 'nem véglegesített bemenet mellett soha nem REUSE')
  else {
    assert.equal(d.action, 'REUSE', d.reason)
    const r = G.reuseRecord({ dir, name, runId: 'next', commit: HEAD, evidence: d.evidence })
    assert.equal(r.status, 'REUSED'); assert.equal(G.report({ dir, runId: 'next' }).counts.REUSED, 1)
    assert.equal(G.readRecord(join(dir, 'groups', 'f39-db.json')).record.run_id, 'prev', 'a forrás-PASS rekord érintetlen')
  }
  assert.equal(G.decide({ dir, name, runId: 'prev' }).action, 'RUN', 'a saját futás rekordja nem forrás')
  for (const bad of ['PASS  a\nSKIP: hiányzó adat\n', 'PASS  a\nWATCHDOG: 60 s után leállítva\n']) {
    const d2 = tmp(); const l = join(d2, 'b.log'); writeFileSync(l, bad)
    G.record({ dir: d2, name, status: 'PASS', sec: 3, exit: 0, log: l, runId: 'prev', commit: HEAD })
    assert.equal(G.decide({ dir: d2, name, runId: 'next' }).action, 'RUN')
  }
})

test('régi formátumú futás archiválása: csak sértetlen archívum és saját csoportnapló alapján; meghamisított archívum → nem használható', () => {
  const run = tmp(); const wt = join(run, 'wt'); mkdirSync(join(run, 'master-logs'), { recursive: true }); mkdirSync(join(wt, 'logs'), { recursive: true })
  writeFileSync(join(run, 'master-report.json'), '\uFEFF' + JSON.stringify({ run_id: 'legacy1', commit: HEAD, overall: 'FAIL' }))
  writeFileSync(join(run, 'master-logs', 'e2e.log'), ['== F39 üzemmód DB-teszt  (10:00:00)', `${'F39 üzemmód DB-teszt'.padEnd(58)} PASS  (4 mp)`,
    `${'F11/F16/F19 fejlec + preferencialap E2E (PDF is)'.padEnd(58)} FAIL  (4012 mp)`].join('\n'))
  writeFileSync(join(wt, 'logs', 'e2e-F39_zemm_d_DB_teszt.log'), 'PASS  x\n')
  const a = G.archive({ runDir: run, wtDir: wt }); assert.equal(a.archived, true)
  assert.equal(G.archive({ runDir: run, wtDir: wt }).archived, false, 'kétszer nem archivál')
  const recs = G.legacyRecords(run); assert.equal(recs.length, 1)
  const f39 = recs[0].groups.find((x: any) => x.name === 'F39 üzemmód DB-teszt'); assert.equal(f39.status, 'PASS'); assert.equal(f39.internal.clean, true)
  assert.equal(recs[0].groups.find((x: any) => x.name.startsWith('F11/F16/F19')).status, 'FAIL')
  // meghamisított archivált napló → az egész archívum kiesik
  writeFileSync(join(a.dir, 'e2e.log'), readFileSync(join(a.dir, 'e2e.log'), 'utf8').replace('FAIL  (4012 mp)', 'PASS  (40 mp)'))
  assert.equal(G.legacyRecords(run).length, 0)
  rmSync(run, { recursive: true, force: true })
})

test('archiválás: commit vagy futásazonosító nélküli jelentésből nem archivál', () => {
  const run = tmp(); mkdirSync(join(run, 'master-logs'), { recursive: true })
  writeFileSync(join(run, 'master-report.json'), JSON.stringify({ run_id: 'x' })); writeFileSync(join(run, 'master-logs', 'e2e.log'), '')
  assert.equal(G.archive({ runDir: run }).archived, false)
})

test('első sikertelenség megőrzése: a legutóbbi azonos ujjlenyomatú FAIL/TIMEOUT után nem vehető át régebbi PASS', () => {
  const dir = tmp(); const name = 'F39 üzemmód DB-teszt'; const l = join(dir, 'l.log'); writeFileSync(l, 'PASS  a\n')
  const g = pick('f39-db'); const fp = G.fingerprint(g)
  if (G.dirtyInputs(g, fp.inputs)) return   // nem véglegesített bemenet: a REUSE úgyis kizárt (másik teszt ellenőrzi)
  G.record({ dir, name, status: 'PASS', sec: 3, exit: 0, log: l, runId: 'r1', commit: HEAD })
  assert.equal(G.decide({ dir, name, runId: 'r3' }).action, 'REUSE')
  G.record({ dir, name, status: 'TIMEOUT', sec: 1800, exit: 124, log: l, runId: 'r2', commit: HEAD })
  const d = G.decide({ dir, name, runId: 'r3' }); assert.equal(d.action, 'RUN'); assert.match(d.reason, /TIMEOUT/)
})

test('a watchdog minden Node-csoport ujjlenyomatának része', () => {
  assert.ok(G.fingerprint(pick('f39-db')).inputs.includes('scripts/vk-test-env/_watchdog.mjs'))
})
