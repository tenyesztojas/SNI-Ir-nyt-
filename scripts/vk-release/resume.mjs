#!/usr/bin/env node
/**
 * F15.4 – release-folytatás (orchestrátor-integráció). Read-only tényeket gyűjt, a resume-machine.mjs dönt a következő lépésről.
 *   node scripts/vk-release/resume.mjs --rc=<sha> --prod-base=<sha> [--facts=<json>] [--execute]
 * Tények: DB-állapot (release-state.mjs, read-only), távoli main + ősség (git), opcionálisan --facts JSON (vercel, smoke,
 * monitor, gatesOpen, hmacKeys, releaseId) – a Vercel/monitor adatot a hívó adja (pl. a connectoros ellenőrzés kimenete).
 * --execute nélkül SEMMIT nem módosít. --execute mellett is CSAK a push-lépést hajtja végre (push-ff.mjs, normál fast-forward);
 * DB-release, promotion és rollback soha nem automatikus: ezekre csak a pontos következő parancsot írja ki.
 * Kilépés: 0 (következő lépés kiírva / push kész), 3 STOP, 4 ismételhető hiba, 2 hibás paraméter.
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { spawnSyncSafe } from './spawn-safe.mjs'
import { nextAction } from './resume-machine.mjs'
import { pushFastForward } from './push-ff.mjs'

export function gatherFacts({ rc, prodBase, extra = {}, run, dbState }) {
  const git = (...a) => { const r = run('git', a); return { code: r.status ?? 1, out: String(r.stdout ?? '') } }
  const ls = git('ls-remote', 'origin', 'refs/heads/main')
  const remoteMain = ls.code === 0 ? ls.out.trim().split(/\s+/)[0] : null
  const rcContainsRemote = !!remoteMain && git('merge-base', '--is-ancestor', remoteMain, rc).code === 0
  return { rc, prodBase, db: dbState, remoteMain, rcContainsRemote, ...extra }
}

export function resume({ rc, prodBase, extra, execute, run, dbState }) {
  const facts = gatherFacts({ rc, prodBase, extra, run, dbState })
  const act = nextAction(facts)
  if (!execute || act.stop || !['PUSH_FF', 'RETRY_PUSH_FF'].includes(act.action)) return { facts, act }
  const push = pushFastForward({ rc, expect: facts.remoteMain, remote: 'origin', branch: 'main', execute: true }, run)
  return { facts, act, push }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = Object.fromEntries(process.argv.slice(2).filter(x => x.startsWith('--')).map(x => { const [k, ...v] = x.slice(2).split('='); return [k, v.length ? v.join('=') : true] }))
  const extra = a.facts ? JSON.parse(readFileSync(a.facts, 'utf8')) : {}
  const run = (cmd, args) => spawnSyncSafe(cmd, args, { encoding: 'utf8' })
  const st = run('node', ['scripts/vk-release/release-state.mjs'])
  const dbState = st.status === 0 ? String(st.stdout).trim() : null
  const r = resume({ rc: a.rc, prodBase: a['prod-base'], extra, execute: a.execute === true, run, dbState })
  console.log(JSON.stringify({ step: r.act.step, action: r.act.action, reason: r.act.reason, push: r.push ? { ok: r.push.ok, code: r.push.code } : undefined }))
  process.exit(r.act.stop ? 3 : r.push && !r.push.ok ? (r.push.retryable ? 4 : 3) : 0)
}
