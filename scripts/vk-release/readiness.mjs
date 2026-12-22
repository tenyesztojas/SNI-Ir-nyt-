#!/usr/bin/env node
/**
 * Védett Karrier – egységes release readiness jelentés (CSAK OLVAS; adatbázishoz nem csatlakozik, semmit nem ír élesbe).
 *
 *   node scripts/vk-release/readiness.mjs [--out=.vk-release/readiness.json] [--preflight-json=<prod pre JSON>]
 *        [--backup-evidence=<BACKUP_EVIDENCE.txt>] [--build] [--skip-audit] [--skip-tests]
 *
 * Állapotok: PASS | FAIL | BLOCKED (külső döntés/feltétel hiányzik) | NOT_RUN (nem futott vagy elavult) | NOT_APPLICABLE.
 * Szakaszok: A = zárt funkciókapus technikai telepítés, B = korlátozott pilot, C = nyilvános indulás.
 * A régi bizonyíték csak akkor érvényes, ha a hatókörébe tartozó fájlok a bizonyíték commitja óta nem változtak
 * (docs/vedett-karrier/evidence-registry.json). Szintetikus mentés soha nem production-bizonyíték.
 * A hosztolt tesztkapu itt mindig NOT_SATISFIED; az A szakasz alternatív útja csak tulajdonosi kockázatelfogadással GO.
 * Kilépési kód: 0 = jelentés kész, nincs FAIL; 1 = van FAIL; 2 = hibás paraméter.
 */
import { execSync, spawnSync } from 'node:child_process'
import { evaluateDeps, loadRegister, runAudit, readJson } from './dep-gate.mjs'
import { scopeKey } from './evidence-scope.mjs'
import { spawnSyncSafe } from './spawn-safe.mjs'
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'

const DAY = 24 * 3600e3
const sh = (c) => execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

/** Bizonyíték érvényessége: a hatókör fájljai nem változtak a commit óta (és a commit őse a HEAD-nek). */
export function evidenceValidity(ev, git = sh) {
  try { git(`git merge-base --is-ancestor ${ev.commit} HEAD`) } catch { return { valid: false, why: `a ${ev.commit.slice(0, 7)} nem őse a HEAD-nek` } }
  const changed = git(`git diff --name-only ${ev.commit} HEAD -- ${ev.scope.map(s => `"${s}"`).join(' ')}`)
  return changed ? { valid: false, why: `változott a commit óta: ${changed.split('\n').slice(0, 3).join(', ')}` } : { valid: true, why: 'a hatókör változatlan' }
}

/** Nyilvános repó: titokminták és tiltott fájlok a követett fájlokban (a találat értéke nem jelenik meg). */
export function secretScan(git = sh) {
  const hits = []
  const pats = ['eyJhbGciOiJ[A-Za-z0-9_-]{20,}', 'sb_secret_[A-Za-z0-9]{10,}', '-----BEGIN [A-Z ]*PRIVATE KEY-----',
    'postgres(ql)?://[^:@/ ]+:[^@ ]{8,}@[a-z0-9.-]+\\.(supabase\\.(co|com)|pooler)', 'sk_live_[A-Za-z0-9]{10,}', 'AKIA[0-9A-Z]{16}']
  for (const p of pats) {
    let out = ''; try { out = git(`git grep -lE -e "${p}" HEAD -- . ":(exclude)__tests__" ":(exclude)*.test.ts"`) } catch { /* nincs találat */ }
    if (out) hits.push(`${p.slice(0, 14)}… → ${out.split('\n').length} fájl`)
  }
  const files = git('git ls-files')
  const bad = files.split('\n').filter(f => !/\.example$/.test(f)).filter(f => /(^|\/)(backup-out|selftest-out)\/|\.enc(\.hmac)?$|(^|\/)\.env(\.[\w.-]+)?$|credentials\.local\.json$|BACKUP_EVIDENCE\.txt$/.test(f))
  if (bad.length) hits.push(`tiltott fájl követve: ${bad.slice(0, 3).join(', ')}`)
  return hits
}

