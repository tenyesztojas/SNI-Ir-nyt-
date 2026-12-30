#!/usr/bin/env node
/**
 * Védett Karrier 1.0 – EGY jóváhagyásos publikálási orchestrátor (F45). ALAPÉRTELMEZÉS: DRY-RUN (semmit nem módosít).
 *
 *   node scripts/vk-release/launch-orchestrator.mjs --rc=<40 jegyű sha> [--open-mode=PUBLIC_INFORMATION|PUBLIC_BROWSE|LIMITED_PILOT|PUBLIC_LAUNCH]
 *        [--approval-file=<fájl>] [--execute] [--state=.vk-release/launch-state.json] [--report=.vk-release/launch-report.json]
 *   node scripts/vk-release/launch-orchestrator.mjs --rc=<sha> --print-approval [--open-mode=…]   → a pontos jóváhagyási szöveg
 *
 * 18 lépés (sorrendjük kötött; a 9. lépéstől production-írás, csak --execute ÉS egyező jóváhagyási szöveg mellett):
 *   1 RC-integritás · 2 git-topológia · 3 környezet · 4 függőségi + release-kapu (release-check preflight) · 5 production
 *   read-only preflight · 6 friss mentés bizonyítéka · 7 delta-próbafuttatás bizonyítéka · 8 jóváhagyás ·
 *   9 DB-delta (egy tranzakció) · 10 DB-postflight · 11 régi kód smoke az új sémán · 12 fast-forward push ·
 *   13 deploy-várakozás (commit-egyezés) · 14 új kód smoke zárt kapukkal · 15 biztonsági smoke · 16 kapunyitás
 *   (csak --open-mode) · 17 nyitás utáni smoke · 18 zárójelentés.
 * Kritikus hiba a 13–17. lépésben, ha a kapu már nyitva volt → AUTOMATIKUS KAPUZÁRÁS (vk_launch_emergency_close).
 * Automatikus adatbázis-visszaállítás SOHA (adatvesztés kockázata); a kód-visszaállítás a Vercel előző deploymentjének
 * promóciója (kézi, a rollback-terv szerint). A DB-delta a saját előellenőrzése miatt ismételten nem futhat le.
 * Környezet: VK_RELEASE_DB_URL (TITOK, sosem íródik ki), VK_RELEASE_PROJECT_REF, VK_LAUNCH_SITE_URL,
 *   VK_LAUNCH_BACKUP_EVIDENCE (JSON), VK_LAUNCH_REHEARSAL_EVIDENCE (JSON), VK_LAUNCH_EXPECT_MAIN (alap: 0a57e17…).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'

export const PROD_REF = 'swrhxhbjkrbjrhlcepjb'
export const EXPECT_MAIN = '0a57e17a65cead2ac80b9f82a557ed6786d29d18'
export const DELTA = 'supabase/deploy/vk_launch_delta_single_tx.sql'
export const MODES = ['CLOSED', 'PUBLIC_INFORMATION', 'PUBLIC_BROWSE', 'LIMITED_PILOT', 'PUBLIC_LAUNCH']
/** Nyitási mód → a meglévő release-kapu célszintje (a jogi/DPIA/hosztolt kapukat a release-check érvényesíti). */
export const STAGE_TARGET = { CLOSED: 'A-technical', PUBLIC_INFORMATION: 'A-technical', PUBLIC_BROWSE: 'C-public', LIMITED_PILOT: 'B-pilot', PUBLIC_LAUNCH: 'C-public' }
export const BACKUP_MAX_AGE_H = 24
/** A kód production-plafonja (lib/vedett-karrier/gates/launch-gate.ts PRODUCTION_CEILING): e fölé nyitni csak a jogi
 *  jóváhagyás utáni kódváltozással lehet – az orchestrátor ezt nem kerüli meg, a 4. lépésben megáll. */
export const PRODUCTION_CEILING = 'PUBLIC_BROWSE'
export const aboveCeiling = mode => MODES.indexOf(mode) > MODES.indexOf(PRODUCTION_CEILING)
const SHA = /^[0-9a-f]{40}$/
const sha256 = s => createHash('sha256').update(s).digest('hex')

export function approvalText({ rc, deltaSha, openMode, backupId }) {
  return [
    'VÉDETT KARRIER 1.0 – PRODUCTION PUBLIKÁLÁSI JÓVÁHAGYÁS',
    `Release candidate: ${rc}`,
    `DB-delta (egy tranzakció) sha256: ${deltaSha}`,
    `Production mentés azonosító: ${backupId}`,
    `Megnyitandó üzemmód: ${openMode}`,
    'Jóváhagyom a fenti RC fast-forward publikálását a main ágra, a DB-delta egyetlen tranzakciós alkalmazását a production',
    'adatbázison, és a megadott üzemmód megnyitását. Kritikus hiba esetén a kapu automatikusan zár; adatbázis-visszaállítás nem automatikus.',
  ].join('\n')
}

