#!/usr/bin/env node
/**
 * W4 / F38 – admin központ mobilon (375 px) + a lehetőség-moderálási oldal renderelési ideje nagy adatmennyiséggel. Csak helyi.
 *   VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3404 VK_CHROMIUM_PATH=… VK_AXE_PATH=… \
 *     node --import ./scripts/vk-test-env/_watchdog.mjs scripts/vk-test-env/w4-admin-mobile-e2e.mjs [--label=after] [--opps=300] [--perf-only] [--out=<json>]
 *
 * 1. Mérés: 300 szintetikus (aktív) lehetőség egy szintetikus munkáltatónál; az /admin/vedett-karrier/lehetosegek oldal
 *    (alapnézet és „összes”) 375 px-en, 4× CPU-lassítással: szerverválasz (TTFB), DOMContentLoaded, load, fő szál blokkolása
 *    (long task összeg és TBT ≈ Σ(max(0, időtartam − 50 ms))), DOM-elemszám, HTML-méret, első gomb reakcióideje.
 * 2. Minden admin oldal 375 px-en: nincs vízszintes túlcsordulás (dokumentum + <main> elemei görgethető konténeren kívül),
 *    axe serious/critical = 0 (a közös fejléc találatai külön, nem rejtve), érintési célpontok ≥ 24×24 px.
 * 3. (nem --perf-only) Lapozás: oldalanként legfeljebb 25 tétel, következő oldal működik, szerveroldali „moderációra vár” szűrő.
 * Szintetikus adatok (w4-*), a végén törlődnek. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { createRequire } from 'node:module'
import { caseStart, onWatchdog, ResultLog, withTimeout } from './_watchdog.mjs'
import { setup, connect, axeSerious, overflowOf, smallTargets } from './_w4-common.mjs'
const require = createRequire(import.meta.url)
const cfg = setup()
const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const LABEL = arg('label') ?? 'after', N_OPPS = Number(arg('opps') ?? 300), PERF_ONLY = process.argv.includes('--perf-only')
const out = arg('out') ?? `e2e-results/w4/admin-mobile-${LABEL}.json`
const log = new ResultLog(out, { suite: 'W4 F38 admin mobil + teljesítmény', label: LABEL, app: cfg.app, opps: N_OPPS })
const W = await connect(cfg, 'w4adm')
let fail = 0
const ok = (c, name, why = '', extra = {}) => { log.add(name, c, why, extra); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + String(why).slice(0, 500)}`); if (!c) fail++ }
const perf = {}
const { chromium } = require('playwright')
const browser = await chromium.launch(cfg.env.VK_CHROMIUM_PATH ? { executablePath: cfg.env.VK_CHROMIUM_PATH } : {})
onWatchdog(async () => { await browser.close().catch(() => {}); await W.cleanup() })

const LONGTASK_INIT = () => {
  window.__lt = []
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push(e.duration) }).observe({ type: 'longtask', buffered: true }) } catch { /* nem támogatott */ }
}
// F28 diagnosztika (a küszöböt NEM módosítja): rögzített JS-munka ideje lassítás nélkül és 4× lassítással – a gazdagép
// sebessége a bizonyítékban (a CDP-lassítás a gazdagéphez relatív; referencia-konténer: lásd F28_WINDOWS_RUNNER_STABILIZATION.md)
async function cpuIndex(page, cdp) {
  const work = () => page.evaluate(() => { const t = performance.now(); let x = 0; for (let i = 0; i < 3e7; i++) x = (x + i * 7) % 1000003; return Math.round(performance.now() - t + (x < 0 ? 1 : 0)) })
  const base = await withTimeout(work(), 60000, 'CPU-index')
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const slow = await withTimeout(work(), 120000, 'CPU-index (4×)')
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  return { cpu_index_ms: base, cpu_index_4x_ms: slow }
}
async function measure(page, url) {
  const cdp = await page.context().newCDPSession(page)
  if (!perf.__cpu) { perf.__cpu = await cpuIndex(page, cdp); console.log(`CPU-INDEX (diagnosztika, nem küszöb): ${JSON.stringify(perf.__cpu)}`) }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const t0 = Date.now()
  const resp = await withTimeout(page.goto(url, { waitUntil: 'load', timeout: 120000 }), 130000, `betöltés: ${url}`)
  const wall = Date.now() - t0
  await page.waitForTimeout(1500)   // a hidratálás utáni long taskok is beérkezzenek
  const m = await withTimeout(page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0]
    const lt = window.__lt ?? []
    return { ttfb_ms: Math.round(nav.responseStart - nav.requestStart), dcl_ms: Math.round(nav.domContentLoadedEventEnd), load_ms: Math.round(nav.loadEventEnd),
      html_kb: Math.round((nav.transferSize || nav.encodedBodySize) / 1024), dom_nodes: document.getElementsByTagName('*').length,
      longtasks: lt.length, longtask_total_ms: Math.round(lt.reduce((s, d) => s + d, 0)), tbt_ms: Math.round(lt.reduce((s, d) => s + Math.max(0, d - 50), 0)),
      rows: document.querySelectorAll('[data-testid^="vk-opp-"]').length }
  }), 30000, 'mérés kiolvasása')
  // fő szál reakcióideje: első moderálási gomb → megerősítő panel
  let click_ms = null
  const btn = page.getByRole('button', { name: /Moderálás|Visszaküldés/ }).first()
  if (await btn.count()) { const a = Date.now(); await btn.click({ timeout: 30000 }); await page.getByRole('button', { name: /Mégse/ }).first().waitFor({ timeout: 30000 }); click_ms = Date.now() - a }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  return { status: resp?.status(), wall_ms: wall, ...m, first_click_ms: click_ms }
}

