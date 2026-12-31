#!/usr/bin/env node
/**
 * F29 – admin teljesítménymérés (diagnosztika és előtte–utána összevetés). Csak helyi. A F38 küszöbét NEM módosítja és
 * nem helyettesíti: az F38 (w4-admin-mobile-e2e.mjs) változatlanul a kapu.
 *   VK_TEST_TARGET=local VK_APP_URL=http://localhost:3000 VK_CHROMIUM_PATH=… \
 *     node scripts/vk-test-env/admin-perf-bench.mjs [--label=before] [--reps=5] [--rates=1,4,8,16] [--opps=300] [--profile] [--out=<json>]
 *
 * Minden oldal × CPU-lassítás × ismétlés: HIDEG betöltés (új böngészőkontextus, üres gyorsítótár) és MELEG betöltés
 * (ugyanabban a kontextusban újratöltés). Mért: TBT (Σ max(0, long task − 50 ms)), long task összeg, LCP, CLS, JS-heap,
 * letöltött JS (bájt, fájlszám), DOM-elemszám. Összesítés: medián, maximum, szórás. A gazdagép CPU-indexe (rögzített JS-munka
 * lassítás nélkül) és a rendszerterhelés (loadavg, magok) a jelentésben. --profile: egy hideg 4×-es betöltés CDP CPU-profilja,
 * a fő szál önideje forrásfájlonként (mi blokkol).
 * --public: adatbázis és bejelentkezés nélkül, nyilvános oldalakon (pl. /belepes) – a Windows CI-ben valódi Edge-dzsel a
 *   keretrendszer alapköltségének mérésére (a helyi stack nem érhető el). VK_APP_URL kötelező.
 * Szintetikus adatok (w4perf-*), a végén törlődnek. Kilépés: 0 kész, 1 hiba, 2 megtagadva.
 */
import { createRequire } from 'node:module'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import os from 'node:os'
const require = createRequire(import.meta.url)
const PUBLIC = process.argv.includes('--public')
const cfg = PUBLIC ? { app: (process.env.VK_APP_URL ?? 'http://127.0.0.1:3999').replace(/\/$/, ''), env: process.env } : (await import('./_w4-common.mjs')).setup()
const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const LABEL = arg('label') ?? 'run', REPS = Number(arg('reps') ?? 5), N_OPPS = Number(arg('opps') ?? 300)
const RATES = (arg('rates') ?? '1,4,8,16').split(',').map(Number), PROFILE = process.argv.includes('--profile')
const PAGES = (arg('pages') ?? '/admin/vedett-karrier,/admin/vedett-karrier/lehetosegek,/admin/vedett-karrier/lehetosegek?szuro=mind,/admin/vedett-karrier/munkakorok,/admin/vedett-karrier/munkaltatok').split(',')
const EXTRA_COOKIE = arg('cookie')   // diagnosztika: pl. vu_native=1 (a meglévő megjelenítési kapcsoló – fejléc/lábléc/PWA nélkül)
const BLOCK_PREFETCH = process.argv.includes('--block-prefetch')   // diagnosztika: a Next <Link> előtöltő kérései nélkül
const out = arg('out') ?? `e2e-results/f29/admin-perf-${LABEL}.json`
const { chromium } = require('playwright')
const browser = await chromium.launch(cfg.env.VK_CHROMIUM_PATH ? { executablePath: cfg.env.VK_CHROMIUM_PATH } : cfg.env.E2E_BROWSER_CHANNEL ? { channel: cfg.env.E2E_BROWSER_CHANNEL } : {})
const W = PUBLIC ? null : await (await import('./_w4-common.mjs')).connect(cfg, 'w4perf')

const INIT = () => {
  window.__lt = []; window.__lcp = 0; window.__cls = 0
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push(e.duration) }).observe({ type: 'longtask', buffered: true }) } catch {}
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lcp = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true }) } catch {}
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value }).observe({ type: 'layout-shift', buffered: true }) } catch {}
}
const READ = () => {
  const lt = window.__lt ?? [], res = performance.getEntriesByType('resource').filter(r => /\.js(\?|$)/.test(r.name))
  return { tbt_ms: Math.round(lt.reduce((s, d) => s + Math.max(0, d - 50), 0)), longtask_total_ms: Math.round(lt.reduce((s, d) => s + d, 0)), longtasks: lt.length,
    lcp_ms: Math.round(window.__lcp), cls: Math.round(window.__cls * 1000) / 1000, heap_mb: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10 : null,
    js_files: res.length, js_kb: Math.round(res.reduce((s, r) => s + (r.encodedBodySize || 0), 0) / 1024), dom_nodes: document.getElementsByTagName('*').length }
}
const stats = xs => { const a = xs.filter(x => x != null).sort((p, q) => p - q); if (!a.length) return null; const m = a.reduce((s, x) => s + x, 0) / a.length
  return { median: a[Math.floor((a.length - 1) / 2)] + (a.length % 2 ? 0 : (a[a.length / 2] - a[a.length / 2 - 1]) / 2), max: a[a.length - 1], min: a[0], sd: Math.round(Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length) * 10) / 10, n: a.length } }

