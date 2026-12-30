#!/usr/bin/env node
/**
 * Védett Karrier – F40 akadálymentességi söprés (WCAG 2.2 AA automatizálható része) a helyi szerveren.
 *
 * Oldalak: nyilvános, álláskeresői, munkáltatói, admin (szintetikus fiókokkal). Nézetek: 320/375/390/768/1024/1440 px és
 * 200%-os nagyítás (1440 px-es ablak, deviceScaleFactor 2 → 720 CSS px).
 * Kötelező (FAIL): axe 0 serious/critical (wcag2a/2aa/21a/21aa/22aa) a Karrier-tartalomban; nincs vízszintes túlcsordulás.
 * Jelentett, kézi megítélést igénylő (nem FAIL): 24×24 px alatti interaktív célpontok (2.5.8 – a térköz-kivételt a gép nem
 * ítéli meg), a közös fejléc találatai (nem Karrier-komponens). Teljes WCAG-megfelelőséget ez a teszt NEM igazol.
 *   VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3205 node scripts/vk-test-env/a11y-sweep-f40.mjs [--out=…] [--quick]
 */
import { createRequire } from 'node:module'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { makeFixtures } from './discovery-fixtures.mjs'
import { withTimeout, caseStart, onWatchdog, ResultLog } from './_watchdog.mjs'
const require = createRequire(import.meta.url)
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.VK_APP_URL ?? 'http://127.0.0.1:3205').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6) ?? 'e2e-results/f40-a11y/results.json'
const QUICK = process.argv.includes('--quick')
const log = new ResultLog(out, { suite: 'F40 a11y sweep', app, scope: 'WCAG 2.2 AA – automatizálható rész; kézi ellenőrzés külön' })

export const VIEWPORTS = [
  ['320', { width: 320, height: 720 }], ['375', { width: 375, height: 812 }], ['390', { width: 390, height: 844 }],
  ['768', { width: 768, height: 1024 }], ['1024', { width: 1024, height: 768 }], ['1440', { width: 1440, height: 900 }],
  ['zoom200', { width: 720, height: 450 }, 2],
]
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const tag = `f40-${Date.now().toString(36)}`
const fx = makeFixtures({ api, anonKey, svc, db, tag, createClient })
let fail = 0, n = 0
const findings = new Map()
const note = (k, v) => { if (!findings.has(k)) findings.set(k, new Set()); findings.get(k).add(v) }
const ok = (c, name, why = '') => { n++; log.add(name, c, why); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const cookieFor = s => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })

