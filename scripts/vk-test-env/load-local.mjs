#!/usr/bin/env node
/**
 * F21 – HELYI terhelésmérés (nem production, nem garancia): bejelentkezett szintetikus munkakereső és munkáltató kulcsoldalai
 * a saját `next start` folyamaton és a helyi Docker-Supabase-en. Mér: p50/p95/max válaszidő, hibaarány, átviteli sebesség,
 * a next-folyamat memóriája (RSS, Linuxon /proc-ból; Windowson a futó folyamat azonosítójával), és DB-lekérdezésszám kérésenként
 * (pg_stat_database xact_commit különbség – közelítés).
 *   VK_TEST_TARGET=local VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… VK_TEST_DB_URL=… E2E_BASE_URL=… [VK_NEXT_PID=…] \
 *     node scripts/vk-test-env/load-local.mjs [--requests=200] [--concurrency=10] [--out=<json>]
 * Kilépés: 0 kész (a küszöböket a jelentés írja le, nem bukik rajtuk), 1 hiba (5xx vagy hálózati hiba > 1%), 2 megtagadva.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL'), app = need(env, 'E2E_BASE_URL').replace(/\/$/, '')
try { assertKarrierTestTarget({ env, urls: [api, dbUrl] }) } catch (e) { console.error(`MEGTAGADVA: ${e.message}`); process.exit(2) }
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const arg = (k, d) => Number(process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d)
const N = arg('requests', 200), C = arg('concurrency', 10), out = process.argv.find((a) => a.startsWith('--out='))?.slice(6)
const acc = Object.fromEntries(readFileSync('.vk-test-env/uat-accounts.local.md', 'utf8').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((c) => /@uat\.invalid$/.test(c[2] ?? '')).map((c) => [c[2].split('@')[0], c[3]]))
const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
async function cookie(label) {
  const c = createClient(api, anonKey, { auth: { persistSession: false } })
  const { data, error } = await c.auth.signInWithPassword({ email: `${label}@uat.invalid`, password: acc[label] }); if (error) throw new Error(`${label}: ${error.message}`)
  return `sb-${new URL(api).hostname.split('.')[0]}-auth-token=base64-${Buffer.from(JSON.stringify(data.session)).toString('base64url')}`
}
const rss = () => { const pid = env.VK_NEXT_PID; if (!pid || !existsSync(`/proc/${pid}/status`)) return null; const m = readFileSync(`/proc/${pid}/status`, 'utf8').match(/VmRSS:\s+(\d+)/); return m ? Math.round(Number(m[1]) / 1024) : null }
const xacts = async () => Number((await db.query(`select xact_commit + xact_rollback as n from pg_stat_database where datname = current_database()`)).rows[0].n)
const pct = (a, p) => a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))]

const seeker = await cookie('uat-kitoltott'), employer = await cookie('uat-munkaltato')
const role = (await db.query(`select r.id from vk_job_roles r join vk_employers e on e.id=r.vk_employer_id where e.organization_name like 'UAT%' and r.status='active' limit 1`)).rows[0]?.id
const TARGETS = [
  ['munkakereső: lehetőségek', '/vedett-karrier/lehetosegek', seeker],
  ['munkakereső: Karrieriránytű', '/vedett-karrier/karrieriranytu', seeker],
  ['munkakereső: kompatibilitás', `/vedett-karrier/kompatibilitas/${role}`, seeker],
  ['munkakereső: preferencialap', '/vedett-karrier/preferencialap', seeker],
  ['munkáltató: áttekintés', '/vedett-karrier/munkaltato', employer],
]
const report = { kind: 'LOCAL-LOAD (nem production-garancia)', app, requests_per_target: N, concurrency: C, started: new Date().toISOString(), rss_mb_start: rss(), targets: [] }
let hardFail = false
for (const [name, path, ck] of TARGETS) {
  await fetch(app + path, { headers: { cookie: ck } }).catch(() => {})   // bemelegítés
  const t = [], codes = {}; let i = 0, netErr = 0
  const x0 = await xacts(); const s0 = performance.now()
  await Promise.all(Array.from({ length: C }, async () => {
    while (i < N) { i++; const a = performance.now()
      try { const r = await fetch(app + path, { headers: { cookie: ck }, redirect: 'manual' }); await r.arrayBuffer(); codes[r.status] = (codes[r.status] ?? 0) + 1 } catch { netErr++ }
      t.push(performance.now() - a) }
  }))
  const dur = (performance.now() - s0) / 1000, x1 = await xacts(); t.sort((a, b) => a - b)
  const bad = Object.entries(codes).filter(([c]) => Number(c) >= 500).reduce((s, [, v]) => s + v, 0) + netErr
  const row = { name, path: path.replace(role ?? '-', ':id'), p50_ms: Math.round(pct(t, 50)), p95_ms: Math.round(pct(t, 95)), max_ms: Math.round(t[t.length - 1]), rps: +(N / dur).toFixed(1),
    status: codes, error_rate: +(bad / N).toFixed(4), db_tx_per_request: +((x1 - x0) / N).toFixed(1), rss_mb: rss() }
  if (row.error_rate > 0.01 || !codes[200]) hardFail = true
  report.targets.push(row)
  console.log(`${row.name.padEnd(30)} p50 ${String(row.p50_ms).padStart(5)} ms · p95 ${String(row.p95_ms).padStart(5)} ms · ${row.rps} kérés/s · hiba ${(row.error_rate * 100).toFixed(1)}% · DB-tranzakció/kérés ${row.db_tx_per_request} · RSS ${row.rss_mb ?? '–'} MB · ${JSON.stringify(codes)}`)
}
report.finished = new Date().toISOString(); report.rss_mb_end = rss()
if (out) writeFileSync(out, JSON.stringify(report, null, 2))
await db.end()
process.exit(hardFail ? 1 : 0)