async function load(ctx, page, url, rate, reload) {
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Performance.enable', { timeDomain: 'threadTicks' }).catch(() => {})
  const pm = async () => Object.fromEntries(((await cdp.send('Performance.getMetrics').catch(() => ({ metrics: [] }))).metrics).map(x => [x.name, x.value]))
  const m0 = await pm()
  await cdp.send('Emulation.setCPUThrottlingRate', { rate })
  let prefetch = 0, rsc = 0
  const onReq = r => { const h = r.headers(); if (h['next-router-prefetch']) prefetch++; else if (h['rsc']) rsc++ }
  page.on('request', onReq)
  const resp = reload ? await page.reload({ waitUntil: 'load', timeout: 180000 }) : await page.goto(url, { waitUntil: 'load', timeout: 180000 })
  await page.waitForTimeout(1500)
  page.off('request', onReq)
  const m = await page.evaluate(READ)
  const m1 = await pm()
  // a renderer fő szálának tényleges munkája (s → ms; a lassítás alatti értékek) – stabilabb, mint a long task alapú TBT
  const d = k => (m1[k] != null && m0[k] != null) ? Math.round((m1[k] - m0[k]) * 1000) : null
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); await cdp.detach().catch(() => {})
  return { status: resp?.status(), ...m, prefetch_requests: prefetch, rsc_requests: rsc, task_ms: d('TaskDuration'), script_ms: d('ScriptDuration'), layout_ms: d('LayoutDuration'), style_ms: d('RecalcStyleDuration') }
}
async function newCtx(session) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true })
  if (BLOCK_PREFETCH) await ctx.route('**/*', r => r.request().headers()['next-router-prefetch'] ? r.abort() : r.continue())
  await ctx.addCookies([...(session ? [W.cookieFor(session)] : []), ...(EXTRA_COOKIE ? [{ name: EXTRA_COOKIE.split('=')[0], value: EXTRA_COOKIE.split('=')[1] ?? '', url: cfg.app }] : [])]); await ctx.addInitScript(INIT); return ctx
}

let rc = 0
const report = { schema: 'vk-admin-perf/1', label: LABEL, at: new Date().toISOString(), reps: REPS, rates: RATES, opps: N_OPPS, pages: PAGES,
  host: { cpus: os.cpus().length, cpu_model: os.cpus()[0]?.model, loadavg_start: os.loadavg().map(x => Math.round(x * 100) / 100), mem_gb: Math.round(os.totalmem() / 1073741824) }, results: {} }