/** Production mentési bizonyíték (a hash-ellenőrzést a verify-backup-evidence-karrier.ps1 végzi; itt mód, frissesség, azonosító). */
export function backupEvidence(path, verifiedId, now = Date.now()) {
  if (!path) return { status: 'NOT_RUN', detail: 'nincs megadva (--backup-evidence)' }
  if (!existsSync(path)) return { status: 'NOT_RUN', detail: 'a fájl nem létezik' }
  const t = readFileSync(path, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)
  if (t.some(l => /SELFTEST|szintetikus/.test(l))) return { status: 'FAIL', detail: 'szintetikus (önteszt) bizonyíték – production release-hez tilos' }
  if (t[0] !== 'Mód: PRODUCTION swrhxhbjkrbjrhlcepjb') return { status: 'FAIL', detail: 'nem production mód / nem a várt projekt' }
  const id = (t.find(l => /^Mentésazonosító: vk-karrier-\d{8}-\d{6}$/.test(l)) ?? '').split(': ')[1]
  if (!id) return { status: 'FAIL', detail: 'hiányzó vk-karrier- azonosító' }
  const ts = Date.parse(((t.find(l => l.startsWith('Időpont (UTC): ')) ?? '').slice(15)))
  if (!(now - ts < DAY)) return { status: 'NOT_RUN', detail: `${id}: 24 óránál régebbi vagy hiányzó időpont – friss mentés kell` }
  if (!t.some(l => l.startsWith('Oszlopjog-ellenőrzés: OK '))) return { status: 'FAIL', detail: 'hiányzó oszlopjog-ellenőrzés' }
  if (verifiedId !== id) return { status: 'NOT_RUN', detail: `${id}: a verify-backup-evidence-karrier.ps1 PASS nincs rögzítve erre az azonosítóra` }
  return { status: 'PASS', detail: `${id} (verify PASS, ${new Date(ts).toISOString()})`, id }
}

/** Friss production read-only preflight JSON (--phase=pre): a HEAD commit után, 24 órán belül, állapot none. */
export function preflightEvidence(path, headTime, now = Date.now()) {
  if (!path) return { status: 'NOT_RUN', detail: 'nincs megadva (--preflight-json)' }
  if (!existsSync(path)) return { status: 'NOT_RUN', detail: 'a fájl nem létezik' }
  let r; try { r = readJson(path) } catch { return { status: 'FAIL', detail: 'nem olvasható JSON' } }
  if (r.schema !== 'vk-preflight/1' || r.target?.env !== 'production' || r.phase !== 'pre') return { status: 'FAIL', detail: 'nem production --phase=pre jelentés' }
  const g = Date.parse(r.generated_at)
  if (!(now - g < DAY) || !(g >= headTime)) return { status: 'NOT_RUN', detail: 'elavult: a HEAD commit előtt vagy 24 óránál régebben készült' }
  if (r.result === 'FAIL') return { status: 'FAIL', detail: (r.checks ?? []).filter(c => c.status === 'FAIL').map(c => c.id).join(', ') }
  if (r.state !== 'none') return { status: 'FAIL', detail: `release-állapot: ${r.state}` }
  if (r.result === 'PASS_WITH_MANUAL') return { status: 'BLOCKED', detail: `kézi tételek: ${(r.checks ?? []).filter(c => c.status === 'MANUAL').map(c => c.id).join(', ')}` }
  return { status: r.result === 'PASS' ? 'PASS' : 'FAIL', detail: `${r.result} · ${r.generated_at}` }
}

