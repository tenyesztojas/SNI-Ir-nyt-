#!/usr/bin/env node
/**
 * F21 – HELYI, kontrollált memóriavizsgálat a Védett Karrier production buildjén (nem production-mérés, nem garancia).
 *
 *   VK_TEST_TARGET=local VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… VK_TEST_SERVICE_ROLE_KEY=… VK_TEST_DB_URL=… \
 *     node scripts/vk-test-env/memory-profile-f21.mjs --port=3206 --outdir=<dir> [--cycles=5] [--requests=1000] \
 *       [--concurrency=10] [--quiet=20] [--final-quiet=60] [--open-gates]
 *
 * Előfeltétel: `next build` lefutott (a .next a munkakönyvtárban). A szkript MAGA indítja a `next start`-ot ugyanazzal a
 * Node-dal, mérőpont NÉLKÜL az alkalmazásban:
 *   node --trace-gc --heapsnapshot-signal=SIGUSR2 --diagnostic-dir=<outdir> node_modules/next/dist/bin/next start -p <port>
 * Mért adatok:
 *   - /proc/<pid>/status (VmRSS, VmHWM) és /proc/<pid>/smaps_rollup (RssAnon, RssFile) másodpercenként;
 *   - --trace-gc napló: minden Scavenge / Mark-Compact előtti/utáni V8-heap (used és committed total, MB);
 *   - két heap-pillanatkép (SIGUSR2: a pillanatkép előtt teljes GC fut, így ez a VALÓDI élő heap): bemelegítés után és a
 *     végső nyugalmi szakasz után; a kettő különbsége konstruktoronként (darab, bájt), valamint az ArrayBuffer-háttértár
 *     („arrayBuffers”) és a külső sztringek („external”) a pillanatképek natív csomópontjaiból.
 * Saját, futásazonosítós szintetikus fiókokat hoz létre (f21mem-<run>-*@e2e.invalid), és a végén törli őket.
 * Kilépés: 0 kész (a besorolást a jelentés írja le), 1 hiba vagy szivárgás-gyanú (--fail-on-leak mellett), 2 megtagadva.
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { assertKarrierTestTarget, need } from './_guard.mjs'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi.'); process.exit(2) }
const env = process.env
const api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
try { assertKarrierTestTarget({ env, urls: [api, dbUrl] }) } catch (e) { console.error(`MEGTAGADVA: ${e.message}`); process.exit(2) }
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=') ?? d
const PORT = Number(arg('port', 3206)), CYCLES = Number(arg('cycles', 5)), N = Number(arg('requests', 1000)), C = Number(arg('concurrency', 10))
const QUIET = Number(arg('quiet', 20)), FINAL_QUIET = Number(arg('final-quiet', 60)), OUTDIR = resolve(arg('outdir', '.vk-test-env/memory-f21'))
const FAIL_ON_LEAK = process.argv.includes('--fail-on-leak')
if (!existsSync('.next/BUILD_ID')) { console.error('HIBA: nincs production build (.next/BUILD_ID) – előbb `next build`.'); process.exit(1) }
mkdirSync(OUTDIR, { recursive: true })
const app = `http://localhost:${PORT}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const RUN = `f21mem-${Date.now().toString(36)}${randomBytes(2).toString('hex')}`

const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const admin = createClient(api, svc, { auth: { persistSession: false, autoRefreshToken: false } })
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const created = []
async function mkUser(label) {
  const email = `${RUN}-${label}@e2e.invalid`, password = `M21-${randomBytes(12).toString('base64url')}-7b`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw new Error(`${label}: ${error.message}`)
  created.push(data.user.id)
  const c = createClient(api, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const s = await c.auth.signInWithPassword({ email, password }); if (s.error) throw new Error(s.error.message)
  return { id: data.user.id, email, c, session: s.data.session }
}
const must = (r, w) => { if (r?.error) throw new Error(`${w}: ${r.error.message}`); return r.data }
const cookie = (u) => `sb-${new URL(api).hostname.split('.')[0]}-auth-token=base64-${Buffer.from(JSON.stringify(u.session)).toString('base64url')}`

// ── /proc mérés ──
function procMem(pid) {
  try {
    const st = readFileSync(`/proc/${pid}/status`, 'utf8'), sm = existsSync(`/proc/${pid}/smaps_rollup`) ? readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8') : ''
    const kb = (re, s) => { const m = s.match(re); return m ? Math.round(Number(m[1]) / 1024 * 10) / 10 : null }
    return { rss_mb: kb(/VmRSS:\s+(\d+)/, st), hwm_mb: kb(/VmHWM:\s+(\d+)/, st), rss_anon_mb: kb(/Anonymous:\s+(\d+)/, sm) ?? kb(/RssAnon:\s+(\d+)/, st), rss_file_mb: kb(/RssFile:\s+(\d+)/, st) }
  } catch { return null }
}
// ── --trace-gc sorok: "[pid:0x…]   1234 ms: Mark-Compact 45.2 (60.1) -> 40.3 (58.0) MB, …" ──
const GC_RE = /\[(\d+):[^\]]*\]\s+(\d+) ms: (Scavenge|Mark-Compact|Mark-sweep|Minor Mark-Compact|Minor Mark-Sweep)[^\d]*([\d.]+) \(([\d.]+)\) -> ([\d.]+) \(([\d.]+)\) MB/
const gcEvents = []
let phase = 'indulás'

// ── heap-pillanatkép elemzése (folyamatos JSON → csak a nodes/strings tömbök) ──
async function analyzeSnapshot(file) {
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const f = raw.snapshot.meta.node_fields, types = raw.snapshot.meta.node_types[0], nf = f.length
  const iType = f.indexOf('type'), iName = f.indexOf('name'), iSize = f.indexOf('self_size')
  const by = new Map(); let total = 0, arrayBuffers = 0, externalStrings = 0, nativeTotal = 0
  const nodes = raw.nodes, strings = raw.strings
  for (let i = 0; i < nodes.length; i += nf) {
    const type = types[nodes[i + iType]], name = strings[nodes[i + iName]], size = nodes[i + iSize]
    total += size
    if (type === 'native') { nativeTotal += size; if (/ArrayBuffer|BackingStore/i.test(name)) arrayBuffers += size }
    if (type === 'string' && /external/i.test(name)) externalStrings += size
    const key = type === 'object' || type === 'closure' || type === 'native' ? `${type}:${name}` : type
    const e = by.get(key) ?? { n: 0, b: 0 }; e.n++; e.b += size; by.set(key, e)
  }
  return { file, total_mb: +(total / 1048576).toFixed(2), native_mb: +(nativeTotal / 1048576).toFixed(2), array_buffers_mb: +(arrayBuffers / 1048576).toFixed(2), external_strings_mb: +(externalStrings / 1048576).toFixed(2), by }
}
async function snapshot(pid, tag) {
  const before = new Set(readdirSync(OUTDIR).filter((x) => x.endsWith('.heapsnapshot')))
  process.kill(pid, 'SIGUSR2')
  for (let i = 0; i < 240; i++) {   // a pillanatkép írása több másodperc is lehet
    await sleep(500)
    const fresh = readdirSync(OUTDIR).filter((x) => x.endsWith('.heapsnapshot') && !before.has(x))
    if (fresh.length) {
      const p = join(OUTDIR, fresh[0]); let last = -1
      for (let j = 0; j < 120; j++) { const s = readFileSync(p).length; if (s === last && s > 0) break; last = s; await sleep(1000) }
      const target = join(OUTDIR, `${tag}.heapsnapshot`); renameSync(p, target); return target
    }
  }
  throw new Error('a heap-pillanatkép nem készült el')
}
function linreg(ys) { const n = ys.length; if (n < 2) return 0; const xs = ys.map((_, i) => i); const mx = (n - 1) / 2, my = ys.reduce((a, b) => a + b, 0) / n; let num = 0, den = 0; for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2 } return num / den }

let server
const samples = []
try {
  // ── szintetikus adatok ──
  const seeker = await mkUser('seeker'), emp = await mkUser('employer')
  for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given']) must(await seeker.c.rpc('vk_record_legal_event', { p_event_type: e }), e)
  const sub = (await db.query(`select code from vkmm_sub_dimensions where value_type='ordinal' and comparison_type='HIGHER_IS_MORE_DEMANDING' and is_active order by code limit 6`)).rows.map((r) => r.code)
  const prof = must(await seeker.c.from('career_profiles').insert({ user_id: seeker.id }).select('id').single(), 'profil')
  must(await seeker.c.from('career_profile_dimensions').insert(sub.map((code, i) => ({ career_profile_id: prof.id, sub_dimension_code: code, importance_level: 'medium', preferred_max_value: 1 + (i % 3), acceptable_max_value: 2 + (i % 3) }))), 'dimenziók')
  must(await emp.c.rpc('vk_record_legal_event', { p_event_type: 'employer_terms_accepted' }), 'mf')
  const e = must(await emp.c.from('vk_employers').insert({ owner_user_id: emp.id, organization_name: `${RUN} Kft.`, contact_email: emp.email }).select('id').single(), 'munkáltató')
  await db.query('BEGIN'); await db.query(`select set_config('vk.employer_status_rpc','on',true)`)
  await db.query(`update vk_employers set status='approved', status_changed_at=now() where id=$1`, [e.id]); await db.query('COMMIT')
  const role = must(await emp.c.from('vk_job_roles').insert({ vk_employer_id: e.id, title_hu: `${RUN} munkakör`, status: 'active', published_at: new Date().toISOString() }).select('id').single(), 'munkakör')
  must(await emp.c.from('job_role_env_values').insert(sub.slice(0, 4).map((code, i) => ({ job_role_id: role.id, sub_dimension_code: code, ordinal_value: 1 + i }))), 'értékek')
  must(await emp.c.from('vk_opportunities').insert({ vk_employer_id: e.id, job_role_id: role.id, status: 'active', description_hu: 'F21 memóriamérés', application_method: 'EMAIL', application_email: 'm@e2e.invalid' }), 'lehetőség')

  // ── szerver indítása (azonos Node, mérőpont nélkül) ──
  const serverEnv = { ...env, NEXT_PUBLIC_SUPABASE_URL: api, NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey, SUPABASE_SERVICE_ROLE_KEY: svc, NEXT_PUBLIC_SITE_URL: app, RATE_LIMIT_ENV: 'development', NODE_ENV: 'production', NODE_OPTIONS: '' }
  if (process.argv.includes('--open-gates')) Object.assign(serverEnv, { VK_PERSONAL_FEATURES_OPEN: 'true', VK_EMPLOYER_REGISTRATION_OPEN: 'true' })
  delete serverEnv.VK_TEST_SERVICE_ROLE_KEY
  server = spawn(process.execPath, ['--trace-gc', '--heapsnapshot-signal=SIGUSR2', `--diagnostic-dir=${OUTDIR}`, 'node_modules/next/dist/bin/next', 'start', '-p', String(PORT)], { env: serverEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  let buf = ''
  const onData = (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); const m = line.match(GC_RE); if (m) gcEvents.push({ t_ms: Number(m[2]), kind: m[3], before_used: +m[4], before_total: +m[5], after_used: +m[6], after_total: +m[7], phase }) } }
  server.stdout.on('data', onData); server.stderr.on('data', onData)
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`${app}/vedett-karrier`); if (r.ok) break } catch { /* indul */ } await sleep(500) }
  const pid = server.pid
  const children = existsSync(`/proc/${pid}/task/${pid}/children`) ? readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim() : ''
  if (children) console.log(`FIGYELEM: a next start gyermekfolyamatot indított (${children}) – a mérés a fő folyamatra vonatkozik`)
  const sampler = setInterval(() => { const m = procMem(pid); if (m) samples.push({ t: Date.now(), phase, ...m }) }, 1000)

  const seekerCk = cookie(seeker), empCk = cookie(emp)
  const TARGETS = [
    ['/vedett-karrier', null], ['/vedett-karrier/lehetosegek', seekerCk], ['/vedett-karrier/karrieriranytu', seekerCk],
    [`/vedett-karrier/kompatibilitas/${role.id}`, seekerCk], ['/vedett-karrier/preferencialap', seekerCk], ['/vedett-karrier/munkaprofil', seekerCk],
    ['/vedett-karrier/munkaltato', empCk], [`/vedett-karrier/munkaltato/munkakorok/${role.id}`, empCk], ['/vedett-karrier/munkakorcsaladok', null],
  ]
  async function load(n) {
    const codes = {}; let i = 0, err = 0; const lat = []
    await Promise.all(Array.from({ length: C }, async () => {
      while (i < n) { const k = i++; const [p, ck] = TARGETS[k % TARGETS.length]; const a = performance.now()
        try { const r = await fetch(app + p, { headers: ck ? { cookie: ck } : {}, redirect: 'manual' }); await r.arrayBuffer(); codes[r.status] = (codes[r.status] ?? 0) + 1 } catch { err++ }
        lat.push(performance.now() - a) }
    }))
    lat.sort((a, b) => a - b)
    return { codes, net_errors: err, p50_ms: Math.round(lat[Math.floor(lat.length / 2)]), p95_ms: Math.round(lat[Math.floor(lat.length * 0.95)]) }
  }
  const report = { kind: 'F21 HELYI memóriavizsgálat (nem production-mérés)', node: process.version, run: RUN, port: PORT, cycles: CYCLES, requests_per_cycle: N, concurrency: C, quiet_s: QUIET, final_quiet_s: FINAL_QUIET, started: new Date().toISOString(), phases: [] }
  const mark = (name, extra = {}) => { const m = procMem(pid); const gc = gcEvents.filter((g) => /Mark/.test(g.kind)).at(-1); const row = { name, ...m, last_full_gc_after_used_mb: gc?.after_used ?? null, last_full_gc_after_total_mb: gc?.after_total ?? null, ...extra }; report.phases.push(row); console.log(`${name.padEnd(28)} RSS ${m?.rss_mb} MB (anon ${m?.rss_anon_mb}, file ${m?.rss_file_mb}) · utolsó teljes GC után heap ${row.last_full_gc_after_used_mb} / ${row.last_full_gc_after_total_mb} MB ${extra.load ? JSON.stringify(extra.load) : ''}`) }

  mark('indulás után')
  phase = 'bemelegítés'; const warm = await load(Math.min(300, N)); await sleep(QUIET * 1000); mark('bemelegítés + nyugalom', { load: warm })
  phase = 'pillanatkép-1'; const snap1 = await snapshot(pid, '1-bemelegites-utan'); mark('pillanatkép 1 (teljes GC)')
  for (let c = 1; c <= CYCLES; c++) {
    phase = `ciklus-${c}`; const l = await load(N); mark(`ciklus ${c} vége`, { load: l })
    phase = `nyugalom-${c}`; await sleep(QUIET * 1000); mark(`ciklus ${c} + nyugalom`)
  }
  phase = 'végső nyugalom'; await sleep(FINAL_QUIET * 1000); mark('végső nyugalom')
  phase = 'pillanatkép-2'; const snap2 = await snapshot(pid, '2-vegso-nyugalom-utan'); mark('pillanatkép 2 (teljes GC)')
  clearInterval(sampler)

  // ── elemzés ──
  const a1 = await analyzeSnapshot(snap1), a2 = await analyzeSnapshot(snap2)
  const diff = []
  for (const [k, v2] of a2.by) { const v1 = a1.by.get(k) ?? { n: 0, b: 0 }; diff.push({ key: k, d_count: v2.n - v1.n, d_kb: Math.round((v2.b - v1.b) / 1024), count: v2.n }) }
  diff.sort((x, y) => y.d_kb - x.d_kb)
  const fullGcAfterPerCycle = []
  for (let c = 1; c <= CYCLES; c++) { const g = gcEvents.filter((x) => /Mark/.test(x.kind) && (x.phase === `ciklus-${c}` || x.phase === `nyugalom-${c}`)); fullGcAfterPerCycle.push(g.length ? Math.min(...g.map((x) => x.after_used)) : null) }
  const rssPerCycle = report.phases.filter((p) => /\+ nyugalom$/.test(p.name) && /^ciklus/.test(p.name)).map((p) => p.rss_mb)
  const heapSlope = linreg(fullGcAfterPerCycle.filter((x) => x != null)), rssSlope = linreg(rssPerCycle.slice(1))
  const totalReq = CYCLES * N
  const liveGrowthMb = +(a2.total_mb - a1.total_mb).toFixed(2)
  const perReqBytes = Math.round((liveGrowthMb * 1048576) / totalReq)
  const gcCount = (k) => gcEvents.filter((g) => (k === 'full' ? /Mark/.test(g.kind) : !/Mark/.test(g.kind))).length
  report.analysis = {
    snapshot_1: { live_heap_mb: a1.total_mb, native_mb: a1.native_mb, array_buffers_mb: a1.array_buffers_mb, external_strings_mb: a1.external_strings_mb },
    snapshot_2: { live_heap_mb: a2.total_mb, native_mb: a2.native_mb, array_buffers_mb: a2.array_buffers_mb, external_strings_mb: a2.external_strings_mb },
    live_heap_growth_mb: liveGrowthMb, live_heap_growth_bytes_per_request: perReqBytes,
    min_full_gc_heap_after_mb_per_cycle: fullGcAfterPerCycle, full_gc_heap_slope_mb_per_cycle: +heapSlope.toFixed(3),
    rss_after_quiet_mb_per_cycle: rssPerCycle, rss_slope_mb_per_cycle_from_cycle2: +rssSlope.toFixed(3),
    gc: { scavenges: gcCount('minor'), full_gcs: gcCount('full') },
    top_growth_by_constructor: diff.slice(0, 15), top_shrink_by_constructor: diff.slice(-5),
  }
  // Besorolás: (1) cache-felépülés = a növekedés a bemelegítésre/1. ciklusra esik, utána lapos; (2) V8-heap növekedés = a teljes GC utáni
  // heap ciklusonként nő; (3) külső memória = RssAnon nő, a V8-heap nem; (4) valódi szivárgás = a teljes GC utáni élő heap ciklusonként
  // monoton nő ÉS a pillanatkép-különbség kérésszámmal arányos objektumnövekedést mutat.
  const mono = fullGcAfterPerCycle.every((v, i, a) => i === 0 || v == null || a[i - 1] == null || v >= a[i - 1] - 0.05)
  const leak = mono && heapSlope > 0.5 && perReqBytes > 200   // a pillanatkép-különbség (élő heap) a döntő: átmeneti GC-mintázat önmagában nem szivárgás
  const externalGrowth = rssSlope > 2 && heapSlope <= 0.5
  report.classification = {
    cache_build_up: report.phases.find((p) => p.name === 'bemelegítés + nyugalom')?.rss_mb - report.phases[0].rss_mb,
    v8_heap_growth: liveGrowthMb > 2 ? `igen (élő heap +${liveGrowthMb} MB a két pillanatkép között)` : heapSlope > 0.5
      ? `átmeneti: a ciklusok alatti teljes GC-k utáni heap ${heapSlope.toFixed(2)} MB/ciklus meredekségű, de a nyugalmi teljes GC után visszaesik (élő heap ${liveGrowthMb >= 0 ? '+' : ''}${liveGrowthMb} MB) – terhelés alatti, még el nem takarított/előléptetett objektumok`
      : 'nem (a teljes GC utáni heap ciklusonként lapos)',
    rss_non_heap_mb_after_final_quiet: +((report.phases.at(-1)?.rss_anon_mb ?? 0) - (report.phases.at(-1)?.last_full_gc_after_total_mb ?? 0)).toFixed(1),
    external_memory_growth: externalGrowth ? 'igen (RSS nő, a V8-heap nem)' : 'nem',
    suspected_leak: leak,
    verdict: leak ? 'SZIVÁRGÁS-GYANÚ – a top_growth_by_constructor alapján gyökérok-elemzés szükséges'
      : externalGrowth ? 'KÜLSŐ MEMÓRIA NÖVEKEDÉSE – natív/ArrayBuffer oldalon vizsgálandó'
        : 'NINCS folyamatosan növekvő foglalás a mért tartományban (a növekedés bemelegítési/cache-jellegű)',
  }
  report.samples = samples; report.gc_events = gcEvents; report.finished = new Date().toISOString()
  writeFileSync(join(OUTDIR, 'memory-report.json'), JSON.stringify(report, null, 2))
  console.log(`\nÉlő heap (pillanatkép, teljes GC után): ${a1.total_mb} → ${a2.total_mb} MB (${liveGrowthMb >= 0 ? '+' : ''}${liveGrowthMb} MB, ${perReqBytes} B/kérés)`)
  console.log(`arrayBuffers: ${a1.array_buffers_mb} → ${a2.array_buffers_mb} MB · külső sztringek: ${a1.external_strings_mb} → ${a2.external_strings_mb} MB · natív: ${a1.native_mb} → ${a2.native_mb} MB`)
  console.log(`Teljes GC utáni min. heap ciklusonként: ${fullGcAfterPerCycle.join(', ')} MB (meredekség ${heapSlope.toFixed(3)} MB/ciklus) · RSS nyugalom után: ${rssPerCycle.join(', ')} MB`)
  console.log(`GC: ${report.analysis.gc.scavenges} scavenge, ${report.analysis.gc.full_gcs} teljes · Besorolás: ${report.classification.verdict}`)
  console.log('Legnagyobb növekedés (konstruktor, Δdarab, ΔKB):'); for (const d of diff.slice(0, 8)) console.log(`  ${d.key.slice(0, 70).padEnd(70)} ${String(d.d_count).padStart(7)} ${String(d.d_kb).padStart(7)}`)
  if (FAIL_ON_LEAK && leak) process.exitCode = 1
} catch (e) {
  console.error(`HIBA: ${String(e.message ?? e).replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[JWT]')}`); process.exitCode = 1
} finally {
  if (server && !server.killed) { server.kill('SIGTERM'); await sleep(1000) }
  for (const id of created) await admin.auth.admin.deleteUser(id).catch(() => {})
  await db.query(`delete from vk_employers where organization_name like $1`, [`${RUN}%`]).catch(() => {})
  await db.end().catch(() => {})
}