try {
  const adm = PUBLIC ? { session: null } : await W.mkAdmin('admin')
  if (!PUBLIC) { const emp = await W.mkEmployer(adm, 'perf', { activeRole: true })
  await W.db.query(`insert into vk_opportunities (vk_employer_id, job_role_id, status, title_override_hu, description_hu, application_method, application_email)
    select $1, $2, 'active', 'W4 szintetikus lehetőség ' || g, 'W4 szintetikus terhelési leírás ' || g || ' – ' || repeat('hosszabb tartalom, ', 12), 'EMAIL', $3
    from generate_series(1, $4) g`, [emp.empId, emp.roleId, emp.email, N_OPPS]) }
  // CPU-index (rögzített munka, lassítás nélkül) – a gazdagép sebessége a bizonyítékban
  { const ctx = await newCtx(adm.session); const p = await ctx.newPage(); await p.goto(`${cfg.app}${PUBLIC ? PAGES[0] : '/belepes'}`, { timeout: 180000 })
    const runs = []; for (let i = 0; i < 3; i++) runs.push(await p.evaluate(() => { const t = performance.now(); let x = 0; for (let i = 0; i < 3e7; i++) x = (x + i * 7) % 1000003; return Math.round(performance.now() - t + (x < 0 ? 1 : 0)) }))
    report.host.cpu_index_ms = stats(runs); await ctx.close() }
  for (const path of PAGES) {
    for (const rate of RATES) {
      const cold = [], warm = []
      for (let r = 0; r < REPS; r++) {
        const ctx = await newCtx(adm.session); const page = await ctx.newPage()
        cold.push(await load(ctx, page, `${cfg.app}${path}`, rate, false))
        warm.push(await load(ctx, page, `${cfg.app}${path}`, rate, true))
        await ctx.close()
      }
      const agg = list => Object.fromEntries(['tbt_ms', 'longtask_total_ms', 'longtasks', 'task_ms', 'script_ms', 'layout_ms', 'style_ms', 'lcp_ms', 'cls', 'heap_mb', 'js_kb', 'js_files', 'dom_nodes', 'prefetch_requests', 'rsc_requests'].map(k => [k, stats(list.map(x => x[k]))]))
      report.results[`${path} @${rate}x`] = { cold: agg(cold), warm: agg(warm), status: [...new Set([...cold, ...warm].map(x => x.status))] }
      console.log(`${LABEL} ${path} @${rate}x  hideg TBT med ${report.results[`${path} @${rate}x`].cold.tbt_ms.median} max ${report.results[`${path} @${rate}x`].cold.tbt_ms.max} · meleg TBT med ${report.results[`${path} @${rate}x`].warm.tbt_ms.median} max ${report.results[`${path} @${rate}x`].warm.tbt_ms.max} · hideg feladatidő med ${report.results[`${path} @${rate}x`].cold.task_ms?.median} ms (szkript ${report.results[`${path} @${rate}x`].cold.script_ms?.median}) · előtöltés ${report.results[`${path} @${rate}x`].cold.prefetch_requests?.median} kérés · JS ${report.results[`${path} @${rate}x`].cold.js_kb.median} KB`)
    }
  }
  if (PROFILE) {
    // hideg 4×: CPU-profil – önidő forrásfájlonként (mi foglalja a fő szálat)
    report.profile = {}
    for (const path of ['/admin/vedett-karrier/lehetosegek', '/admin/vedett-karrier/lehetosegek?szuro=mind']) {
      const ctx = await newCtx(adm.session); const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page)
      await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }); await cdp.send('Profiler.start')
      await page.goto(`${cfg.app}${path}`, { waitUntil: 'load', timeout: 180000 }); await page.waitForTimeout(1500)
      const { profile } = await cdp.send('Profiler.stop'); await ctx.close()
      const byId = new Map(profile.nodes.map(n => [n.id, n])); const self = new Map()
      const dt = profile.timeDeltas; for (let i = 0; i < profile.samples.length; i++) { const n = byId.get(profile.samples[i]); const u = n.callFrame.url || `(${n.callFrame.functionName || 'program'})`; const key = u.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, ''); self.set(key, (self.get(key) ?? 0) + (dt[i] ?? 0)) }
      const fn = new Map(); for (let i = 0; i < profile.samples.length; i++) { const n = byId.get(profile.samples[i]); if (!n.callFrame.url) continue; const k = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.replace(/^https?:\/\/[^/]+/, '')}:${n.callFrame.lineNumber}`; fn.set(k, (fn.get(k) ?? 0) + (dt[i] ?? 0)) }
      const top = m => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, us]) => ({ src: k, self_ms: Math.round(us / 1000) }))
      report.profile[path] = { by_file: top(self), by_function: top(fn) }
      console.log(`PROFIL ${path} (4×, hideg) – fájlonként:`); for (const t of report.profile[path].by_file.slice(0, 10)) console.log(`  ${String(t.self_ms).padStart(6)} ms  ${t.src}`)
    }
  }
  if (Object.values(report.results).some(r => r.status.some(x => x !== 200))) { rc = 1; console.error('HIBA: nem 200-as válasz') }
} catch (e) { rc = 1; report.error = String(e?.stack ?? e).slice(0, 2000); console.error('HIBA:', e) }
finally {
  report.host.loadavg_end = os.loadavg().map(x => Math.round(x * 100) / 100)
  mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(report, null, 2))
  await browser.close().catch(() => {}); if (W) await W.cleanup().catch(() => {})
  console.log(`eredmény: ${out}`)
}
process.exit(rc)