/** Szakaszdöntés: GO, ha minden, az adott szakaszt blokkoló ellenőrzés PASS. */
/** TAP-összesítő értelmezése. Nulla futott teszt soha nem PASS. */
export function classifyTestRun({ files, status, signal, error, stdout = '', timedOut = false }) {
  const n = k => { const m = stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')); return m ? Number(m[1]) : null }
  const c = { tests: n('tests'), pass: n('pass'), fail: n('fail'), skipped: n('skipped'), todo: n('todo'), cancelled: n('cancelled') }
  const counts = `tests ${c.tests ?? '-'} · pass ${c.pass ?? '-'} · fail ${c.fail ?? '-'} · skipped ${c.skipped ?? '-'} · cancelled ${c.cancelled ?? '-'} · exit ${status ?? '-'}`
  const r = (st, kind, next) => ({ status: st, kind, files, counts: c, detail: `${kind}: ${counts}`, next })
  if (!files) return r('FAIL', 'MISSING_TESTS', 'nincs Karrier tesztfájl – ellenőrizd a __tests__/vedett-karrier mappát')
  if (timedOut || signal === 'SIGTERM' || error?.code === 'ETIMEDOUT') return r('FAIL', 'TIMEOUT', 'a tesztfutás túllépte az időkorlátot')
  if (error) return r('FAIL', 'START_ERROR', `a tesztfutó nem indult: ${error.code ?? error.message}`)
  if (c.tests === null || c.pass === null || c.fail === null) return r('FAIL', 'PARSE_ERROR', 'a TAP-összesítő hiányzik a kimenetből (riporter/Node-verzió?)')
  if (c.tests === 0 || c.pass === 0) return r('FAIL', 'NO_TESTS_RAN', 'nulla teszt futott – nem PASS')
  if (c.fail > 0 || (c.cancelled ?? 0) > 0) return r('FAIL', 'TEST_FAILURE', 'javítsd a bukó teszteket (részletek: node --test --test-reporter=spec …)')
  if (status !== 0) return r('FAIL', 'NONZERO_EXIT', 'a futó nem nullával lépett ki, bár a számok rendben vannak')
  return r('PASS', 'OK', '')
}

/** Maszkolás diagnosztikához: JWT, kapcsolati karakterlánc, jelszó/kulcs/token értékek, e-mail-címek. */
export function maskDiag(t) {
  return String(t).replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, '***JWT***').replace(/postgres(ql)?:\/\/[^\s'"]+/gi, 'postgresql://***')
    .replace(/((?:password|passwd|secret|token|apikey|api_key|service_role)[\w-]*["']?\s*[:=]\s*)["']?[^\s"',]+/gi, '$1***')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '***@***')
}
/** A TAP-kimenet bukó tesztjei (minden szinten): név, hely, hibaüzenet első sorai – maszkolva. */
export function tapFailures(stdout = '') {
  const L = stdout.split(/\r?\n/), out = []
  for (let i = 0; i < L.length; i++) {
    const m = L[i].match(/^(\s*)not ok \d+ - (.*)$/); if (!m) continue
    const ind = m[1].length, f = { name: m[2], depth: ind / 4, location: '', failureType: '', error: [] }
    for (let j = i + 1; j < L.length && j < i + 60; j++) {
      const l = L[j]; if (/^\s*(not )?ok \d+ - /.test(l) || /^\s*# Subtest:/.test(l)) break
      const k = l.trim()
      if (k.startsWith('location:')) f.location = k.slice(9).trim().replace(/^'|'$/g, '').replace(/^.*?(__tests__[\\/])/, '$1')
      else if (k.startsWith('failureType:')) f.failureType = k.slice(12).trim().replace(/^'|'$/g, '')
      else if (k.startsWith('error:') || (f.error.length && f.error.length < 8 && !/^(code|name|stack|expected|actual|operator|\.\.\.|---)/.test(k))) f.error.push(k.replace(/^error:\s*/, ''))
      if (k === '...') break
    }
    out.push({ ...f, error: maskDiag(f.error.filter(Boolean).join(' ').slice(0, 600)) })
  }
  return out
}

function runKarrierTests() {
  // Ugyanaz a hatókör, mint a Linux-láncban (run-local-docker.sh): Karrier + biztonsági tesztek. Explicit, rendezett lista
  // (nem shell-glob) → platformfüggetlen; a fájllista és a tesztesetek manifestje a diagnosztikába kerül.
  const list = []
  for (const dir of ['__tests__/vedett-karrier', '__tests__/security']) {
    try { list.push(...readdirSync(dir).filter(f => f.endsWith('.test.ts')).sort().map(f => `${dir}/${f}`)) } catch { /* nincs */ }
  }
  if (!list.length) return classifyTestRun({ files: 0 })
  const nodeMajor = Number(process.versions.node.split('.')[0])
  const strip = nodeMajor >= 23 ? [] : ['--experimental-strip-types']
  // Explicit TAP: a Node 23+ alapértelmezett riportere nem-TTY kimeneten is 'spec' (ez okozta a Windows/Node 24 "pass ?" hibát).
  mkdirSync('.vk-test-env/diag', { recursive: true })
  const manifestPath = '.vk-test-env/diag/unit-manifest.jsonl'
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-reporter-destination=stdout',
    '--test-reporter=./scripts/vk-release/test-manifest-reporter.mjs', `--test-reporter-destination=${manifestPath}`, ...strip, ...list],
    { encoding: 'utf8', timeout: 20 * 60e3, maxBuffer: 256 << 20, windowsHide: true })
  try {   // fájlonkénti összesítő a manifestből (Linux ↔ Windows összevetéshez)
    const rows = readFileSync(manifestPath, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
    const byFile = {}; for (const x of rows) { const k = x.file ?? '?'; byFile[k] ??= { pass: 0, fail: 0, skip: 0, todo: 0 }; byFile[k][x.status]++ }
    writeFileSync('.vk-test-env/diag/unit-manifest-summary.json', JSON.stringify({ files: list, total: rows.length, by_file: byFile }, null, 2))
  } catch { /* a manifest nem befolyásolja az eredményt */ }
  const c = classifyTestRun({ files: list.length, status: r.status, signal: r.signal, error: r.error, stdout: r.stdout ?? '', timedOut: r.error?.code === 'ETIMEDOUT' })
  // diagnosztika: csak a bukó tesztek (maszkolva) és a sorvég-/platformtények; újrafuttatás nélkül, a meglévő kimenetből
  try {
    mkdirSync('.vk-test-env/diag', { recursive: true })
    const crlf = ['.gitattributes', 'scripts/vk-backup/backup-core.sh', 'scripts/vk-backup/backup-and-restore-test.ps1', 'supabase/deploy/vk_karrier_release_single_tx.sql', list[0]]
      .map(f => { try { return [f, readFileSync(f, 'latin1').includes('\r\n') ? 'crlf' : 'lf'] } catch { return [f, 'hiányzik'] } })
    let autocrlf = ''; try { autocrlf = sh('git config --get core.autocrlf') } catch { /* nincs beállítva */ }
    writeFileSync('.vk-test-env/diag/karrier-unit.json', JSON.stringify({ schema: 'vk-unit-diag/1', generated_at: new Date().toISOString(), node: process.version,
      platform: process.platform, git_autocrlf: autocrlf || null, eol: Object.fromEntries(crlf), kind: c.kind, counts: c.counts,
      failures: c.status === 'PASS' ? [] : tapFailures(r.stdout ?? ''), stderr_tail: c.status === 'PASS' ? '' : maskDiag((r.stderr ?? '').slice(-1500)) }, null, 2))
  } catch { /* a diagnosztika nem befolyásolja az eredményt */ }
  return c
}

/**
 * Funkcionális E2E-lefedettség – elsődleges bizonyíték a strukturált results.json (nem a jelentés szövege).
 * Az aktuális futást a jelentés futásazonosítója azonosítja (nem fájl-időbélyeg): mindhárom csoport (desktop, mobile,
 * discovery) results.json-jának evidence.run_id/commit/scope mezője egyezzen a jelentésével, egyikben se legyen SKIP,
 * és a futás naplóiban se legyen „SKIP” sor. Hiányzó/más futáshoz tartozó/olvashatatlan adat: BLOCKED.
 * @param ev e2eEvidence() eredménye ({ runId, startAt, commit, scope })
 */
export function e2eCoverage(ev, { resultsDir = 'e2e-results', logsDir = '.vk-test-env/logs', groups = ['desktop', 'mobile', 'discovery'] } = {}) {
  const miss = [], skips = []
  if (!ev || !/^[0-9a-f]{32}$/.test(String(ev.runId ?? ''))) return { status: 'BLOCKED', detail: 'a jelentésben nincs futásazonosító (régi futtató) – futtasd újra az E2E-t' }
  for (const g of groups) {
    const f = `${resultsDir}/${g}/results.json`
    if (!existsSync(f)) { miss.push(`${g}: nincs results.json`); continue }
    let j; try { j = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) } catch { miss.push(`${g}: olvashatatlan results.json`); continue }
    if (!j || typeof j !== 'object') { miss.push(`${g}: olvashatatlan results.json`); continue }
    const e = j.evidence ?? {}
    if (e.run_id !== ev.runId) { miss.push(`${g}: más futás eredménye (${e.run_id ? String(e.run_id).slice(0, 8) : 'nincs futásazonosító'})`); continue }
    if (e.commit !== ev.commit) { miss.push(`${g}: más commit (${String(e.commit).slice(0, 7)})`); continue }
    if (ev.scope && e.scope !== ev.scope) { miss.push(`${g}: más E2E-hatókör`); continue }
    if (typeof j.skip !== 'number') { miss.push(`${g}: nincs skip-mező`); continue }
    const names = [...(Array.isArray(j.skips) ? j.skips : []), ...(Array.isArray(j.results) ? j.results.filter(r => r?.status === 'SKIP').map(r => r.name) : [])]
    if (j.skip > 0 || names.length) skips.push(`${g}: ${Math.max(j.skip, names.length)} SKIP (${names.join(' ¦ ') || 'név nélkül'})`)
  }
  // keresztellenőrzés: a futás (kezdése utáni) naplóiban megjelenő SKIP sor akkor is blokkol, ha a strukturált adatból hiányzik
  const since = Number.isFinite(ev.startAt) ? ev.startAt - 60e3 : Infinity
  try {
    for (const n of readdirSync(logsDir).filter(n => /^e2e-.*\.log$/.test(n)).sort()) {
      const f = `${logsDir}/${n}`; let m; try { m = statSync(f).mtimeMs } catch { continue }
      if (!(m >= since)) continue
      const hit = readFileSync(f, 'utf8').split(/\r?\n/).filter(l => /^SKIP\b/.test(l.trim()))
      if (hit.length && !skips.length) skips.push(`napló ${n}: ${hit.length} SKIP sor, a strukturált eredményből hiányzik`)
    }
  } catch { /* nincs naplókönyvtár: csak a strukturált adat számít */ }
  if (miss.length) return { status: 'BLOCKED', detail: `hiányos strukturált bizonyíték: ${miss.join('; ')}${skips.length ? ` · SKIP: ${skips.join('; ')}` : ''}` }
  if (skips.length) return { status: 'BLOCKED', detail: `belső SKIP: ${skips.join('; ')}` }
  return { status: 'PASS', detail: `${groups.join(', ')}: 0 SKIP (futás ${ev.runId.slice(0, 8)}, strukturált results.json + napló)` }
}

/** A referencia-E2E eredménye csak ugyanarra a csomagfájlra érvényes, amely most a referenciamappában van (SHA256). */
export function referencePackageMatch(cov, { resultsDir = 'e2e-results', refDir = process.env.VK_REFERENCE_DIR ?? '.vk-test-env/reference' } = {}) {
  if (cov.status !== 'PASS') return cov
  let j; try { j = JSON.parse(readFileSync(`${resultsDir}/reference/results.json`, 'utf8').replace(/^\uFEFF/, '')) } catch { return { status: 'BLOCKED', detail: 'olvashatatlan reference results.json' } }
  const f = join(refDir, 'vk-reference-data-v1.json')
  if (!existsSync(f)) return { status: 'BLOCKED', detail: 'a referenciacsomag már nincs a mappában' }
  const h = createHash('sha256').update(readFileSync(f)).digest('hex')
  if (j.package?.sha256?.data !== h) return { status: 'BLOCKED', detail: 'a referencia-E2E más csomagfájlra készült (SHA256 eltér) – futtasd újra' }
  return { ...cov, detail: `${cov.detail} · csomag: ${j.package.id} ${j.package.version} (${h.slice(0, 12)})` }
}

/** Böngészős E2E bizonyíték (run-e2e-windows.ps1 jelentése): azonos commit, 72 órán belül, minden lépés PASS. */
export function e2eEvidence(path, head, now = Date.now(), scope = null) {
  if (!path || !existsSync(path)) return { status: 'NOT_RUN', detail: 'nincs e2e-report.md' }
  const t = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
  const commit = (t.match(/commit: ([0-9a-f]{40})/) ?? [])[1], at = Date.parse((t.match(/Futás: (\S+)/) ?? [])[1] ?? '')
  const rows = [...t.matchAll(/^\| (.+?) \| (.+?) \|$/gm)].map(m => [m[1], m[2]]).filter(r => r[0] !== 'Lépés')   // a fejléc nem lépés; az elválasztósor nem illeszkedik
  // hatókör-alapú érvényesség: más commit is elfogadható, ha az E2E-hatókör (kód, fixture, migráció, lockfile, futtató) bájtazonos
  const rs = (t.match(/^Hatókör: (e2e:[0-9a-f]{64})$/m) ?? [])[1]
  const sameScope = !!rs && !!scope && rs === scope
  if (commit !== head && !sameScope) return { status: 'NOT_RUN', detail: `más commitra készült (${String(commit).slice(0, 7)}), és az E2E-hatókör változott` }
  if (!(now - at < 72 * 3600e3)) return { status: 'NOT_RUN', detail: '72 óránál régebbi' }
  const bad = rows.filter(r => r[1] !== 'PASS')
  if (!rows.length || bad.length || !/^Összesítés: PASS$/m.test(t)) return { status: 'FAIL', detail: `${rows.length} lépés, nem PASS: ${bad.map(r => r[0]).join('; ') || 'összesítés'}` }
  // belső SKIP: a futtatói lépés PASS, de egyes funkciók (pl. referenciaadat hiányában) nem lettek ellenőrizve
  const sk = (t.match(/^Belső SKIP: (.+)$/m) ?? [])[1] ?? null
  const runId = (t.match(/^Futásazonosító: ([0-9a-f]{32})\b/m) ?? [])[1] ?? null
  const startAt = Date.parse((t.match(/kezdés: (\S+?Z)/) ?? [])[1] ?? '')
  return { status: 'PASS', skips: sk, at, runId, startAt, commit, scope: rs ?? null, detail: `${rows.length}/${rows.length} futtatói lépés PASS (LOCAL-DOCKER-E2E, nem hosztolt)${commit !== head ? ` · ${String(commit).slice(0, 7)}-n készült, azonos hatókör` : ''} · belső SKIP: ${sk ?? 'ismeretlen (régi jelentés)'}` }
}

/**
 * F13 – a korlátozott pilot (B) gépileg ellenőrizhető technikai előfeltételei. CSAK a repót vizsgálja; adatbázishoz nem
 * csatlakozik, ezért a production-állapotot igénylő tételek BLOCKED-ek maradnak (soha nem minősülnek PASS-nak).
 */
export function pilotTechnicalChecks(exists = existsSync, readFile = p => readFileSync(p, 'utf8')) {
  const out = []
  const mig = 'supabase/migrations/20261223000000_vedett_karrier_expert_validation.sql'
  const sys = [mig, 'app/vedett-karrier/szakertoi-validacio/page.tsx', 'scripts/vk-test-env/validation-db-test.mjs'].every(f => exists(f))
  out.push(['pilot.expert_validation_system', sys ? 'PASS' : 'FAIL', 'F9: migráció + szakértői felület + DB/RLS teszt a repóban', ['B', 'C'],
    'F9 szakértői validációs rendszer hiányzik', sys ? 'technikailag elérhető (helyi teszt: validation-db-test.mjs)' : ''])
  out.push(['pilot.expert_validation_prod', 'BLOCKED', 'production: a 20261223000000 migráció alkalmazása (külön tulajdonosi jóváhagyással)', ['B', 'C'],
    'a migráció production-alkalmazása + szakértői jogosultságok kiosztása admin által (nincs automatikus jog)'])
  let refValidated = false
  try { const j = JSON.parse(readFile('.vk-release/expert-validation-summary.json')); refValidated = j.auto_approved === 0 && j.decided === j.total && j.total > 0 && /^[0-9a-f]{64}$/.test(j.package_sha256 ?? '') } catch { /* nincs */ }
  out.push(['pilot.reference_expert_validated', refValidated ? 'PASS' : 'BLOCKED', '.vk-release/expert-validation-summary.json (szakértői döntések összesítése, gitignore-olt)', ['B', 'C'],
    'a v0.6 referenciacsomag szakértői validációja (minden tétel eldöntve, automatikus jóváhagyás nélkül)'])
  const simple = exists('components/vedett-karrier/compatibility/ExplainedSummary.tsx') && exists('components/vedett-karrier/employer/wizard/QualityPanel.tsx')
  out.push(['pilot.cognitive_ux', simple ? 'PASS' : 'FAIL', 'F11/F12: egyszerű nézet + munkáltatói adatminőség (render + axe teszttel)', ['B', 'C'],
    'egyszerű nézet / adatminőségi visszajelzés hiányzik', simple ? 'komponensszintű axe PASS; teljes oldalas, valódi CSS-sel mért axe a Windows E2E-ben' : ''])
  out.push(['pilot.feedback_channel', 'BLOCKED', 'pilot-visszajelzési csatorna', ['B', 'C'],
    'tulajdonosi + adatvédelmi döntés: a visszajelzés személyes adatot gyűjthet (adatkezelési tájékoztató, megőrzés) – a jogi kapu előtt nem implementáljuk'])
  return out
}

export function decide(checks) {
  const out = {}
  for (const st of ['A', 'B', 'C']) {
    const blockers = checks.filter(c => c.blocks.includes(st) && c.status !== 'PASS').map(c => `${c.id}:${c.status}`)
    out[st] = { decision: blockers.length ? 'NO-GO' : 'GO', blockers }
  }
  return out
}

async function main() {
  const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3)
  const flag = k => process.argv.includes(`--${k}`)
  const now = new Date(), head = sh('git rev-parse HEAD'), headTime = Date.parse(sh('git log -1 --format=%cI HEAD'))
  const checks = []
  const add = (id, status, source, validity, blocks, next, detail = '') =>
    checks.push({ id, status, detail, source, commit: head, checked_at: now.toISOString(), validity, blocks, next_action: status === 'PASS' ? '' : next })

  const dirty = sh('git status --porcelain --untracked-files=normal')
  add('repo.clean', dirty ? 'FAIL' : 'PASS', 'git status', 'a jelentés pillanatában', ['A', 'B', 'C'], 'commitold vagy állítsd vissza a módosításokat', dirty ? dirty.split('\n').slice(0, 3).join('; ') : '')
  const hits = secretScan()
  add('repo.secret_scan', hits.length ? 'FAIL' : 'PASS', 'git grep (követett fájlok, HEAD)', 'HEAD', ['A', 'B', 'C'], 'távolítsd el és forgasd a titkot; a történetet külön vizsgáld', hits.join('; '))

  const reg = readJson('docs/vedett-karrier/evidence-registry.json')
  for (const ev of reg.evidence.filter(e => e.id !== 'hotfix-production')) {
    const v = evidenceValidity(ev)
    add(`evidence.${ev.id}`, v.valid ? 'PASS' : 'NOT_RUN', `${ev.class} · ${ev.commit.slice(0, 7)} · ${ev.attested_by}`, `érvényes, amíg ${ev.scope.length} hatóköri útvonal változatlan`, ['A'],
      ev.id === 'win-parity' ? 'futtasd: scripts\\vk-test-env\\run-parity-windows.ps1' : 'futtasd: scripts\\vk-backup\\backup-and-restore-test-karrier.ps1 -SelfTest', `${ev.result} · ${v.why}`)
  }
  add('hosted_test', 'BLOCKED', 'release-check.mjs (VK_RELEASE_HOSTED_TEST_REPORT)', 'hosztolt Supabase tesztprojekt kellene', ['B', 'C'],
    'tulajdonosi döntés: 0 Ft mellett nincs hosztolt projekt; B/C előtt megoldandó', 'hosted_gate: NOT_SATISFIED')

  const bk = backupEvidence(arg('backup-evidence'), process.env.VK_BACKUP_VERIFIED_ID)
  add('prod.backup_restore', bk.status, 'backup-and-restore-test-karrier.ps1 + verify-backup-evidence-karrier.ps1', '24 óra; production mód', ['A', 'B', 'C'],
    'a tulajdonos gépén: backup-and-restore-test-karrier.ps1 -CaCert … (production jelszót csak ott kér), majd verify', bk.detail)
  const pf = preflightEvidence(arg('preflight-json'), headTime)
  add('prod.ro_preflight', pf.status, 'preflight-readonly.mjs --phase=pre (production, READ ONLY)', 'a HEAD commit után, 24 órán belül', ['A', 'B', 'C'],
    'futtasd read-only: node scripts/vk-release/preflight-readonly.mjs --phase=pre --out=.vk-release/preflight-pre.json', pf.detail)

  if (flag('skip-audit')) add('deps.audit_production', 'NOT_RUN', 'npm audit --omit=dev', 'a lockfile és az advisory-adatbázis változásáig', ['A', 'B', 'C'], 'futtasd kihagyás nélkül')
  else {
    const d = evaluateDeps(runAudit(true), loadRegister())
    add('deps.audit_production', d.status, 'npm audit --omit=dev + docs/security/dependency-risk-register.json', 'a lockfile és az advisory-adatbázis változásáig', ['A', 'B', 'C'],
      'critical: frissítés kötelező (nem menthető fel); high: frissítés, vagy a tulajdonos által aláírt értékelés a nyilvántartásban – lásd DEPENDENCY_AUDIT_BACKLOG.md', d.detail)
    const all = runAudit(false)?.metadata?.vulnerabilities
    add('deps.audit_all', all ? 'PASS' : 'NOT_RUN', 'npm audit (dev is) – tájékoztató', 'a lockfile változásáig', [], '', all ? `critical ${all.critical}, high ${all.high}, moderate ${all.moderate}, low ${all.low} (dev-only tételek: build/teszt eszközök)` : 'nem futott')
  }
  if (flag('skip-tests')) add('tests.karrier_unit', 'NOT_RUN', 'node --test (Karrier)', 'HEAD', ['A', 'B', 'C'], 'futtasd kihagyás nélkül')
  else {
    const t = runKarrierTests()
    add('tests.karrier_unit', t.status, `node --test --test-reporter=tap (${t.files} fájl)`, 'HEAD', ['A', 'B', 'C'], t.next, t.detail)
  }
  let e2eScope = null; try { e2eScope = scopeKey('e2e') } catch { /* git nélkül: csak azonos commit fogadható el */ }
  const e2e = e2eEvidence(arg('e2e-report') ?? '.vk-test-env/e2e-report.md', head, now.getTime(), e2eScope)
  add('tests.browser_e2e', e2e.status, 'run-e2e-windows.ps1 (helyi Docker, asztali + mobil)', 'azonos commit vagy azonos E2E-hatókör, 72 óra', ['A', 'B', 'C'],
    'futtasd: powershell -File scripts\\vk-release\\readiness.ps1 -E2E (vagy scripts\\vk-test-env\\run-e2e-windows.ps1)', e2e.detail)
  // funkcionális lefedettség: belső SKIP (pl. referenciaadat nélkül) esetén nem teljes körű → a pilotot és a nyilvános indulást blokkolja
  const cov = e2e.status === 'PASS' ? e2eCoverage(e2e) : { status: 'NOT_RUN', detail: 'nincs érvényes E2E-futás' }
  add('tests.e2e_functional_coverage', cov.status,
    'E2E belső SKIP-ek (strukturált e2e-results/*/results.json + futásnaplók)', 'mint tests.browser_e2e', ['B', 'C'],
    'importáld a v0.5 referenciacsomagot (import-reference-zip.ps1), majd futtasd újra az E2E-t', cov.detail)
  // a TÉNYLEGES referenciacsomag funkcionális E2E-je (adatlapok, Karrieriránytű-magyarázatok, leírások, CSP) – ugyanabból a futásból
  const refCov = referencePackageMatch(e2e.status === 'PASS' ? e2eCoverage(e2e, { groups: ['reference'] }) : { status: 'NOT_RUN', detail: 'nincs érvényes E2E-futás' })
  add('reference.functional_e2e', refCov.status, 'tényleges referenciacsomag E2E (e2e-results/reference/results.json)', 'mint tests.browser_e2e', ['B', 'C'],
    'a csomag a .vk-test-env\\reference mappában legyen, majd futtasd az E2E-t (readiness.ps1 -E2E); szakmai validációt nem helyettesít', refCov.detail)
  if (!flag('build')) add('build.production', 'NOT_RUN', 'tsc --noEmit + next build', 'HEAD', ['A', 'B', 'C'], 'futtasd: readiness.mjs --build (vagy a PowerShell belépési pont)')
  else {
    const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', UPSTASH_REDIS_REST_URL: 'https://build-check.invalid', UPSTASH_REDIS_REST_TOKEN: 'build-check-dummy',
      NEXT_PUBLIC_SUPABASE_URL: 'https://build-check.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'build-check-dummy', SUPABASE_SERVICE_ROLE_KEY: 'build-check-dummy' }
    const o = { encoding: 'utf8', env }   // F15.2: DEP0190-mentes indítás (spawn-safe.mjs)
    const t = spawnSyncSafe('npx', ['tsc', '--noEmit', '-p', '.'], o)
    // a három ellenőrzés egymástól független: egyik hibája sem hagyja ki a másikat (a teljes kép mindig elkészül)
    const l = spawnSyncSafe('npx', ['next', 'lint'], o)   // hiba = FAIL; más modulok meglévő figyelmeztetései nem blokkolnak
    const b = spawnSyncSafe('npx', ['next', 'build'], o)
    try { execSync('git checkout -q -- next-env.d.ts', { stdio: 'ignore' }) } catch { /* nincs változás */ }
    const ok = r => r.status === 0 ? 'OK' : 'HIBA'
    add('build.production', t.status === 0 && l.status === 0 && b.status === 0 ? 'PASS' : 'FAIL', 'tsc --noEmit + next lint + next build (nem titkos .invalid build-változók)', 'HEAD', ['A', 'B', 'C'],
      'javítsd a fordítási/lint hibát', `tsc ${ok(t)} · lint ${ok(l)} · build ${ok(b)}`)
  }
  const appr = new Set((process.env.VK_RELEASE_APPROVALS ?? '').split(',').filter(Boolean))
  add('approval.deploy_data', appr.has('deploy-data') ? 'PASS' : 'BLOCKED', 'tulajdonosi/jogi jóváhagyás (VK_RELEASE_APPROVALS=…,deploy-data)', 'írásos jóváhagyás', ['A', 'B', 'C'],
    'a telepítés saját adatkezelési hatása: F1 nem másol régi adatot (régi kötésű Karrier-sorok archiválása, törlés nélkül), F2 elzárja és megőrzi a régieket – megőrzési idő és érintetti kérelmek rendje (L0 tételesen: OWNER_DECISION_PACKAGE.md)')
  for (const [k, name] of [['legal', 'jogi dokumentumok'], ['dpia', 'DPIA'], ['reference', 'szakmai referenciaadat-validáció'], ['placement', 'munkaközvetítési jogi minősítés']])
    add(`approval.${k}`, appr.has(k) ? 'PASS' : 'BLOCKED', 'tulajdonosi/külső jóváhagyás (VK_RELEASE_APPROVALS)', 'írásos jóváhagyás', ['B', 'C'], `${name}: írásos jóváhagyás szükséges`)
  const refDir = process.env.VK_REFERENCE_DIR ?? '.vk-test-env/reference'
  const refOk = ['vk-reference-data-v1.json', 'vk-skills-description-hu.json'].every(f => existsSync(join(refDir, f)))
  add('reference.package', refOk ? 'PASS' : 'BLOCKED', `${refDir} (gitignore-olt)`, 'a v0.5 csomag', ['B', 'C'], 'futtasd: scripts\\vk-test-env\\import-reference-zip.ps1 -Zip <az eredeti v0.5 referencia-ZIP> (kell: vk-reference-data-v1.json, vk-skills-description-hu.json)')
  for (const [id, st, src, blocks, next, detail] of pilotTechnicalChecks()) add(id, st, src, 'HEAD', blocks, next, detail ?? '')
  add('pilot.evaluation', 'BLOCKED', 'pilot értékelése', 'B szakasz után', ['C'], 'pilot lefuttatása és értékelése')
  const raPath = '.vk-release/alt-risk-acceptance.json'
  let ra = null; try { ra = readJson(raPath) } catch { /* nincs */ }
  const raOk = !!ra && !!ra.accepted_by && ra.scope === 'A-technical' && ra.commit === head
  add('owner.risk_acceptance', raOk ? 'PASS' : 'BLOCKED', `${raPath} (helyi, gitignore-olt)`, 'erre a commitra', ['A'],
    'tulajdonosi döntés: {"accepted_by","accepted_at","scope":"A-technical","commit":"<HEAD>"} – lásd döntési csomag', raOk ? `${ra.accepted_by} · ${ra.accepted_at ?? ''}` : '')

  const report = { schema: 'vk-readiness/1', generated_at: now.toISOString(), commit: head, hosted_gate: 'NOT_SATISFIED',
    feature_gates: 'zárva marad (a readiness nem nyit kaput)', checks, stages: decide(checks), risk_acceptance: raOk ? ra : null }
  const out = arg('out') ?? '.vk-release/readiness.json'
  mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, '\uFEFF' + JSON.stringify(report, null, 2), 'utf8')
  for (const c of checks) console.log(`${c.status.padEnd(14)} ${c.id.padEnd(26)} ${c.detail}`.trimEnd())
  for (const [s, d] of Object.entries(report.stages)) console.log(`SZAKASZ ${s}: ${d.decision}${d.blockers.length ? ' – ' + d.blockers.join(', ') : ''}`)
  console.log(`Jelentés: ${out} · commit ${head.slice(0, 7)} · hosted_gate: NOT_SATISFIED`)
  process.exit(checks.some(c => c.status === 'FAIL') ? 1 : 0)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
