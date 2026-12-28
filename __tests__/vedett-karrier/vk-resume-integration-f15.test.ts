/**
 * F15.1 + F15.4 – valódi git-repókkal (helyi bare „origin”) futó integrációs teszt:
 *  • push-ff.mjs: dry-run, valódi fast-forward, már naprakész, elmozdult remote, nem fast-forward, szerveroldali elutasítás
 *    (pre-receive hook, stderr osztályozva és maszkolva), force tiltása
 *  • resume.mjs: a 10 kötelező folytatási eset; complete DB-release mellett soha nincs APPLY_DB_RELEASE
 *  • release.sh --resume: a valódi orchestrátor-útvonal (bash → resume.mjs) – hálózat és production nélkül
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { findBash, bashEnv, isWslLauncher } from '../../scripts/vk-release/find-bash.mjs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { pushFastForward, parseArgs } from '../../scripts/vk-release/push-ff.mjs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { resume } from '../../scripts/vk-release/resume.mjs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { nextAction } from '../../scripts/vk-release/resume-machine.mjs'

const git = (cwd: string, ...a: string[]) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@e2e.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@e2e.invalid' } })
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'vk-resume-'))
  const origin = join(root, 'origin.git'), work = join(root, 'work')
  git(root, 'init', '-q', '--bare', '-b', 'main', origin)
  git(root, 'init', '-q', '-b', 'main', work)
  writeFileSync(join(work, 'a.txt'), '1'); git(work, 'add', '.'); git(work, 'commit', '-q', '-m', 'base')
  const base = git(work, 'rev-parse', 'HEAD')
  git(work, 'remote', 'add', 'origin', origin); git(work, 'push', '-q', 'origin', 'main')
  writeFileSync(join(work, 'a.txt'), '2'); git(work, 'commit', '-qam', 'rc')
  const rc = git(work, 'rev-parse', 'HEAD')
  const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { cwd: work, encoding: 'utf8' })
  return { root, origin, work, base, rc, run, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

test('push-ff: dry-run nem módosít, valódi push fast-forward, ismételt futás no-op', () => {
  const f = fixture()
  try {
    const dry = pushFastForward({ rc: f.rc, expect: f.base, remote: 'origin', branch: 'main', execute: false }, f.run)
    assert.equal(dry.ok, true); assert.equal(dry.phase, 'dry-run')
    assert.equal(git(f.origin, 'rev-parse', 'main'), f.base, 'dry-run után a remote változatlan')
    const real = pushFastForward({ rc: f.rc, expect: f.base, remote: 'origin', branch: 'main', execute: true }, f.run)
    assert.equal(real.ok, true); assert.equal(git(f.origin, 'rev-parse', 'main'), f.rc)
    const again = pushFastForward({ rc: f.rc, expect: f.base, remote: 'origin', branch: 'main', execute: true }, f.run)
    assert.equal(again.code, 'ALREADY_UP_TO_DATE')
  } finally { f.cleanup() }
})

test('push-ff: elmozdult remote és nem fast-forward → STOP, push nem fut', () => {
  const f = fixture()
  try {
    const moved = pushFastForward({ rc: f.rc, expect: 'e'.repeat(40), remote: 'origin', branch: 'main', execute: true }, f.run)
    assert.equal(moved.code, 'REMOTE_MOVED'); assert.equal(moved.retryable, false)
    // eltérő ág a remote-on: az RC nem tartalmazza
    git(f.work, 'checkout', '-q', '-b', 'side', f.base); writeFileSync(join(f.work, 'b.txt'), 'x'); git(f.work, 'add', '.'); git(f.work, 'commit', '-qm', 'side')
    const side = git(f.work, 'rev-parse', 'HEAD'); git(f.work, 'push', '-q', 'origin', `${side}:refs/heads/main`, '--force')
    const nff = pushFastForward({ rc: f.rc, expect: side, remote: 'origin', branch: 'main', execute: true }, f.run)
    assert.equal(nff.code, 'NOT_FAST_FORWARD'); assert.equal(git(f.origin, 'rev-parse', 'main'), side)
  } finally { f.cleanup() }
})

test('push-ff: szerveroldali elutasítás stderr-je osztályozva és maszkolva (Windows-biztos gyűjtés Node-dal)', () => {
  const f = fixture()
  try {
    const hook = join(f.origin, 'hooks', 'pre-receive')
    writeFileSync(hook, '#!/bin/sh\necho "remote: refusing to allow an OAuth App to create or update workflow without workflow scope (token ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ab)" >&2\nexit 1\n'); chmodSync(hook, 0o755)
    const r = pushFastForward({ rc: f.rc, expect: f.base, remote: 'origin', branch: 'main', execute: true }, f.run)
    assert.equal(r.ok, false); assert.equal(r.code, 'WORKFLOW_SCOPE'); assert.equal(r.retryable, false)
    assert.doesNotMatch(r.log, /ghp_[A-Za-z0-9]{20,}/, 'a token nem kerülhet a naplóba')
    assert.equal(git(f.origin, 'rev-parse', 'main'), f.base)
  } finally { f.cleanup() }
})

test('push-ff: paraméterellenőrzés, force nem adható át', () => {
  assert.throws(() => parseArgs(['--rc=abc', '--expect-remote=' + 'a'.repeat(40)]))
  assert.throws(() => parseArgs(['--rc=' + 'a'.repeat(40), '--expect-remote=' + 'b'.repeat(40), '--remote=origin;rm']))
})

test('resume: a 10 kötelező eset (valódi git-tényekkel, ahol releváns)', () => {
  const f = fixture()
  try {
    const R = (extra: object, db = 'complete', execute = false) => resume({ rc: f.rc, prodBase: f.base, extra, execute, run: f.run, dbState: db })
    // 1. DB_APPLIED, push még nem történt → PUSH_FF (és --execute mellett ténylegesen fast-forward)
    const s1 = R({}); assert.equal(s1.act.action, 'PUSH_FF'); assert.equal(s1.facts.remoteMain, f.base); assert.equal(s1.facts.rcContainsRemote, true)
    const s1x = R({}, 'complete', true); assert.equal(s1x.push?.ok, true); assert.equal(git(f.origin, 'rev-parse', 'main'), f.rc)
    // 2. push megtörtént, build folyamatban
    assert.equal(R({ vercel: { sha: f.rc, state: 'BUILDING', isProduction: false } }).act.action, 'WAIT_FOR_READY')
    // 3. build READY, alias még régi
    assert.equal(R({ vercel: { sha: f.rc, state: 'READY', isProduction: false } }).act.action, 'PROMOTE_RC')
    // 4. új kód éles, smoke hiányzik
    const live = { vercel: { sha: f.rc, state: 'READY', isProduction: true }, prevProductionDeployment: 'dpl_prev' }
    assert.equal(R(live).act.action, 'RUN_SMOKE')
    // 5. teljes release DONE
    assert.equal(R({ ...live, smoke: 'pass', monitorMinutes: 30, gatesOpen: 0, hmacKeys: 1 }).act.action, 'NONE')
    // 6. eltérő commit fut productionben
    const s6 = R({ vercel: { sha: 'c'.repeat(40), state: 'READY', isProduction: true } }); assert.equal(s6.act.stop, true); assert.match(s6.act.reason, /ismeretlen commit/)
    // 7. részleges migráció
    const s7 = R({}, 'partial'); assert.equal(s7.act.stop, true); assert.equal(s7.act.step, 'X1_DB')
    // 8. nyitott funkciókapu
    const s8 = R({ gatesOpen: 1 }); assert.equal(s8.act.stop, true); assert.match(s8.act.reason, /funkciókapu/)
    // 9. hiányzó HMAC complete állapotban
    const s9 = R({ hmacKeys: 0 }); assert.equal(s9.act.stop, true); assert.match(s9.act.reason, /HMAC/)
    // 10. hibás release-azonosító
    const s10 = R({ releaseId: 'vk-karrier-x', expectedReleaseId: 'vk-karrier-y' }); assert.equal(s10.act.stop, true); assert.match(s10.act.reason, /release-azonosító/)
  } finally { f.cleanup() }
})

test('invariáns: complete DB-release mellett semmilyen tény-kombináció nem ad APPLY_DB_RELEASE-t', () => {
  const RC = 'a'.repeat(40), BASE = 'b'.repeat(40)
  for (const remoteMain of [RC, BASE, 'c'.repeat(40), null]) for (const rcContainsRemote of [true, false])
    for (const vercel of [undefined, { sha: RC, state: 'READY', isProduction: true }, { sha: RC, state: 'ERROR', isProduction: false }])
      for (const smoke of [undefined, 'pass', 'fail']) for (const pushError of [undefined, { code: 'NETWORK', retryable: true }, { code: 'X', retryable: false }])
        assert.notEqual(nextAction({ rc: RC, prodBase: BASE, db: 'complete', remoteMain, rcContainsRemote, vercel, smoke, pushError }).action, 'APPLY_DB_RELEASE')
})

test('release.sh --resume: a valódi orchestrátor-útvonal a resume.mjs-t hívja (production nélkül, read-only)', () => {
  // Windows: determinisztikusan Git Bash (WSL-indító kizárva); a gyermek PATH-ja elején a futó Node könyvtára
  const fb = findBash(); assert.ok(fb, 'Git Bash nem található (git --exec-path, ProgramFiles, LOCALAPPDATA, VK_BASH) – a teszt nem futtatható, ezért FAIL')
  const env = bashEnv({ ...process.env, VK_RELEASE_ENV: '', VK_RELEASE_DB_URL: '' })
  // a release.sh által feloldott `node` ugyanaz a bináris, mint a tesztet futtató (process.execPath)
  const which = spawnSync(fb.bash, ['-c', process.platform === 'win32' ? 'cygpath -w "$(command -v node)"' : 'command -v node'], { encoding: 'utf8', env })
  assert.equal(which.status, 0, which.stderr)
  const norm = (p: string) => { const t = p.trim().replace(/\.exe$/i, ''); return process.platform === 'win32' ? t.toLowerCase() : realpathSync(t) }
  assert.equal(norm(which.stdout), process.platform === 'win32' ? process.execPath.replace(/\.exe$/i, '').toLowerCase() : realpathSync(process.execPath))
  const r = spawnSync(fb.bash, ['scripts/vk-release/release.sh', '--mode', 'hotfix', '--resume'], { encoding: 'utf8', env })
  assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, /csak --mode karrier/)
  // érvénytelen rc → a resume-machine PRECHECK STOP-ja (a DB-állapot lekérdezése cél nélkül hibát ad → ismeretlen → STOP)
  const r2 = spawnSync(fb.bash, ['scripts/vk-release/release.sh', '--mode', 'karrier', '--resume', '--rc', 'x', '--prod-base', 'y'], { encoding: 'utf8', env })
  assert.equal(r2.status, 3, `${fb.bash}: ${r2.stderr}`); assert.match(r2.stdout, /"action":"STOP"/)
})

test('F15 Bash-feloldás: Git Bash a git telepítéséből; WSL-indító elutasítva; PATH egyetlen kulccsal, Node elöl', () => {
  const gx = 'C:\\Program Files\\Git\\mingw64\\libexec\\git-core', gb = 'C:\\Program Files\\Git\\bin\\bash.exe'
  assert.deepEqual(findBash({ platform: 'win32', env: {}, gitExecPath: gx, exists: (p: string) => p === gb }), { bash: gb, kind: 'git-bash', source: 'git --exec-path' })
  assert.equal(findBash({ platform: 'win32', env: { ProgramFiles: 'C:\\Windows\\System32\\..' }, gitExecPath: '', exists: () => false }), null)
  assert.ok(isWslLauncher('C:\\Windows\\System32\\bash.exe') && isWslLauncher('C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe') && !isWslLauncher(gb))
  assert.throws(() => findBash({ platform: 'win32', env: { VK_BASH: 'C:\\Windows\\System32\\bash.exe' }, gitExecPath: '', exists: () => true }), /WSL/)
  assert.deepEqual(findBash({ platform: 'linux' }), { bash: 'bash', kind: 'posix' })
  const e = bashEnv({ Path: 'C:\\Windows', PATH: 'X', Foo: 'á é' }, { platform: 'win32', execPath: 'C:\\Program Files\\nodejs\\node.exe' })
  assert.deepEqual(Object.keys(e).filter(k => k.toUpperCase() === 'PATH'), ['PATH'])
  assert.equal(e.PATH, 'C:\\Program Files\\nodejs;C:\\Windows'); assert.equal(e.Foo, 'á é')
})