/** Tiszta lépésterv: [{ n, id, title, write }] – write=true a production-módosító lépés. */
export function plan({ openMode }) {
  const s = [
    ['rc', 'RC-integritás (HEAD = RC, RC_FREEZE, delta naprakész)'], ['git', 'git-topológia (origin/main = várt alap, RC leszármazott)'],
    ['env', 'környezet (cél: production projekt, URL-ek, bizonyítékfájlok)'], ['gate', `release-kapu (release-check preflight, célszint ${STAGE_TARGET[openMode]})`],
    ['ro-pre', 'production read-only preflight'], ['backup', `friss, visszaállítás-tesztelt mentés (≤ ${BACKUP_MAX_AGE_H} óra)`],
    ['rehearsal', 'delta-próbafuttatás bizonyítéka (ugyanarra a delta-sha-ra, PASS)'], ['approval', 'tulajdonosi jóváhagyás (pontos szöveg)'],
    ['db', 'DB-delta alkalmazása (egy tranzakció, beépített elő-/utóellenőrzés)', true], ['ro-post', 'DB-postflight (read-only)'],
    ['smoke-old', 'régi production kód smoke az új sémán'], ['push', 'fast-forward push a main ágra (nem kényszerített)', true],
    ['deploy', 'deploy-várakozás: /api/vedett-karrier/health commit = RC (max. 20 perc)'], ['smoke-new', 'új kód smoke, zárt kapukkal'],
    ['security', 'biztonsági smoke (fejlécek, védett utak, megosztási token)'],
    ['open', openMode === 'CLOSED' ? 'kapunyitás: nincs (CLOSED marad)' : `kapunyitás → ${openMode}`, openMode !== 'CLOSED'],
    ['smoke-open', 'nyitás utáni smoke és üzemmód-ellenőrzés'], ['report', 'zárójelentés és állapotfájl'],
  ]
  return s.map(([id, title, write = false], i) => ({ n: i + 1, id, title, write }))
}

export function checkBackupEvidence(ev, now = Date.now()) {
  const errs = []
  if (!ev || typeof ev !== 'object') return ['a mentési bizonyíték hiányzik vagy nem JSON']
  if (ev.project_ref !== PROD_REF) errs.push('a mentés nem a production projektről készült')
  if (!ev.backup_id) errs.push('nincs mentésazonosító')
  if (ev.restore_tested !== true) errs.push('nincs igazolt visszaállítási teszt')
  const age = (now - Date.parse(ev.created_at)) / 3600e3
  if (!Number.isFinite(age) || age < 0 || age > BACKUP_MAX_AGE_H) errs.push(`a mentés nem friss (${Number.isFinite(age) ? age.toFixed(1) : '?'} óra)`)
  return errs
}
export function checkRehearsalEvidence(ev, deltaSha) {
  if (!ev || typeof ev !== 'object') return ['a próbafuttatási bizonyíték hiányzik']
  const e = []
  if (ev.delta_sha256 !== deltaSha) e.push('a próbafuttatás más delta-fájlra készült')
  if (ev.result !== 'PASS') e.push(`a próbafuttatás eredménye nem PASS (${ev.result})`)
  if (ev.category !== 'ALT-DOCKER-PARITY') e.push('nem ALT-DOCKER-PARITY kategória')
  return e
}

/**
 * Végrehajtás injektált műveletekkel (ops): minden külső hatás az ops-on keresztül megy, így önteszt hamis ops-szal lehetséges.
 * Visszatér: { status: 'PASS'|'STOP'|'DRY_RUN_PASS', results, closed }.
 */