async function audit(page) {
  await withTimeout(page.addScriptTag({ path: (env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js')) }), 30000, 'axe betöltése')
  return withTimeout(page.evaluate(async tags => {
    const own = [], header = []
    for (const v of (await window.axe.run(document, { runOnly: tags })).violations.filter(x => x.impact === 'serious' || x.impact === 'critical'))
      for (const nd of v.nodes) { const el = document.querySelector(nd.target[0]); (el?.closest('header') && !el.closest('main') ? header : own).push(`${v.id}: ${nd.html.slice(0, 100)}`) }
    const de = document.documentElement, overflow = de.scrollWidth - de.clientWidth
    // 2.5.8 közelítés: látható interaktív elem < 24×24 CSS px; a folyószövegbeli (inline) hivatkozás kivétel
    const small = []
    for (const el of document.querySelectorAll('main a[href], main button, main input:not([type=hidden]), main select, main textarea, main [role=button], main summary')) {
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el)
      if (!r.width || !r.height || cs.visibility === 'hidden') continue
      if (el.tagName === 'A' && cs.display === 'inline' && (el.parentElement?.textContent?.trim().length ?? 0) > (el.textContent?.trim().length ?? 0) + 3) continue
      if ((el.type === 'checkbox' || el.type === 'radio') && el.closest('label')) continue   // a címke a célpont
      if (r.width < 24 || r.height < 24) small.push(`${el.tagName.toLowerCase()} ${Math.round(r.width)}×${Math.round(r.height)} „${(el.textContent || el.getAttribute('aria-label') || el.name || '').trim().slice(0, 40)}”`)
    }
    return { own, header, overflow, small, mains: document.querySelectorAll('main').length }
  }, AXE_TAGS), 60000, 'axe-vizsgálat')
}

const { chromium } = require('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : {})
onWatchdog(async () => { log.meta.findings = Object.fromEntries([...findings].map(([k, v]) => [k, [...v]])); log.flush('WATCHDOG') })
try {
  const adm = await fx.adminUser()
  const { emp, opps } = await fx.employerWithOpportunities(adm)
  const seeker = await fx.seeker('seeker')
  const opp = Object.values(opps)[0]
  const slug = (await db.query(`select slug from vk_job_families where slug is not null order by slug limit 1`).catch(() => ({ rows: [] }))).rows[0]?.slug
  const pages = [
    ['nyilvános', null, ['/vedett-karrier', '/vedett-karrier/lehetosegek', `/vedett-karrier/lehetosegek/${opp.oppId}`, '/vedett-karrier/munkakorcsaladok', ...(slug ? [`/vedett-karrier/munkakorcsaladok/${slug}`] : [])]],
    ['álláskereső', seeker, ['/vedett-karrier/munkaprofil', '/vedett-karrier/kepessegek', '/vedett-karrier/karrieriranytu', '/vedett-karrier/karrieriranytu/fejlodesi-terv',
      '/vedett-karrier/karrieriranytu/mentett-lehetosegek', '/vedett-karrier/preferencialap', `/vedett-karrier/kompatibilitas/${opp.roleId}`, '/vedett-karrier/hozzajarulas']],
    ['munkáltató', emp, ['/vedett-karrier/munkaltato', '/vedett-karrier/munkaltato/profil', '/vedett-karrier/munkaltato/munkakorok/new', `/vedett-karrier/munkaltato/lehetosegek/new?jobRoleId=${opp.roleId}`, `/vedett-karrier/munkaltato/munkakorok/${opp.roleId}`]],
    ['admin', adm, ['/admin/vedett-karrier', '/admin/vedett-karrier/munkaltatok', '/admin/vedett-karrier/munkakorok', '/admin/vedett-karrier/lehetosegek',
      '/admin/vedett-karrier/szakertok', '/admin/vedett-karrier/referenciaadatok', '/admin/vedett-karrier/pilotok', '/admin/vedett-karrier/naplo']],
  ]
  for (const [vpName, viewport, dsf] of (QUICK ? VIEWPORTS.filter(v => ['320', 'zoom200'].includes(v[0])) : VIEWPORTS)) {
    for (const [role, user, paths] of pages) {
      const ctx = await browser.newContext({ viewport, deviceScaleFactor: dsf ?? 1, locale: 'hu-HU' })
      ctx.setDefaultTimeout(30000); ctx.setDefaultNavigationTimeout(45000)
      if (user) await ctx.addCookies([cookieFor(user.session)])
      const page = await ctx.newPage()
      for (const path of paths) {
        const label = `[${vpName}] ${role} ${path.replace(/[0-9a-f-]{36}/, ':id')}`; caseStart(label)
        try {
          const r = await page.goto(app + path, { waitUntil: 'networkidle' })
          const a = await audit(page)
          a.header.forEach(h => note('közös fejléc (nem Karrier-komponens)', h))
          a.small.forEach(s => note(`2.5.8 célméret < 24 px – kézi megítélés (${role})`, `${path.replace(/[0-9a-f-]{36}/, ':id')}: ${s}`))
          const okPage = r?.status() === 200 && a.own.length === 0 && a.overflow <= 1 && a.mains === 1
          ok(okPage, label, `status ${r?.status()} axe ${a.own.slice(0, 4).join(' | ')} overflow ${a.overflow} main ${a.mains}`)
          if (!okPage) await withTimeout(page.screenshot({ path: `e2e-results/f40-a11y/fail-${label.replace(/[^\w-]+/g, '_').slice(0, 90)}.png` }), 10000, 'képernyőkép').catch(() => {})
        } catch (e) { ok(false, label, e.message) }
      }
      await ctx.close()
    }
  }
} catch (e) {
  ok(false, 'váratlan hiba', e.stack ?? e.message)
} finally {
  await fx.cleanup().catch(() => {})
  await withTimeout(browser.close(), 20000, 'böngésző').catch(() => {}); await withTimeout(db.end(), 10000, 'db').catch(() => {})
}
log.meta.findings = Object.fromEntries([...findings].map(([k, v]) => [k, [...v]]))
log.flush(fail ? 'FAIL' : 'PASS')
for (const [k, v] of findings) console.log(`MEGÁLLAPÍTÁS  ${k}: ${v.size} db${v.size ? ' – pl. ' + [...v][0] : ''}`)
console.log(`\nF40 AKADÁLYMENTESSÉGI SÖPRÉS: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n}) · automatizált rész; a teljes WCAG 2.2 AA megfelelés kézi ellenőrzést igényel`)
process.exit(fail ? 1 : 0)
