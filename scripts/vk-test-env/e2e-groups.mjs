#!/usr/bin/env node
/**
 * F28 – az E2E-futtató tesztcsoport-katalógusa, csoportonkénti atomi eredményei, bizonyítékalapú újrafelhasználása és
 * végső jelentése (PASS / FAIL / TIMEOUT / BLOCKED / SKIP / NOT_RUN / REUSED).
 *
 * Újrafelhasználás (REUSED) – csak ha MINDEN igaz:
 *   • a csoport újrafelhasználható (teszt, nem infrastruktúra és nem más csoport által használt kimenet előállítója);
 *   • a korábbi rekord sértetlen (record_sha256) és PASS, belső FAIL/SKIP/BLOCKED nélkül;
 *   • az ujjlenyomat bájtra azonos: a csoport parancssora (a futtató forrásából), a tesztszkript és tranzitív relatív importjai,
 *     a futtató összes `$env:VK_*` beállítása, a csoport hatóköre (db: migrációk + teszt-fixture + lockfile; app: ezen felül a
 *     teljes alkalmazáskód), a deklarált referenciaadatok SHA256-ja és a Node fő verziója;
 *   • a munkakönyvtár a csoport bemeneteiben tiszta (nem véglegesített változás → soha nem egyezik).
 * Korábbi eredmény soha nem másolódik át egyszerűen: a jelentés REUSED állapotként, a forrásfutás azonosítójával és a
 * bizonyíték (napló) SHA256-jával mutatja.
 *
 *   node scripts/vk-test-env/e2e-groups.mjs decide  --name=<csoport> [--dir=.vk-test-env]
 *   node scripts/vk-test-env/e2e-groups.mjs record  --name=<csoport> --status=PASS|FAIL|TIMEOUT|BLOCKED|SKIP --sec=N --exit=N --log=<napló> --run-id=<id>
 *   node scripts/vk-test-env/e2e-groups.mjs report  --run-id=<id> [--out=<json>] [--md=<md>]
 *   node scripts/vk-test-env/e2e-groups.mjs archive --run-dir=<.vk-test-env> --wt-dir=<worktree .vk-test-env>   (a master a régi futást menti)
 */
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, copyFileSync, statSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { pathToFileURL } from 'node:url'

export const RUNNER = 'scripts/vk-test-env/run-e2e-windows.ps1'
const SCOPE_DB = ['supabase/migrations', 'supabase/test-env', 'supabase/deploy', 'package.json', 'package-lock.json', '.gitattributes']
const SCOPE_APP = [...SCOPE_DB, 'app', 'components', 'lib', 'hooks', 'public', 'middleware.ts', 'next.config.mjs', 'tailwind.config.ts', 'postcss.config.js', 'tsconfig.json', 'scripts/vk-test-env/render']
// F30: a 'scripts/e2e' nem hatókör: a csoport ténylegesen használt e2e-szkriptjei az inputClosure-ben (import + szkriptútvonal-literál)
// szerepelnek, így egy e2e-szkript módosítása csak az azt használó csoportokat érvényteleníti
// A futtató minden Node-csoportot a watchdoggal indít (Run-Step: --import) → része minden ujjlenyomatnak
const IMPLICIT = ['scripts/vk-test-env/_watchdog.mjs', 'scripts/vk-test-env/_watchdog-hard.cjs']
const BOOKKEEPING = new Set(['VK_E2E_RUN_ID', 'VK_E2E_COMMIT', 'VK_E2E_SCOPE', 'VK_E2E_NO_REUSE'])
export const FP_VERSION = 2   // F30: az ujjlenyomat-algoritmus változata (a rekordban fingerprint_v)
export const STATUSES = ['PASS', 'REUSED', 'FAIL', 'TIMEOUT', 'INTERRUPTED', 'BLOCKED', 'SKIP', 'NOT_RUN', 'OUT_OF_SCOPE', 'N/A']