try {
  const adm = await W.mkAdmin('admin')
  const emp = await W.mkEmployer(adm, 'perf', { activeRole: true })
  caseStart('adat: szintetikus lehetőségek')
  await W.db.query(`insert into vk_opportunities (vk_employer_id, job_role_id, status, title_override_hu, description_hu, application_method, application_email)
    select $1, $2, 'active', 'W4 szintetikus lehetőség ' || g, 'W4 szintetikus terhelési leírás ' || g || ' – ' || repeat('hosszabb tartalom, ', 12), 'EMAIL', $3
    from generate_series(1, $4) g`, [emp.empId, emp.roleId, emp.email, N_OPPS])
  const cnt = Number((await W.db.query(`select count(*) from vk_opportunities where vk_employer_id=$1`, [emp.empId])).rows[0].count)
  ok(cnt === N_OPPS, `adat: ${N_OPPS} szintetikus aktív lehetőség létrejött`, String(cnt))

  const ctx = await browser.newContext({ viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true })
  await ctx.addCookies([W.cookieFor(adm.session)]); await ctx.addInitScript(LONGTASK_INIT)
  const page = await ctx.newPage()
  const errs = []; page.on('pageerror', e => errs.push(e.message.slice(0, 160)))

  for (const [k, path] of [['alap', '/admin/vedett-karrier/lehetosegek'], ['osszes', '/admin/vedett-karrier/lehetosegek?szuro=mind']]) {
    caseStart(`mérés: ${k}`)
    try {
      perf[k] = await measure(page, `${cfg.app}${path}`)
      console.log(`MÉRÉS [${LABEL}] ${path}: ${JSON.stringify(perf[k])}`)
      ok(perf[k].status === 200, `[${LABEL}] ${path}: betölt (375 px, 4× CPU-lassítás)`, JSON.stringify(perf[k]), { perf: perf[k] })
      if (LABEL !== 'before') {
        ok(perf[k].rows <= 25 && perf[k].tbt_ms < 600 && perf[k].dom_nodes < 3000, `[${LABEL}] ${path}: lapozott (≤ 25 tétel), TBT < 600 ms, DOM < 3000 elem`, JSON.stringify(perf[k]))
      }
    } catch (e) { ok(false, `[${LABEL}] mérés ${path}`, e.message) }
  }

  if (!PERF_ONLY) {
    caseStart('lapozás és szűrés')
    await page.goto(`${cfg.app}/admin/vedett-karrier/lehetosegek?szuro=mind`, { waitUntil: 'networkidle' })
    const summary = await page.getByTestId('vk-admin-opps-pager').innerText().catch(() => '')
    const next = page.getByRole('link', { name: /Következő oldal/ })
    ok(/\d+–\d+\. tétel/.test(summary) && await next.count() === 1, 'lapozás: összesítő és „Következő oldal” link', summary)
    await Promise.all([page.waitForURL(/oldal=2/), next.click()])
    const rows2 = await page.locator('[data-testid^="vk-opp-"]').count()
    ok(rows2 > 0 && rows2 <= 25 && /26–/.test(await page.getByTestId('vk-admin-opps-pager').innerText()), 'lapozás: a 2. oldal a 26. tételtől', String(rows2))
    // moderációra vár szűrő: egy lehetőséget zárolunk, a munkáltató újraküldi → csak ez jelenik meg
    const oppId = (await W.db.query(`select id from vk_opportunities where vk_employer_id=$1 order by created_at limit 1`, [emp.empId])).rows[0].id
    const h = await adm.c.rpc('vk_admin_moderation_hold', { p_kind: 'opportunity', p_target: oppId, p_reason: 'W4 szintetikus visszaküldés mobilteszthez.' })
    const rq = await emp.c.rpc('vk_employer_request_moderation_review', { p_kind: 'opportunity', p_target: oppId, p_note: 'Javítottuk (W4).' })
    await page.goto(`${cfg.app}/admin/vedett-karrier/lehetosegek?szuro=varakozo`, { waitUntil: 'networkidle' })
    const rowsW = page.locator('[data-testid^="vk-opp-"]')
    ok(!h.error && !rq.error && await rowsW.count() >= 1 && await page.getByTestId(`vk-opp-${oppId}`).count() === 1 && /Moderációra vár/.test(await page.getByTestId(`vk-opp-${oppId}`).innerText()),
      'szűrő: „moderációra vár” – az újraküldött lehetőség megjelenik, jelölve', `${h.error?.message ?? ''} ${rq.error?.message ?? ''}`)
  }

  // ── minden admin oldal 375 px-en ──
  const pilotId = (await W.db.query(`select id from vk_pilot_programs order by created_at desc limit 1`)).rows[0]?.id
  const pages = ['', '/munkaltatok', '/munkakorok', '/lehetosegek', '/lehetosegek?szuro=mind', '/lehetosegek?szuro=varakozo', '/szakertok', '/referenciaadatok', '/pilotok', '/naplo', ...(pilotId ? [`/pilotok/${pilotId}`] : [])]
  const plain = await browser.newContext({ viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true }); await plain.addCookies([W.cookieFor(adm.session)])
  const p2 = await plain.newPage(); p2.on('pageerror', e => errs.push(e.message.slice(0, 160) + ' @ ' + p2.url()))
  const headerFindings = new Set()
  for (const path of pages) {
    const name = `375 px: /admin/vedett-karrier${path || ''} – nincs túlcsordulás, axe 0 súlyos, érintési célpont ≥ 24 px`
    caseStart(name)
    try {
      const r = await withTimeout(p2.goto(`${cfg.app}/admin/vedett-karrier${path}`, { waitUntil: 'networkidle', timeout: 90000 }), 100000, path)
      const ax = await axeSerious(p2); for (const x of ax.header) headerFindings.add(x)
      const of = await overflowOf(p2), small = await smallTargets(p2)
      ok(r?.status() === 200 && ax.own.length === 0 && of.doc <= 1 && of.elements.length === 0 && small.length === 0, name,
        JSON.stringify({ status: r?.status(), axe: ax.own.slice(0, 4), overflow: of, small: small.slice(0, 6) }))
    } catch (e) { ok(false, name, e.message) }
  }
  ok(errs.length === 0, 'nincs böngészőoldali JavaScript-hiba', JSON.stringify(errs.slice(0, 3)))
  log.meta.perf = perf; log.meta.header_findings = [...headerFindings]
  await ctx.close(); await plain.close()
} catch (e) { ok(false, 'váratlan hiba', e.stack ?? e.message) }
finally {
  await browser.close().catch(() => {})
  await W.cleanup()
}
log.flush(fail ? 'FAIL' : 'PASS')
console.log(`\nW4 F38 ADMIN MOBIL [${LABEL}]: ${fail ? 'FAIL' : 'PASS'} (${log.results.length - fail}/${log.results.length}) · eredmény: ${out}`)
process.exit(fail ? 1 : 0)