export async function run({ rc, openMode = 'CLOSED', execute = false, approval = '', state = { done: [] }, ops, log = () => {} }) {
  if (!SHA.test(rc)) throw new Error('--rc: 40 jegyű commit-sha kötelező')
  if (!MODES.includes(openMode)) throw new Error(`ismeretlen üzemmód: ${openMode}`)
  const steps = plan({ openMode }), results = []
  let opened = false, closed = false
  const ctx = { rc, openMode }
  for (const st of steps) {
    if (state.done.includes(st.id)) { results.push({ ...st, status: 'PASS', note: 'korábban PASS (folytatás)' }); if (st.id === 'open') opened = true; continue }
    if (st.write && !execute) { results.push({ ...st, status: 'DRY_RUN', note: 'production-írás: csak --execute és jóváhagyás mellett' }); continue }
    if (!execute && ['ro-post', 'smoke-old', 'deploy', 'smoke-new', 'security', 'smoke-open'].includes(st.id)) { results.push({ ...st, status: 'DRY_RUN', note: 'a production-írás után fut' }); continue }
    log(`START ${st.n}. ${st.title}`)
    let r
    try { r = await ops[st.id](ctx, { approval, execute }) } catch (e) { r = { ok: false, why: e.message } }
    results.push({ ...st, status: r.ok ? 'PASS' : 'FAIL', note: r.why ?? r.note ?? '' })
    log(`${r.ok ? 'PASS' : 'FAIL'} ${st.n}. ${st.title}${r.ok ? '' : ' – ' + (r.why ?? '')}`)
    if (r.ok) { state.done.push(st.id); ops.saveState?.(state); if (st.id === 'open') opened = true; Object.assign(ctx, r.ctx ?? {}); continue }
    if (opened && st.n >= 13) {   // kritikus hiba nyitott kapunál → automatikus zárás
      try { const z = await ops.emergencyClose(`orchestrator: ${st.id} hiba`); closed = !!z.ok; log(z.ok ? 'AUTOMATIKUS KAPUZÁRÁS: EMERGENCY_RESTRICTED' : `KAPUZÁRÁS SIKERTELEN: ${z.why}`) } catch (e) { log(`KAPUZÁRÁS SIKERTELEN: ${e.message}`) }
    }
    return { status: 'STOP', stoppedAt: st.id, results, closed }
  }
  return { status: execute ? 'PASS' : 'DRY_RUN_PASS', results, closed }
}