// ── katalógus: stabil azonosító, sorrend, függőség, újrafelhasználhatóság ─────────────────────────────────────────────────
// kind: infra (mindig fut: a későbbi csoportok előfeltétele) | test. scope: db | app. producer: más csoport használja a kimenetét.
// F31: kockázati szint (TEST_RISK_CLASSIFICATION.md): RELEASE_CRITICAL = minden kiadás előtt kötelező (FAST_RELEASE_GATE);
// REGRESSION = CI-ben / az érintett funkció változásakor; DIAGNOSTIC = teljesítmény, környezet, teljes söprés. Infra: előfeltétel.
// Tesztet nem törlünk: a teljes regresszió (alapmód) továbbra is MINDEN csoportot futtat.
export const TIERS = ['RELEASE_CRITICAL', 'REGRESSION', 'DIAGNOSTIC']
const G = (id, name, o = {}) => ({ id, name, kind: 'test', scope: 'app', deps: [], ref: [], producer: false, tier: o.kind === 'infra' ? 'INFRA' : undefined, ...o })
export const CATALOG = [
  G('env-guard', 'env-fajl-or (nincs hosztolt Supabase a .env* fajlokban)', { kind: 'infra' }),
  G('stack', 'paritasos futtato -Keep (valtozatlan, sajat stack)', { kind: 'infra' }),
  G('stack-creds', 'helyi kapcsolati adatok (sajat stack)', { kind: 'infra', deps: ['stack'] }),
  G('db-a-stage', 'legacy fixture + F1 atomi + F2 (apply-db, A szakasz)', { kind: 'infra', deps: ['stack-creds'] }),
  G('delta-rehearsal', 'indulási delta próbafuttatás', { kind: 'infra', deps: ['db-a-stage'] }),
  G('db-delta', 'Karrier delta migrációk (apply-db)', { kind: 'infra', deps: ['delta-rehearsal'] }),
  G('employer-b', 'B munkaltato (helyi GoTrue)', { kind: 'infra', deps: ['db-delta'] }),
  G('rls-f2', 'PostgREST/RLS (valodi API, F2)', { scope: 'db', deps: ['db-delta'], tier: 'RELEASE_CRITICAL' }),
  G('ref-import-syn', 'referencia-import (szintetikus)', { scope: 'db', deps: ['db-delta'], tier: 'REGRESSION' }),
  G('ref-v05-db', 'v0.5 referenciacsomag (helyi DB: FK, tartomany, ismetelt import)', { scope: 'db', deps: ['db-delta'], ref: ['VK_V05_FILE'], producer: true, tier: 'REGRESSION' }),
  G('ref-v06-dry', 'F8.4 valodi v0.6 csomag: import dry-run (helyi DB)', { scope: 'db', deps: ['db-delta'], ref: ['VK_V06_FILE'], tier: 'REGRESSION' }),
  G('browser', /^bongeszo \(pg \+ playwright /, { kind: 'infra' }),
  G('app-server', /^next (dev|start) \(sajat folyamat/, { kind: 'infra', deps: ['db-delta', 'browser'] }),
  // F30: csak -Uat módban futnak (a tulajdonosi UAT előkészítése); technikai futásban N/A – NEM NOT_RUN (19c79d1: 2 hamis NOT_RUN)
  G('uat-roles', 'UAT: szintetikus szerepkörök (helyi)', { kind: 'infra', deps: ['app-server'], mode: 'uat' }),
  G('uat-smoke-early', 'UAT: automatikus füstpróba (minden szerepkör, valódi böngésző)', { kind: 'infra', deps: ['uat-roles'], mode: 'uat' }),
  // F32: menüből (fejléc, kattintással) elérhető-e minden funkció – a közvetlen URL-es füstpróba ezt nem bizonyította
  G('uat-nav-early', 'UAT: menünavigációs előellenőrzés (fejléc-menü, kattintással)', { kind: 'infra', deps: ['uat-smoke-early'], mode: 'uat' }),
  G('employer-desktop', 'E2E munkaltatoi folyamat (desktop)', { deps: ['app-server', 'employer-b'], reuse: false, tier: 'RELEASE_CRITICAL' }),   // több parancsból álló csoport: mindig fut
  G('employer-mobile', 'E2E munkaltatoi folyamat (mobile)', { deps: ['app-server', 'employer-b'], reuse: false, tier: 'RELEASE_CRITICAL' }),
  G('legacy-urls', 'F2 regi VedettMunka URL-ek (HTTP)', { deps: ['app-server'], tier: 'RELEASE_CRITICAL' }),
  G('compass', 'E2E Karrieriranytu (asztali + mobil)', { deps: ['app-server'], tier: 'REGRESSION' }),
  G('pref-fixture', 'preferencia-fixture (valodi trigger, ROLLBACK)', { scope: 'db', deps: ['db-delta'], tier: 'REGRESSION' }),
  G('ref-e2e-v05', 'E2E referenciaadat (tenyleges csomag)', { deps: ['app-server', 'ref-v05-db'], ref: ['VK_V05_FILE'], tier: 'REGRESSION' }),
  G('ref-e2e-v06', 'E2E referenciaadat (valodi v0.6 csomag: import + funkcionalis)', { deps: ['app-server'], ref: ['VK_V06_FILE'], tier: 'REGRESSION' }),
  G('f11-f13-db', 'F11-F13 DB/RLS (valodi API)', { scope: 'db', deps: ['db-delta'], tier: 'RELEASE_CRITICAL' }),
  G('f8-synthetic', 'F8 szintetikus v0.6 csomag (valodi pipeline)', { scope: 'db', deps: ['db-delta'], producer: true, tier: 'REGRESSION' }),
  G('onet', 'F25.1 O*NET 31.0 forraskompatibilitas (valodi fajl)', { scope: 'db', ref: ['VK_ONET_DIR'], tier: 'DIAGNOSTIC' }),
  G('f9-f12-browser', 'F9-F12 bongeszo E2E (valodi CSS, axe, lablec)', { deps: ['app-server', 'f8-synthetic'], tier: 'REGRESSION' }),
  G('f9-axe', 'F9 szakertoi felulet axe (lablec is)', { deps: ['f9-f12-browser'], tier: 'REGRESSION' }),
  G('f8-coverage', 'F8 lefedettseg v0.5->v0.6 (szintetikus, SZINTETIKUS jelolessel)', { scope: 'db', deps: ['f8-synthetic'], tier: 'REGRESSION' }),
  G('f8-alternatives', 'F8 alternativ jeloltek: import -> validacios koteg (DB/RLS)', { scope: 'db', deps: ['f8-synthetic'], tier: 'REGRESSION' }),
  G('f9-validation-db', 'F9 validacio DB/RLS', { scope: 'db', deps: ['f8-synthetic'], tier: 'REGRESSION' }),
  G('f9-workspace-db', 'F9 munkafelulet DB/RLS', { scope: 'db', deps: ['db-delta'], tier: 'REGRESSION' }),
  G('w2-f12-f9-db', 'W2 F12 profil + F9 DB-oldali szures/tomeges DB/RLS', { scope: 'db', deps: ['db-delta'], tier: 'REGRESSION' }),
  G('f17-f18-db', 'F17/F18 DB/RLS', { scope: 'db', deps: ['db-delta'], tier: 'REGRESSION' }),
  G('f13-f20-db', 'F13/F20 admin DB/RLS', { scope: 'db', deps: ['db-delta'], tier: 'RELEASE_CRITICAL' }),
  G('f19-pref-db', 'F19 preferencialap v2 DB/RLS', { scope: 'db', deps: ['db-delta'], tier: 'REGRESSION' }),
  G('f21-security', 'F21 negativ biztonsagi csomag (nyitott kapu)', { deps: ['app-server'], tier: 'RELEASE_CRITICAL' }),
  G('f9-workspace-e2e', 'F9 munkafelulet E2E', { deps: ['app-server'], tier: 'REGRESSION' }),
  G('w2-f12-f9-e2e', 'W2 F12 profilszerkesztes + F9 tomeges E2E', { deps: ['app-server'], tier: 'REGRESSION' }),
  G('f17-f18-e2e', 'F17/F18 E2E', { deps: ['app-server'], tier: 'REGRESSION' }),
  G('f13-f20-admin-e2e', 'F13/F20 admin E2E', { deps: ['app-server'], tier: 'REGRESSION' }),
  G('f40-a11y', 'F40 akadálymentességi söprés (7 nézet)', { deps: ['app-server'], tier: 'DIAGNOSTIC' }),
  G('f39-db', 'F39 üzemmód DB-teszt', { scope: 'db', deps: ['db-delta'], tier: 'RELEASE_CRITICAL' }),
  G('f41-rls-audit', 'F41 RLS-/jogosultsági audit', { scope: 'db', deps: ['db-delta'], tier: 'RELEASE_CRITICAL' }),
  G('f39-browser', 'F39 üzemmód böngészős smoke', { deps: ['app-server'], tier: 'RELEASE_CRITICAL' }),
  G('w2-onboarding', 'F28–F30 kezdőlap + onboarding + Iránytű E2E', { deps: ['app-server'], tier: 'REGRESSION' }),
  G('w3-share-security', 'F34 megosztási token biztonsági teszt', { deps: ['app-server'], tier: 'RELEASE_CRITICAL' }),
  G('w3-browse-share', 'F32/F34 böngészés + bejelentés + megosztás E2E', { deps: ['app-server'], tier: 'REGRESSION' }),
  G('w4-employer', 'F35/F36/F37 munkáltatói életciklus E2E', { deps: ['app-server'], tier: 'RELEASE_CRITICAL' }),
  G('w4-admin-mobile', 'F38 admin mobil E2E (375 px)', { deps: ['app-server'], tier: 'DIAGNOSTIC' }),
  G('c1-header-pref', 'F11/F16/F19 fejlec + preferencialap E2E (PDF is)', { deps: ['app-server'], tier: 'REGRESSION' }),
  G('f16-inventory', 'F16 utvonal-leltar (zsakutca, hiba-/betoltesi allapot)', { deps: ['app-server'], tier: 'RELEASE_CRITICAL' }),
  G('f16-flow', 'F16 teljes felhasznaloi folyamat E2E (desktop + mobil 320/375, axe)', { deps: ['app-server'], tier: 'RELEASE_CRITICAL' }),
  G('f12-scenarios', 'F12 12 munkaltatoi forgatokonyv E2E', { deps: ['app-server', 'employer-b'], tier: 'REGRESSION' }),
  G('retention', 'megorzesi cleanup (dry-run, helyi)', { scope: 'db', deps: ['db-delta'], tier: 'RELEASE_CRITICAL' }),
  G('uat-accounts', 'UAT-fiokok (szintetikus) – automatikus', { kind: 'infra', deps: ['f8-synthetic', 'app-server'] }),
  G('uat-smoke', 'UAT-fustproba – automatikus', { deps: ['uat-accounts'], tier: 'RELEASE_CRITICAL' }),
  G('csp-smoke', 'CSP-smoke (sajat next start)', { deps: ['browser'], tier: 'RELEASE_CRITICAL' }),
]

export const findGroup = (name) => CATALOG.find(g => (g.name instanceof RegExp ? g.name.test(name) : g.name === name)) ?? null
export const reusable = (g) => !!g && g.kind === 'test' && !g.producer && g.reuse !== false

// ── ujjlenyomat ────────────────────────────────────────────────────────────────────────────────────────────────────────
const git = (args, opt = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 << 20, ...opt })
const sha = (s) => createHash('sha256').update(s).digest('hex')
const show = (rev, path) => { try { return git(['show', `${rev}:${path}`]) } catch { return null } }

/** A futtató forrásából a csoport parancssora (a csoportnév utáni első idézett sztring a Run-Step / @(...) elemben). */
export function commandFor(runnerSrc, name) {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = runnerSrc.match(new RegExp(`(?:Run-Step|@\\()\\s*'${esc}'\\s*,?\\s*(?:'([^']*)'|"((?:[^"\`]|\`.)*)")`))
  return m ? (m[1] ?? m[2]) : null
}
/** A futtató összes `$env:VK_*` (és E2E_/RATE_LIMIT_) beállítása – rendezve; bármely változás minden ujjlenyomatot érint. */
export function envAssignments(runnerSrc) {
  // F30: a futás-nyilvántartó változók (azonosító, commit, hatókör, újrafelhasználás-kapcsoló) a teszt viselkedését nem
  // befolyásolják – nem részei az ujjlenyomatnak (különben egy új nyilvántartó sor minden korábbi bizonyítékot érvénytelenítene)
  return [...runnerSrc.matchAll(/\$env:((?:VK|E2E|RATE_LIMIT|NEXT_PUBLIC)_[A-Z0-9_]+)\s*=\s*([^;\r\n]+)/g)]
    .filter(m => !BOOKKEEPING.has(m[1])).map(m => `${m[1]}=${m[2].trim()}`).sort()
}
/** A parancs által futtatott szkriptek + tranzitív relatív importjaik (az adott reviziónál). */
export function inputClosure(rev, cmd) {
  const seen = new Set(), alias = new Set(); const todo = [...IMPLICIT, ...[...(cmd ?? '').matchAll(/(scripts\/[A-Za-z0-9_./-]+\.(?:mjs|js|ts))/g)].map(m => m[1])]
  while (todo.length) {
    let f = todo.pop(); if (seen.has(f)) continue
    // F30: a lib/ TypeScript-modulok kiterjesztés nélkül importálnak (Next/TS-konvenció) – ugyanúgy oldjuk fel, mint a tsx-loader;
    // korábban ez „HIÁNYZIK”-ként minden ilyen csoport ujjlenyomatát megakadályozta (19c79d1: 0 REUSED egyik oka)
    let real = f, src = show(rev, f)
    if (src == null && !/\.(?:mjs|cjs|js|ts|tsx|json)$/.test(f)) {
      for (const c of [`${f}.ts`, `${f}.tsx`, `${f}.mjs`, `${f}.js`, `${f}/index.ts`, `${f}/index.tsx`]) { const t = show(rev, c); if (t != null) { real = c; src = t; break } }
    }
    if (src == null) { seen.add(`${f}#HIÁNYZIK`); continue }
    if (real !== f) { alias.add(f); seen.add(f); if (seen.has(real)) continue }
    seen.add(real); f = real
    for (const m of src.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) todo.push(posix.normalize(posix.join(posix.dirname(f), m[1])))
    // F30: a forrásban szereplő, repo-gyökérhez viszonyított szkriptútvonalak (pl. gyermekfolyamatként indított szkript) is bemenetek
    for (const m of src.matchAll(/['"`](scripts\/[A-Za-z0-9_./-]+\.(?:mjs|js|cjs|ts))['"`]/g)) todo.push(m[1])
  }
  return [...seen].filter(x => !alias.has(x)).sort()
}
const treeHash = (rev, paths) => { const t = git(['ls-tree', '-r', rev, '--', ...paths]); return sha(t) }
const fileHash = (p) => { try { const st = statSync(p); if (st.isDirectory()) return sha(readdirSync(p).sort().map(f => `${f}:${fileHash(join(p, f))}`).join('\n')); return sha(readFileSync(p)) } catch { return 'nincs' } }

/** env: a referenciaadat-útvonalak (a ref-hash a tartalomból számol, nem az útvonalból). */
export function fingerprint(group, rev = 'HEAD', env = process.env) {
  if (!reusable(group)) return null
  const runnerSrc = show(rev, RUNNER); if (runnerSrc == null) return null
  const cmd = commandFor(runnerSrc, group.name); if (!cmd) return null
  const inputs = inputClosure(rev, cmd)
  if (inputs.some(f => f.endsWith('#HIÁNYZIK'))) return null
  const parts = {
    v: FP_VERSION, group: group.id, cmd, env: envAssignments(runnerSrc),
    scope: treeHash(rev, group.scope === 'db' ? SCOPE_DB : SCOPE_APP),
    inputs: treeHash(rev, inputs),
    ref: Object.fromEntries(group.ref.map(k => [k, env[k] ? fileHash(env[k]) : 'nincs'])),
    node: process.versions.node.split('.')[0],
  }
  return { fp: sha(JSON.stringify(parts)), inputs, parts }
}
/** Nem véglegesített változás a csoport bemeneteiben → nem egyezhet. */
export function dirtyInputs(group, inputs) {
  const paths = [...(group.scope === 'db' ? SCOPE_DB : SCOPE_APP), ...inputs, RUNNER]
  return git(['status', '--porcelain', '--', ...paths]).trim() !== ''
}

// ── atomi rekordok ─────────────────────────────────────────────────────────────────────────────────────────────────────
export const recordHash = (r) => { const { record_sha256, ...rest } = r; return sha(JSON.stringify(rest, Object.keys(rest).sort())) }
export function atomicWrite(file, obj) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`; writeFileSync(tmp, JSON.stringify(obj, null, 1) + '\n'); renameSync(tmp, file)
}
export function readRecord(file) {
  try {
    const r = JSON.parse(readFileSync(file, 'utf8'))
    if (!r || typeof r !== 'object' || r.record_sha256 !== recordHash(r)) return { error: 'sérült ellenőrzőpont (record_sha256 eltér)' }
    return { record: r }
  } catch (e) { return { error: `olvashatatlan ellenőrzőpont: ${e.message.slice(0, 120)}` } }
}
const groupsDir = (dir) => join(dir, 'groups')
const recFile = (dir, id) => join(groupsDir(dir), `${id}.json`)                       // a csoport legutóbbi saját rekordja (bármely futás)
const runFile = (dir, runId, id) => join(groupsDir(dir), `run-${runId}`, `${id}.json`)  // az adott futás rekordja (a jelentés forrása)

/** Belső eredmény a csoport naplójából (aggregate-internal szabályai szerint: FAIL/SKIP/BLOCKED sorok és összesítők). */
export function internalOf(logText) {
  const t = logText ?? ''
  const fail = (t.match(/^(?:\s*)FAIL[:\s]/gm) ?? []).length
  const skip = (t.match(/^(?:\s*)SKIP[:\s]/gm) ?? []).length
  const blocked = (t.match(/^(?:\s*)BLOCKED[:\s]/gm) ?? []).length
  const watchdog = /WATCHDOG:|IDŐTÚLLÉPÉS/.test(t)
  return { fail, skip, blocked, watchdog, clean: !fail && !skip && !blocked && !watchdog }
}

export function record({ dir, name, status, sec, exit, log, runId, commit, env = process.env }) {
  const g = findGroup(name); const id = g?.id ?? name.replace(/[^A-Za-z0-9]+/g, '_')
  const fpr = g ? fingerprint(g, 'HEAD', env) : null
  const logText = log && existsSync(log) ? readFileSync(log, 'utf8') : null
  const r = {
    schema: 'vk-e2e-group/1', id, name, status, exit_code: Number(exit), seconds: Number(sec), run_id: runId, commit,
    fingerprint: fpr && !dirtyInputs(g, fpr.inputs) ? fpr.fp : null, fingerprint_v: FP_VERSION, recorded_at: new Date().toISOString(),
    log_sha256: logText == null ? null : sha(logText), internal: logText == null ? null : internalOf(logText),
    cleanup: logText == null ? null : /^VK_CLEANUP_FAIL\b/m.test(logText) ? 'FAIL' : 'OK',   // F31: külön státusz, az üzleti eredményt nem írja felül
  }
  r.record_sha256 = recordHash(r)
  atomicWrite(runFile(dir, runId, id), r); atomicWrite(recFile(dir, id), r); return r
}

/** Újrafelhasználási döntés: { action: 'REUSE'|'RUN', reason, evidence? }. */
export function decide({ dir, name, runId, env = process.env }) {
  const g = findGroup(name)
  if (!g) return { action: 'RUN', reason: 'nincs a katalógusban' }
  if (!reusable(g)) return { action: 'RUN', reason: g.kind === 'infra' ? 'infrastruktúra – mindig fut' : g.producer ? 'kimenetet állít elő más csoportnak – mindig fut' : 'több parancsból álló csoport – mindig fut' }
  const cur = fingerprint(g, 'HEAD', env)
  if (!cur) return { action: 'RUN', reason: 'az ujjlenyomat nem képezhető (parancs vagy bemenet hiányzik)' }
  if (dirtyInputs(g, cur.inputs)) return { action: 'RUN', reason: 'nem véglegesített változás a bemenetekben' }
  const candidates = []
  const own = recFile(dir, g.id)
  if (existsSync(own)) { const x = readRecord(own); if (x.error) return { action: 'RUN', reason: x.error }; candidates.push({ ...x.record, source: 'korábbi futás (azonos ellenőrzőpont-könyvtár)' }) }
  for (const a of legacyRecords(dir)) { const r = a.groups.find(x => x.name === g.name); if (r) candidates.push({ ...r, source: `archivált futás ${a.run_id} (${a.commit.slice(0, 7)})` }) }
  // az első sikertelenség nem rejthető el: ha a legutóbbi saját, azonos ujjlenyomatú kísérlet nem PASS, a csoport újra fut
  const latest = candidates[0]
  if (latest && latest.source.startsWith('korábbi futás') && latest.run_id !== runId && latest.fingerprint === cur.fp && latest.status !== 'PASS')
    return { action: 'RUN', reason: `a legutóbbi azonos ujjlenyomatú kísérlet ${latest.status} (${latest.run_id}) – nem vehető át korábbi PASS` }
  for (const c of candidates) {
    if (c.run_id && c.run_id === runId) continue
    if (c.status !== 'PASS') continue
    if (!c.internal || !c.internal.clean) continue
    // F30: azonos algoritmus-változatú rögzített ujjlenyomat közvetlenül összevethető. Régebbi (vagy hiányzó) ujjlenyomatnál a
    // rögzített commitnál ÚJRASZÁMOLJUK – de csak referenciaadat-bemenet nélküli csoportra (a referenciafájl korábbi tartalma
    // utólag nem igazolható, ezért ott nincs visszamenőleges átvétel).
    const fp = c.fingerprint && c.fingerprint_v === FP_VERSION ? c.fingerprint
      : (c.commit && !g.ref.length ? fingerprint(g, c.commit, env)?.fp : null)
    if (fp && fp === cur.fp) return { action: 'REUSE', reason: `ujjlenyomat egyezik (${cur.fp.slice(0, 12)})`, evidence: { source: c.source, run_id: c.run_id, commit: c.commit, log_sha256: c.log_sha256, fingerprint: cur.fp } }
  }
  return { action: 'RUN', reason: candidates.length ? 'nincs érvényes, egyező ujjlenyomatú, belsőleg is tiszta PASS' : 'nincs korábbi bizonyíték' }
}

// ── archivált (régi formátumú) futás: master-report.json + master-logs/e2e.log + a csoportnaplók ─────────────────────────
/** A master a futás elején ide menti az előző futás bizonyítékait (mielőtt a worktree újraépülne). */
export function archive({ runDir, wtDir }) {
  const mr = join(runDir, 'master-report.json'); const e2e = join(runDir, 'master-logs', 'e2e.log')
  if (!existsSync(mr) || !existsSync(e2e)) return { archived: false, reason: 'nincs előző futás (master-report.json + master-logs/e2e.log)' }
  const j = JSON.parse(readFileSync(mr, 'utf8').replace(/^\uFEFF/, ''))
  if (!/^[0-9a-f]{40}$/.test(j.commit ?? '') || !j.run_id) return { archived: false, reason: 'a master-report.json nem tartalmaz commitot / futásazonosítót' }
  const out = join(runDir, 'evidence-archive', `${j.commit.slice(0, 7)}-${j.run_id}`)
  if (existsSync(join(out, 'archive.json'))) return { archived: false, reason: 'már archiválva', dir: out }
  mkdirSync(join(out, 'logs'), { recursive: true })
  const files = {}
  const put = (src, rel) => { if (!existsSync(src)) return; const dst = join(out, rel); copyFileSync(src, dst); files[rel] = sha(readFileSync(dst)) }
  put(mr, 'master-report.json'); put(e2e, 'e2e.log')
  const logs = wtDir ? join(wtDir, 'logs') : null
  if (logs && existsSync(logs)) for (const f of readdirSync(logs)) if (/^e2e-.*\.log$/.test(f)) put(join(logs, f), join('logs', f))
  const meta = { schema: 'vk-e2e-archive/1', run_id: j.run_id, commit: j.commit, archived_at: new Date().toISOString(), files }
  meta.archive_sha256 = sha(JSON.stringify(files)); atomicWrite(join(out, 'archive.json'), meta)
  return { archived: true, dir: out, files: Object.keys(files).length }
}
const lf = (n) => n.replace(/[^A-Za-z0-9]+/g, '_')
/** Régi futás csoporteredményei: a futtató PASS-sora (név + „PASS (N mp)”) az e2e.log-ban, ÉS a csoport saját naplója. */
export function legacyRecords(dir) {
  const base = join(dir, 'evidence-archive'); if (!existsSync(base)) return []
  const out = []
  for (const d of readdirSync(base)) {
    const ad = join(base, d); let meta
    try { meta = JSON.parse(readFileSync(join(ad, 'archive.json'), 'utf8')) } catch { continue }
    // integritás: minden archivált fájl SHA256-ja egyezik; különben az archívum nem használható
    if (meta.archive_sha256 !== sha(JSON.stringify(meta.files)) || Object.entries(meta.files).some(([rel, h]) => !existsSync(join(ad, rel)) || sha(readFileSync(join(ad, rel))) !== h)) continue
    const e2e = readFileSync(join(ad, 'e2e.log'), 'utf8')
    const groups = []
    for (const m of e2e.matchAll(/^(.+?)\s+(PASS|FAIL[^\r\n]*?|SKIP[^\r\n]*?)\s+\((\d+) mp\)\s*$/gm)) {
      const name = m[1].trim(); const status = m[2].startsWith('PASS') ? 'PASS' : m[2].startsWith('SKIP') ? 'SKIP' : 'FAIL'
      const gl = join(ad, 'logs', `e2e-${lf(name)}.log`); const text = existsSync(gl) ? readFileSync(gl, 'utf8') : null
      groups.push({ name, status, seconds: Number(m[3]), run_id: meta.run_id, commit: meta.commit, fingerprint: null,
        log_sha256: text == null ? null : sha(text), internal: text == null ? null : internalOf(text) })
    }
    out.push({ run_id: meta.run_id, commit: meta.commit, groups })
  }
  return out
}

// ── végső jelentés: a katalógus MINDEN csoportja szerepel (NOT_RUN, ha nem jutott el odáig) ──────────────────────────────
/** F31: FAST_RELEASE_GATE kiválasztás – a RELEASE_CRITICAL tesztcsoportok + a futásukhoz szükséges (nem infra) tesztcsoport-
 *  előfeltételek tranzitív lezártja (pl. uat-smoke → uat-accounts → f8-synthetic). Az infra mindig fut. */
export function fastSelection(catalog = CATALOG) {
  const byId = new Map(catalog.map(g => [g.id, g])); const out = new Set()
  const visit = id => { const g = byId.get(id); if (!g) throw new Error(`ismeretlen függőség: ${id}`); for (const d of g.deps) visit(d); if (g.kind !== 'infra') out.add(id) }
  for (const g of catalog) if (g.tier === 'RELEASE_CRITICAL') visit(g.id)
  return catalog.filter(g => out.has(g.id)).map(g => g.id)
}
export function report({ dir, runId, uat = false, fast = false }) {
  const recs = new Map(); const rd = join(groupsDir(dir), `run-${runId}`); const fastSel = new Set(fast ? fastSelection() : [])
  if (existsSync(rd)) for (const f of readdirSync(rd)) {
    if (!f.endsWith('.json')) continue
    const x = readRecord(join(rd, f)); const id = f.replace(/\.json$/, '')
    if (x.error) { recs.set(id, { status: 'FAIL', note: x.error }); continue }
    if (x.record.run_id === runId) recs.set(x.record.id, x.record)
  }
  const rows = CATALOG.map(g => { const r = recs.get(g.id); return r ? { id: g.id, name: r.name ?? String(g.name), status: r.status, seconds: r.seconds ?? null, note: [r.note ?? r.reused_from ?? null, r.cleanup === 'FAIL' ? 'CLEANUP_FAIL: a böngésző/erőforrás lezárása időkorlátba futott – az üzleti eredmény (fenti állapot) megőrizve' : null].filter(Boolean).join(' · ') || null, internal: r.internal ?? null, cleanup: r.cleanup ?? null }
    : g.mode === 'uat' && !uat ? { id: g.id, name: String(g.name), status: 'N/A', seconds: null, note: 'csak -Uat módban fut (a tulajdonosi UAT előkészítése) – technikai futásban nem alkalmazható', internal: null }
    : fast && g.kind !== 'infra' && !fastSel.has(g.id) ? { id: g.id, name: String(g.name), status: 'OUT_OF_SCOPE', seconds: null, note: `FAST_RELEASE_GATE: ${g.tier} – nem része a gyors kapunak, NEM futott (nem PASS; a teljes regresszió futtatja)`, internal: null }
    : { id: g.id, name: String(g.name), status: 'NOT_RUN', seconds: null, note: 'a futás nem jutott el ehhez a csoporthoz', internal: null } })
  for (const [id, r] of recs) if (!CATALOG.some(g => g.id === id)) rows.push({ id, name: r.name ?? id, status: r.status, seconds: r.seconds ?? null, note: 'katalóguson kívüli csoport', internal: r.internal ?? null })
  const counts = Object.fromEntries(STATUSES.map(s => [s, rows.filter(r => r.status === s).length]))
  const clean = counts.FAIL + counts.TIMEOUT + counts.INTERRUPTED + counts.BLOCKED + counts.SKIP + counts.NOT_RUN === 0 && rows.every(r => !r.internal || r.internal.clean)
  // F31: a gyors kapu sikere SOHA nem teljes regressziós PASS (OUT_OF_SCOPE > 0 → strict_pass = false)
  const strict = clean && counts.OUT_OF_SCOPE === 0
  const cleanup_fail = rows.filter(r => r.cleanup === 'FAIL').map(r => r.id)
  return { schema: 'vk-e2e-final/1', run_id: runId, generated_at: new Date().toISOString(), mode: fast ? 'FAST_RELEASE_GATE' : 'FULL', counts, strict_pass: strict,
    fast_gate_pass: fast ? clean : null, cleanup_fail, rows }
}
export function reportMd(rep) {
  const L = [`# E2E végső jelentés (futás ${rep.run_id})`, '', ...(rep.mode === 'FAST_RELEASE_GATE' ? [`Mód: **FAST_RELEASE_GATE** (csak RELEASE_CRITICAL + előfeltételek; ez NEM teljes regresszió) · gyors kapu: **${rep.fast_gate_pass ? 'PASS' : 'NEM PASS'}**`, ''] : []),
    `Szigorú teljes PASS: **${rep.strict_pass ? 'IGEN' : 'NEM'}**`, '', ...(rep.cleanup_fail?.length ? [`CLEANUP_FAIL (külön státusz, üzleti eredmény megőrizve): ${rep.cleanup_fail.join(', ')}`, ''] : []),
    STATUSES.map(s => `${s}: ${rep.counts[s]}`).join(' · '), '', '| # | Azonosító | Csoport | Állapot | mp | Megjegyzés |', '|---|---|---|---|---|---|']
  rep.rows.forEach((r, i) => L.push(`| ${i + 1} | ${r.id} | ${r.name} | ${r.status} | ${r.seconds ?? ''} | ${(r.note ?? '').toString().replace(/\|/g, '/')}${r.internal && !r.internal.clean ? ` (belső: ${r.internal.fail} FAIL, ${r.internal.skip} SKIP, ${r.internal.blocked} BLOCKED${r.internal.watchdog ? ', WATCHDOG' : ''})` : ''} |`))
  return L.join('\n') + '\n'
}

export function reuseRecord({ dir, name, runId, commit, evidence }) {
  const g = findGroup(name)
  const r = { schema: 'vk-e2e-group/1', id: g.id, name, status: 'REUSED', exit_code: 0, seconds: 0, run_id: runId, commit, fingerprint: evidence.fingerprint,
    fingerprint_v: FP_VERSION, recorded_at: new Date().toISOString(), reused_from: `${evidence.source} · napló ${String(evidence.log_sha256).slice(0, 12)}`, log_sha256: evidence.log_sha256,
    internal: { fail: 0, skip: 0, blocked: 0, watchdog: false, clean: true } }
  r.record_sha256 = recordHash(r); atomicWrite(runFile(dir, runId, g.id), r); return r   // a korábbi PASS-rekord érintetlen
}

// ── CLI ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const a = Object.fromEntries(process.argv.slice(3).map(x => { const m = x.match(/^--([^=]+)=(.*)$/s); return m ? [m[1], m[2]] : [x.replace(/^--/, ''), true] }))
  const dir = a.dir ?? '.vk-test-env'
  try {
    switch (process.argv[2]) {
      case 'decide': { const d = decide({ dir, name: a.name, runId: a['run-id'] }); console.log(`${d.action}\t${d.reason}${d.evidence ? `\t${JSON.stringify(d.evidence)}` : ''}`); break }
      case 'reuse': {   // REUSED rekord a futás saját rekordjai közé – a döntés bizonyítékával (nem a régi rekord másolata)
        const d = decide({ dir, name: a.name, runId: a['run-id'] }); if (d.action !== 'REUSE') { console.log(`RUN\t${d.reason}`); process.exit(3) }
        const r = reuseRecord({ dir, name: a.name, runId: a['run-id'], commit: a.commit ?? null, evidence: d.evidence }); console.log(`REUSE\t${d.reason}\t${r.reused_from}`); break
      }
      case 'record': { const r = record({ dir, name: a.name, status: a.status, sec: a.sec ?? 0, exit: a.exit ?? -1, log: a.log, runId: a['run-id'], commit: a.commit ?? null }); console.log(`${r.id}\t${r.status}`); break }
      case 'report': {
        const fast = a.fast === '1' || a.fast === 'true' || a.fast === true
        const rep = report({ dir, runId: a['run-id'], uat: a.uat === '1' || a.uat === 'true', fast })
        if (a.out) atomicWrite(a.out, rep); if (a.md) writeFileSync(a.md, reportMd(rep)); console.log(`E2E VÉGSŐ: ${STATUSES.map(s => `${rep.counts[s]} ${s}`).join(', ')} · szigorú PASS: ${rep.strict_pass ? 'IGEN' : 'NEM'}${fast ? ` · FAST_RELEASE_GATE: ${rep.fast_gate_pass ? 'PASS' : 'NEM PASS'} (nem teljes regresszió)` : ''}${rep.cleanup_fail.length ? ` · CLEANUP_FAIL: ${rep.cleanup_fail.join(',')}` : ''}`)
        process.exit((fast ? rep.fast_gate_pass : rep.strict_pass) ? 0 : 1)
      }
      case 'archive': { const r = archive({ runDir: a['run-dir'] ?? dir, wtDir: a['wt-dir'] }); console.log(r.archived ? `ARCHIVÁLVA\t${r.dir}\t${r.files} fájl` : `NINCS ARCHIVÁLÁS\t${r.reason}`); break }
      case 'fast-ids': console.log(fastSelection().join(',')); break
      case 'catalog': console.log(JSON.stringify(CATALOG.map(g => ({ ...g, name: String(g.name) })), null, 1)); break
      default: console.error('ismeretlen parancs'); process.exit(2)
    }
  } catch (e) { console.error(`HIBA: ${e.message}`); process.exit(2) }
}

