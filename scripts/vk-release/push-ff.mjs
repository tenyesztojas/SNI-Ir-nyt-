#!/usr/bin/env node
/**
 * F15.1 – normál (NEM kényszerített) fast-forward push a befagyasztott RC-re, platformfüggetlen stderr-kezeléssel.
 * A git stderr-jét a Node gyűjti (PowerShell 5.1 alatt a natív stderr `2>&1` ErrorRecord-ot és $ErrorActionPreference=Stop
 * mellett hamis megszakítást okozott). A kimenet maszkolva kerül naplóba; az eredményt a git-push-classify.mjs osztályozza.
 *   node scripts/vk-release/push-ff.mjs --rc=<40 jegyű sha> --expect-remote=<40 jegyű sha> [--remote=origin] [--branch=main] [--log=<fájl>] [--execute]
 * Alapértelmezés DRY-RUN (git push --dry-run). Kilépés: 0 OK, 3 STOP (nem ismételhető), 4 ismételhető hiba, 2 hibás paraméter.
 */
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { spawnSyncSafe } from './spawn-safe.mjs'
import { classifyPushOutput, mask } from './git-push-classify.mjs'

const SHA = /^[0-9a-f]{40}$/
export function parseArgs(argv) {
  const a = Object.fromEntries(argv.filter(x => x.startsWith('--')).map(x => { const [k, ...v] = x.slice(2).split('='); return [k, v.length ? v.join('=') : true] }))
  const o = { rc: a.rc, expect: a['expect-remote'], remote: a.remote ?? 'origin', branch: a.branch ?? 'main', log: a.log ?? null, execute: a.execute === true }
  if (!SHA.test(o.rc ?? '') || !SHA.test(o.expect ?? '')) throw new Error('--rc és --expect-remote: 40 jegyű commit-azonosító kötelező')
  if (!/^[A-Za-z0-9_.-]+$/.test(o.remote) || !/^[A-Za-z0-9_./-]+$/.test(o.branch)) throw new Error('érvénytelen remote/branch')
  return o
}

export function pushFastForward(o, run = (cmd, args) => spawnSyncSafe(cmd, args, { encoding: 'utf8' })) {
  const git = (...args) => { const r = run('git', args); return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` } }
  const ls = git('ls-remote', o.remote, `refs/heads/${o.branch}`)
  if (ls.code !== 0) { const c = classifyPushOutput(ls.out, ls.code); return { ok: false, phase: 'ls-remote', ...c, log: mask(ls.out) } }
  const remote = ls.out.trim().split(/\s+/)[0] ?? ''
  if (remote === o.rc) return { ok: true, phase: 'noop', code: 'ALREADY_UP_TO_DATE', retryable: false, log: '' }
  if (remote !== o.expect) return { ok: false, phase: 'precheck', code: 'REMOTE_MOVED', retryable: false, log: `távoli ${o.branch}: ${remote.slice(0, 12)} ≠ várt ${o.expect.slice(0, 12)}` }
  const anc = git('merge-base', '--is-ancestor', o.expect, o.rc)
  if (anc.code !== 0) return { ok: false, phase: 'precheck', code: 'NOT_FAST_FORWARD', retryable: false, log: 'a várt távoli commit nem őse az RC-nek' }
  const args = ['push', ...(o.execute ? [] : ['--dry-run']), '--porcelain', o.remote, `${o.rc}:refs/heads/${o.branch}`]
  if (args.some(x => /^(-f|--force|--force-with-lease|\+)/.test(x))) throw new Error('force tilos')
  const p = git(...args)
  const c = p.code === 0 ? { code: 'OK', retryable: false } : classifyPushOutput(p.out, p.code)
  return { ok: p.code === 0, phase: o.execute ? 'push' : 'dry-run', ...c, log: mask(p.out) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let o; try { o = parseArgs(process.argv.slice(2)) } catch (e) { console.error(`HIBÁS PARAMÉTER: ${e.message}`); process.exit(2) }
  const r = pushFastForward(o)
  if (o.log) writeFileSync(o.log, JSON.stringify({ ...r, at: new Date().toISOString() }, null, 2) + '\n')
  console.log(JSON.stringify({ ok: r.ok, phase: r.phase, code: r.code, retryable: r.retryable }))
  process.exit(r.ok ? 0 : r.retryable ? 4 : 3)
}
