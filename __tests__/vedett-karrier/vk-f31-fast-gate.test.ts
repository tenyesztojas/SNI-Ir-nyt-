/**
 * F31 – kockázatalapú tesztbesorolás, FAST_RELEASE_GATE, lezárási (cleanup) státusz, Védett Család/Útvonal érintetlenség.
 * Platformfüggetlen (Linux és natív Windows CI).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
// @ts-ignore – .mjs modul
import * as G from '../../scripts/vk-test-env/e2e-groups.mjs'
// @ts-ignore – .mjs modul
import { boundedCleanup, bounded } from '../../scripts/vk-test-env/_pwbounds.mjs'
// @ts-ignore – .mjs modul
import { judge, tapFailures, PROTECTED_PATHS } from '../../scripts/vk-release/protected-modules-check.mjs'

const HEAD = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const tmp = () => mkdtempSync(join(tmpdir(), 'vk-f31-'))
const master = readFileSync('scripts/vk-test-env/vk-master-runner.ps1', 'utf8')
const runner = readFileSync('scripts/vk-test-env/run-e2e-windows.ps1', 'utf8')
const tpl = readFileSync('scripts/vk-release/rc-launch-template.ps1', 'utf8')
const byId = (id: string) => G.CATALOG.find((g: any) => g.id === id)

test('F31.1 minden tesztcsoport pontosan egy kockázati szintet kap; az infra előfeltétel; tesztet nem töröltünk', () => {
  for (const g of G.CATALOG) {
    if (g.kind === 'infra') assert.equal(g.tier, 'INFRA', g.id)
    else assert.ok(G.TIERS.includes(g.tier), `${g.id}: ${g.tier}`)
  }
  assert.equal(G.CATALOG.length, 58, 'a katalógus csoportszáma nem csökkenhet (teljes regresszió változatlan; F32: +1 csak -Uat módú infra-lépés)')
})

test('F31.2 a gyors kapu lefedi a kötelező kockázati területeket', () => {
  const sel: string[] = G.fastSelection()
  const must: Record<string, string[]> = {
    'jogosultság / RLS': ['rls-f2', 'f41-rls-audit', 'f11-f13-db', 'f13-f20-db'],
    'negatív biztonság, hozzájárulás + visszavonás, fióktörlés': ['f21-security'],
    'megosztási token': ['w3-share-security'],
    'munkáltatói jóváhagyás és publikálás': ['w4-employer', 'employer-desktop', 'employer-mobile'],
    'funkciókapuk / üzemmód': ['f39-db', 'f39-browser'],
    'alap álláskereső-folyamat + akadálymentesség (axe)': ['f16-flow', 'f16-inventory'],
    'minden szerepkör alapfolyamata (álláskereső, munkáltató, szakértő, admin)': ['uat-smoke'],
    'CSP': ['csp-smoke'], 'megőrzés/törlés': ['retention'], 'régi URL-ek': ['legacy-urls'],
  }
  for (const [area, ids] of Object.entries(must)) for (const id of ids) assert.ok(sel.includes(id), `${area}: ${id}`)
  // előfeltétel-lezárt: az uat-smoke → uat-accounts (infra) → f8-synthetic
  assert.ok(sel.includes('f8-synthetic'))
  for (const id of ['f40-a11y', 'w4-admin-mobile', 'f12-scenarios', 'ref-e2e-v06', 'onet']) assert.ok(!sel.includes(id), id)
  // a migrációs kompatibilitás az infra része (mindig fut): A szakasz + indulási delta próbafuttatás + Karrier delta
  for (const id of ['db-a-stage', 'delta-rehearsal', 'db-delta']) assert.equal(byId(id).kind, 'infra')
  // a hozzájárulás-visszavonás és a fióktörlés ténylegesen az F21-csomagban van
  const f21 = readFileSync('scripts/vk-test-env/security-negative-f21.mjs', 'utf8')
  assert.match(f21, /visszavonás/); assert.match(f21, /fióktörlés|fiók törlés/i)
})

test('F31.3 a gyors kapu sikere SOHA nem teljes regressziós PASS; egy kritikus FAIL megbuktatja', () => {
  const dir = tmp(); const log = join(dir, 'g.log'); writeFileSync(log, 'ok\n# fail 0\n')
  const sel: string[] = G.fastSelection()
  const nm = (g: any) => typeof g.name === 'string' ? g.name : ({ browser: 'bongeszo (pg + playwright 1.66.0; rendszer-Edge vagy Chromium)', 'app-server': 'next start (sajat folyamat, szabad port, helyi kulcsok)' } as any)[g.id]
  const infra = G.CATALOG.filter((g: any) => g.kind === 'infra' && g.mode !== 'uat').map((g: any) => g.id)
  for (const id of [...infra, ...sel]) G.record({ dir, name: nm(byId(id)), status: 'PASS', sec: 1, exit: 0, log, runId: 'fast-1', commit: HEAD })
  const rep = G.report({ dir, runId: 'fast-1', fast: true })
  assert.equal(rep.mode, 'FAST_RELEASE_GATE')
  assert.equal(rep.fast_gate_pass, true)
  assert.equal(rep.strict_pass, false, 'gyors kapu ≠ teljes PASS')
  assert.ok(rep.counts.OUT_OF_SCOPE > 0)
  assert.equal(rep.counts.NOT_RUN, 0)
  assert.equal(rep.counts.OUT_OF_SCOPE, G.CATALOG.filter((g: any) => g.kind !== 'infra').length - sel.length)
  // egy hiányzó (nem rögzített) infra-lépés NOT_RUN → a gyors kapu sem PASS
  const dir2 = tmp(); for (const id of sel) G.record({ dir: dir2, name: nm(byId(id)), status: 'PASS', sec: 1, exit: 0, log, runId: 'fast-2', commit: HEAD })
  assert.equal(G.report({ dir: dir2, runId: 'fast-2', fast: true }).fast_gate_pass, false)
  // ugyanez a teljes módban: a kimaradt csoportok NOT_RUN, nem PASS
  assert.equal(G.report({ dir, runId: 'fast-1' }).strict_pass, false)
  G.record({ dir, name: 'F21 negativ biztonsagi csomag (nyitott kapu)', status: 'FAIL', sec: 1, exit: 1, log, runId: 'fast-1', commit: HEAD })
  assert.equal(G.report({ dir, runId: 'fast-1', fast: true }).fast_gate_pass, false)
})

test('F31.4 lezárási időkorlát: külön CLEANUP_FAIL, az üzleti eredmény (PASS) megmarad; ellenőrzési időkorlát továbbra is hiba', async () => {
  const lines: string[] = []
  const r = await boundedCleanup(new Promise(() => {}), 30, 'browser.close', { log: (m: string) => lines.push(m) })
  assert.equal(r, undefined)
  assert.match(lines[0], /^VK_CLEANUP_FAIL browser\.close/)
  await assert.rejects(boundedCleanup(Promise.reject(new Error('valódi hiba')), 30, 'browser.close', { log: () => {} }), /valódi hiba/)
  await assert.rejects(bounded(new Promise(() => {}), 30, 'page.evaluate'), /IDŐKORLÁT/)
  const dir = tmp(); const log = join(dir, 'c.log'); writeFileSync(log, `# pass 5\n# fail 0\n${lines[0]}\n`)
  const rec = G.record({ dir, name: 'CSP-smoke (sajat next start)', status: 'PASS', sec: 1, exit: 0, log, runId: 'c-1', commit: HEAD })
  assert.equal(rec.status, 'PASS'); assert.equal(rec.cleanup, 'FAIL')
  const rep = G.report({ dir, runId: 'c-1' })
  assert.deepEqual(rep.cleanup_fail, ['csp-smoke'])
  assert.equal(rep.rows.find((x: any) => x.id === 'csp-smoke').status, 'PASS')
  // a futtató a cleanup-jelzést külön állapotszövegként rögzíti, a master külön lépésként – kényszerített kilépés nincs
  assert.match(runner, /CLEANUP_FAIL \(lezárási időkorlát; üzleti eredmény megőrizve\)/)
  assert.match(master, /'E2E cleanup: '/)
  assert.doesNotMatch(readFileSync('scripts/vk-test-env/_pwbounds.mjs', 'utf8'), /process\.exit\(/)
})

test('F31.5 master: REUSED = bizonyítékkal átvett PASS; NOT_RUN/INTERRUPTED nem PASS; OUT_OF_SCOPE csak -Fast módban megengedett', () => {
  assert.match(master, /elseif \(\$s -match '\^REUSED'\) \{ 'REUSED' \}/)
  assert.match(master, /\$b = @\('BLOCKED', 'BLOCKED_DEPENDENCY', 'SKIP', 'NOT_RUN', 'INTERRUPTED'\); if \(-not \$Fast\) \{ \$b \+= 'OUT_OF_SCOPE' \}/)
  assert.match(master, /elseif \(\$Fast\) \{ 'FAST_GATE_PASS' \}/)
  assert.match(master, /mode = \$\(if \(\$Uat\) \{ 'UAT' \} elseif \(\$Fast\) \{ 'FAST_RELEASE_GATE' \} else \{ 'FULL' \}\)/)
  assert.match(master, /FELFEDEZŐ mód \(-Explore\)/)
  assert.match(runner, /-Fast és az -Only együtt nem adható meg/)
  // a launcher alapból gyors kapu, teljes regresszió csak VK_FULL=1-gyel; felfedező mód csak kérdés után
  assert.match(tpl, /'-Fast'\)/); assert.match(tpl, /\$env:VK_FULL/); assert.match(tpl, /Felfedező kipróbálás indítása\? \(igen\/nem\)/)
})

test('F31.6 Védett Család / Védett Útvonal: production-diff és új tesztsikertelenség FAIL; az ismert alapvonal nem bővül automatikusan', () => {
  const base = ['x ismert']
  assert.equal(judge({ diff: [], failing: ['x ismert'], baseline: base, counts: { pass: 10, fail: 1 } }).ok, true)
  assert.equal(judge({ diff: ['lib/family/a.ts'], failing: [], baseline: base, counts: { pass: 10, fail: 0 } }).ok, false)
  assert.equal(judge({ diff: [], failing: ['új hiba'], baseline: base, counts: { pass: 10, fail: 1 } }).ok, false)
  assert.equal(judge({ diff: [], failing: [], baseline: base, counts: { pass: 0, fail: 0 } }).ok, false, 'nulla lefutott teszt nem PASS')
  assert.deepEqual(tapFailures('ok 1 - a\n    not ok 2 - b # x\nnot ok 3 - c\n'), ['b', 'c'])
  for (const p of ['app/csalad', 'app/vedett-utvonal', 'lib/family', 'lib/vedett-route']) assert.ok(PROTECTED_PATHS.includes(p))
  const bl = JSON.parse(readFileSync('docs/vedett-karrier/release/protected-modules-baseline.json', 'utf8'))
  assert.equal(bl.production_commit, '0a57e17a65cead2ac80b9f82a557ed6786d29d18')
  assert.ok(bl.known_failing.length <= 15)
  assert.match(master, /protected-modules-check\.mjs/)
})
