#!/usr/bin/env node
/**
 * F17 – oldalankénti Supabase-hívásszám mérése (csak helyi). A `next start` egy számláló HTTP-előtéten keresztül éri el
 * a helyi Supabase-t (NEXT_PUBLIC_SUPABASE_URL = az előtét), így PONTOSAN a saját szerverfolyamat hívásai számolódnak
 * (a pg_stat_database xact-különbség a közös, párhuzamosan használt DB-n zajos). Mellékesen a DB-tranzakció-különbséget
 * is kiírja (zajos közelítés).
 *   VK_TEST_TARGET=local VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… VK_TEST_SERVICE_ROLE_KEY=… VK_TEST_DB_URL=… \
 *     node scripts/vk-test-env/discovery-request-count.mjs --app=http://127.0.0.1:3204 --proxy=http://127.0.0.1:55395 [--n=10] [--out=<json>]
 */
import { writeFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { makeFixtures } from './discovery-fixtures.mjs'
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=')
const app = arg('app'), proxy = arg('proxy'), N = Number(arg('n') ?? 10), out = arg('out')
for (const u of [app, proxy]) if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(u ?? '')) { console.error('MEGTAGADVA: csak helyi --app/--proxy.'); process.exit(2) }
const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const fx = makeFixtures({ api, anonKey, svc, db, tag: `c2perf-${Date.now()}`, createClient })
const report = { kind: 'LOCAL request count (nem production-garancia)', app, n: N, pages: [] }
try {
  const u = await fx.seeker('seeker')
  const cookie = `sb-${new URL(api).hostname.split('.')[0]}-auth-token=base64-${Buffer.from(JSON.stringify(u.session)).toString('base64url')}`
  const pages = (arg('pages') ?? '/vedett-karrier/karrieriranytu').split(',')
  for (const path of pages) {
    await fetch(app + path, { headers: { cookie } })   // bemelegítés
    await fetch(`${proxy}/__reset`)
    const x0 = Number((await db.query(`select xact_commit + xact_rollback n from pg_stat_database where datname = current_database()`)).rows[0].n)
    const codes = {}
    for (let i = 0; i < N; i++) { const r = await fetch(app + path, { headers: { cookie }, redirect: 'manual' }); await r.arrayBuffer(); codes[r.status] = (codes[r.status] ?? 0) + 1 }
    const x1 = Number((await db.query(`select xact_commit + xact_rollback n from pg_stat_database where datname = current_database()`)).rows[0].n)
    const stats = await (await fetch(`${proxy}/__stats`)).json()
    const per = Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, +(v / N).toFixed(2)]))
    const total = +(Object.values(stats).reduce((a, b) => a + b, 0) / N).toFixed(2)
    const rest = +(Object.entries(stats).filter(([k]) => k.startsWith('rest:') || k.startsWith('rpc:')).reduce((a, [, v]) => a + v, 0) / N).toFixed(2)
    const row = { path, status: codes, supabase_http_per_request: total, postgrest_per_request: rest, auth_per_request: +(total - rest).toFixed(2), db_xact_per_request_noisy: +((x1 - x0) / N).toFixed(1), breakdown: per }
    report.pages.push(row)
    console.log(JSON.stringify(row))
  }
} finally {
  await fx.cleanup(); await db.end()
}
if (out) writeFileSync(out, JSON.stringify(report, null, 2))