// ── valódi műveletek ─────────────────────────────────────────────────────────────────────────────────────────────
function realOps({ env, rc, statePath }) {
  const { spawnSync } = awaitImports.cp
  const sh = (cmd, args, extraEnv = {}, timeout = 600000) => {
    const p = spawnSync(cmd, args, { encoding: 'utf8', env: { ...env, ...extraEnv }, timeout, maxBuffer: 64 << 20 })
    const out = `${p.stdout ?? ''}${p.stderr ?? ''}`.replace(/postgres(?:ql)?:\/\/[^\s'"]+/g, 'postgresql://***')
    return { code: p.status ?? 124, out }
  }
  const tail = s => s.trim().split('\n').slice(-3).join(' | ').slice(0, 400)
  const site = (env.VK_LAUNCH_SITE_URL ?? '').replace(/\/$/, '')
  const deltaText = existsSync(DELTA) ? readFileSync(DELTA, 'utf8') : ''
  const deltaSha = sha256(deltaText)
  const readJson = p => { try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return null } }
  const backup = readJson(env.VK_LAUNCH_BACKUP_EVIDENCE ?? '')
  const psql = (sql, ro = true) => sh('psql', [env.VK_RELEASE_DB_URL, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', ...(ro ? ['-c', 'SET default_transaction_read_only = on'] : []), '-c', sql], { PGCONNECT_TIMEOUT: '15' }, 120000)
  const get = async (path, init = {}) => { const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 20000); try { return await fetch(site + path, { redirect: 'manual', ...init, signal: ac.signal }) } finally { clearTimeout(t) } }
  const relEnv = { VK_RELEASE_ENV: 'production', VK_RELEASE_PROJECT_REF: env.VK_RELEASE_PROJECT_REF }
  const smoke = () => { const r = sh('node', ['scripts/vk-release/release-check.mjs', '--mode=smoke', '--stage=karrier', `--url=${site}`], relEnv, 180000); return { ok: r.code === 0, why: tail(r.out) } }
  return {
    deltaSha,
    saveState: s => { mkdirSync(dirname(statePath), { recursive: true }); writeFileSync(statePath, JSON.stringify({ rc, ...s }, null, 2)) },
    rc: () => {
      const head = sh('git', ['rev-parse', 'HEAD']).out.trim(), clean = sh('git', ['status', '--porcelain']).out.trim() === ''
      const fr = sh('node', ['scripts/vk-release/rc-freeze.mjs', '--check']), dl = sh('node', ['scripts/vk-release/build-launch-delta-tx.mjs', '--check'])
      return { ok: head === rc && clean && fr.code === 0 && dl.code === 0, why: `HEAD ${head.slice(0, 7)}${clean ? '' : ', piszkos munkakönyvtár'} · freeze ${fr.code} · delta ${dl.code}` }
    },
    git: () => {
      const exp = env.VK_LAUNCH_EXPECT_MAIN ?? EXPECT_MAIN
      const remote = (sh('git', ['ls-remote', 'origin', 'refs/heads/main']).out.split(/\s/)[0] ?? '').trim()
      sh('git', ['fetch', '-q', 'origin', 'main'])
      const anc = sh('git', ['merge-base', '--is-ancestor', exp, rc]).code === 0
      return { ok: remote === exp && anc, why: `origin/main ${remote.slice(0, 7)} (várt ${exp.slice(0, 7)}) · RC leszármazott: ${anc}` }
    },
    env: () => {
      const miss = ['VK_RELEASE_DB_URL', 'VK_LAUNCH_SITE_URL', 'VK_LAUNCH_BACKUP_EVIDENCE', 'VK_LAUNCH_REHEARSAL_EVIDENCE'].filter(k => !env[k])
      const okRef = env.VK_RELEASE_PROJECT_REF === PROD_REF && (env.VK_RELEASE_DB_URL ?? '').includes(PROD_REF)
      return { ok: !miss.length && okRef && /^https:\/\//.test(site), why: miss.length ? `hiányzik: ${miss.join(', ')}` : okRef ? 'rendben' : 'a cél nem a production projekt' }
    },
    gate: ({ openMode }) => {
      if (aboveCeiling(openMode)) return { ok: false, why: `${openMode} a kód production-plafonja (${PRODUCTION_CEILING}) fölött van: jogi jóváhagyás + kódváltozás szükséges` }
      const r = sh('node', ['scripts/vk-release/release-check.mjs', '--mode=preflight', '--stage=karrier'], { ...relEnv, VK_RELEASE_STAGE_TARGET: STAGE_TARGET[openMode], VK_RELEASE_BACKUP_ID: backup?.backup_id ?? '', VK_RELEASE_RESTORE_TESTED: backup?.restore_tested ? 'yes' : '' })
      return { ok: r.code === 0, why: tail(r.out) }
    },
    'ro-pre': () => { const r = sh('node', ['scripts/vk-release/preflight-readonly.mjs', '--phase=pre', '--out=.vk-release/launch-preflight-pre.json'], relEnv); return { ok: r.code === 0, why: tail(r.out) } },
    backup: () => { const e = checkBackupEvidence(backup); return { ok: !e.length, why: e.join('; ') || `mentés ${backup.backup_id}` } },
    rehearsal: () => { const e = checkRehearsalEvidence(readJson(env.VK_LAUNCH_REHEARSAL_EVIDENCE ?? ''), deltaSha); return { ok: !e.length, why: e.join('; ') || 'PASS' } },
    approval: ({ openMode }, { approval }) => {
      const want = approvalText({ rc, deltaSha, openMode, backupId: backup?.backup_id ?? '?' })
      return { ok: approval.replace(/\r\n/g, '\n').trim() === want, why: approval ? 'a jóváhagyási szöveg nem egyezik (--print-approval)' : 'nincs jóváhagyási fájl' }
    },
    db: () => { const r = sh('psql', [env.VK_RELEASE_DB_URL, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-f', DELTA], { PGCONNECT_TIMEOUT: '15' }, 900000); return { ok: r.code === 0, why: tail(r.out) } },
    'ro-post': () => {
      const r = sh('node', ['scripts/vk-release/preflight-readonly.mjs', '--phase=post', '--out=.vk-release/launch-preflight-post.json'], relEnv)
      const m = psql(`select coalesce((select public.vk_launch_mode()), 'NINCS')`)
      return { ok: r.code === 0 && m.out.trim() === 'CLOSED', why: `postflight ${r.code} · üzemmód ${m.out.trim()}` }
    },
    'smoke-old': smoke,
    push: () => { const r = sh('node', ['scripts/vk-release/push-ff.mjs', `--rc=${rc}`, `--expect-remote=${env.VK_LAUNCH_EXPECT_MAIN ?? EXPECT_MAIN}`, '--execute']); return { ok: r.code === 0, why: tail(r.out) } },
    deploy: async () => {
      const until = Date.now() + 20 * 60e3
      while (Date.now() < until) {
        try { const r = await get('/api/vedett-karrier/health', { headers: { 'cache-control': 'no-cache' } }); if (r.ok) { const j = await r.json(); if (j.commit === rc) return { ok: true, why: `deploy READY, commit ${rc.slice(0, 7)}` } } } catch {}
        await new Promise(res => setTimeout(res, 20000))
      }
      return { ok: false, why: '20 perc alatt nem jelent meg az RC commit a health végponton' }
    },
    'smoke-new': smoke,
    security: async () => {
      const errs = []
      const home = await get('/vedett-karrier'), h = home.headers
      if (!/default-src/.test(h.get('content-security-policy') ?? '')) errs.push('CSP hiányzik')
      if (!/max-age=\d+/.test(h.get('strict-transport-security') ?? '')) errs.push('HSTS hiányzik')
      for (const p of ['/vedett-karrier/munkaprofil', '/admin/vedett-karrier', '/vedett-karrier/szakertoi-validacio']) {
        const r = await get(p); if (r.status === 200) errs.push(`${p}: bejelentkezés nélkül 200`)
      }
      const s = await get('/vedett-karrier/preferencialap/megosztas/00000000-0000-4000-8000-000000000000')
      if (s.headers.get('referrer-policy') !== 'no-referrer') errs.push('megosztási oldal: nincs no-referrer')
      return { ok: !errs.length, why: errs.join('; ') || 'rendben' }
    },
    open: ({ openMode }) => {
      const r = psql(`select public.vk_admin_set_launch_mode('${openMode}', 'Védett Karrier 1.0 publikálás – tulajdonosi jóváhagyás, RC ${rc.slice(0, 12)}')`, false)
      return { ok: r.code === 0 && r.out.trim().split('\n').pop() === openMode, why: tail(r.out) }
    },
    'smoke-open': async ({ openMode }) => {
      const m = psql(`select public.vk_launch_mode()`).out.trim()
      const s = smoke(); const hl = await get('/api/vedett-karrier/health').then(r => r.json()).catch(() => ({}))
      return { ok: m === openMode && s.ok && hl.mode === openMode && hl.server_mode === openMode, why: `DB-mód ${m} · health-mód ${hl.mode} · szerver-mód ${hl.server_mode} (Vercel VK_LAUNCH_MODE) · smoke ${s.ok ? 'PASS' : s.why}` }
    },
    report: () => ({ ok: true }),
    emergencyClose: async reason => { const r = psql(`select public.vk_launch_emergency_close('${reason.replace(/'/g, "''")}')`, false); return { ok: r.code === 0, why: tail(r.out) } },
  }
}
const awaitImports = {}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  awaitImports.cp = await import('node:child_process')
  const a = Object.fromEntries(process.argv.slice(2).map(x => { const [k, ...v] = x.replace(/^--/, '').split('='); return [k, v.length ? v.join('=') : true] }))
  const rc = String(a.rc ?? ''), openMode = String(a['open-mode'] ?? 'CLOSED')
  const statePath = String(a.state ?? '.vk-release/launch-state.json'), reportPath = String(a.report ?? '.vk-release/launch-report.json')
  if (!SHA.test(rc) || !MODES.includes(openMode)) { console.error('Használat: --rc=<40 jegyű sha> [--open-mode=' + MODES.join('|') + '] [--approval-file=f] [--execute]'); process.exit(2) }
  const ops = realOps({ env: process.env, rc, statePath })
  if (a['print-approval']) {
    let b = null; try { b = JSON.parse(readFileSync(process.env.VK_LAUNCH_BACKUP_EVIDENCE ?? '', 'utf8').replace(/^\uFEFF/, '')) } catch {}
    console.log(approvalText({ rc, deltaSha: ops.deltaSha, openMode, backupId: b?.backup_id ?? '<VK_LAUNCH_BACKUP_EVIDENCE backup_id>' })); process.exit(0)
  }
  let state = { done: [] }
  if (existsSync(statePath)) { const s = JSON.parse(readFileSync(statePath, 'utf8')); if (s.rc === rc) state = { done: s.done ?? [] } }
  const approval = a['approval-file'] ? readFileSync(String(a['approval-file']), 'utf8') : ''
  console.log(`== Védett Karrier 1.0 publikálás · RC ${rc.slice(0, 12)} · cél: ${openMode} · ${a.execute ? 'VÉGREHAJTÁS' : 'DRY-RUN'}`)
  const res = await run({ rc, openMode, execute: !!a.execute, approval, state, ops, log: m => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`) })
  mkdirSync(dirname(reportPath), { recursive: true })
  writeFileSync(reportPath, JSON.stringify({ at: new Date().toISOString(), rc, openMode, execute: !!a.execute, delta_sha256: ops.deltaSha, ...res }, null, 2))
  for (const r of res.results) console.log(`${String(r.n).padStart(2)}. ${r.status.padEnd(8)} ${r.title}${r.note ? ' – ' + r.note : ''}`)
  console.log(`\nEREDMÉNY: ${res.status}${res.stoppedAt ? ` (megállt: ${res.stoppedAt})` : ''}${res.closed ? ' · kapu automatikusan zárva' : ''} · jelentés: ${reportPath}`)
  process.exit(res.status === 'STOP' ? 1 : 0)
}
