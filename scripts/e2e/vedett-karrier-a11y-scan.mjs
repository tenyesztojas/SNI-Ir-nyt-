#!/usr/bin/env node
/**
 * Védett Karrier – automatikus akadálymentességi mérés (axe-core, WCAG 2.0/2.1 A+AA) a HELYI szerveren, szintetikus fiókokkal.
 *   E2E_BASE_URL=http://localhost:3000 VK_TEST_TARGET=local node scripts/e2e/vedett-karrier-a11y-scan.mjs
 * Előfeltétel: npm i --no-save axe-core@4 playwright (a projekt függőségei nem változnak).
 * Kimenet: e2e-results/a11y/results.json. Kilépési kód: 1, ha bármely oldalon „serious” vagy „critical” szabálysértés van.
 * Az automatikus mérés a kézi (képernyőolvasós, kognitív) ellenőrzést nem helyettesíti.
 */
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const env = process.env
if (env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const BASE = (env.E2E_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '')
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const AXE = require.resolve('axe-core/axe.min.js')
const creds = JSON.parse(readFileSync('.vk-test-env/credentials.local.json', 'utf8'))

const PAGES = {
  anon: ['/vedett-karrier', '/vedett-karrier/munkakorcsaladok', '/vedett-karrier/lehetosegek', '/belepes', '/vedett-karrier/vedettmunka-megszunt'],
  RLS: ['/vedett-karrier/hozzajarulas', '/vedett-karrier/munkaprofil', '/vedett-karrier/kepessegek', '/vedett-karrier/karrieriranytu', '/vedett-karrier/preferencialap'],
  EMPLOYER2: ['/vedett-karrier/munkaltato', '/vedett-karrier/munkaltato/munkakorok/new'],
}

async function login(page, who) {
  await page.goto(`${BASE}/belepes?next=%2Fvedett-karrier`)
  const pw = page.locator('input[name="password"]').first()
  await page.waitForLoadState('networkidle').catch(() => {})
  if (!(await pw.isVisible().catch(() => false))) { await page.getByRole('button', { name: /Belépés e-maillel/ }).click(); await pw.waitFor({ state: 'visible' }) }
  const form = page.locator('form').filter({ has: pw }).first()
  await form.locator('input[name="email"]').fill(creds[`E2E_${who}_EMAIL`])
  await form.locator('input[name="password"]').fill(creds[`E2E_${who}_PASSWORD`])
  await form.getByRole('button', { name: /^Belépés$/ }).click()
  await page.waitForURL(u => !u.pathname.startsWith('/belepes'), { timeout: 60000 })
}

async function giveConsent(page) {
  const cb = page.locator('input[name="terms_18"]')
  if (await cb.isVisible().catch(() => false)) { await cb.check(); await page.getByRole('button', { name: /^Tovább$/ }).click(); await page.locator('input[name="personalization"]').waitFor() }
  const pc = page.locator('input[name="personalization"]')
  if (await pc.isVisible().catch(() => false)) { await pc.check(); await page.getByRole('button', { name: /Hozzájárulok/ }).click(); await page.waitForLoadState('networkidle').catch(() => {}) }
}

const browser = await chromium.launch(env.E2E_BROWSER_CHANNEL ? { channel: env.E2E_BROWSER_CHANNEL } : {})
const out = []
for (const vp of ['desktop', 'mobile']) {
  for (const [who, paths] of Object.entries(PAGES)) {
    const ctx = await browser.newContext(vp === 'mobile' ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'hu-HU' } : { viewport: { width: 1366, height: 900 }, locale: 'hu-HU' })
    await ctx.addInitScript(() => { try { localStorage.setItem('pwa-banner-dismissed', String(Date.now())) } catch {} })
    ctx.setDefaultTimeout(60000)
    const page = await ctx.newPage()
    try { if (who !== 'anon') await login(page, who) } catch (e) { out.push({ vp, who, path: '(belépés)', error: String(e.message).slice(0, 200) }); await ctx.close(); continue }
    for (const path of paths) {
      try {
        const r = await page.goto(BASE + path, { waitUntil: 'networkidle' })
        await page.addScriptTag({ path: AXE })
        const res = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })).violations
          .map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map(n => ({ target: n.target.join(' '), summary: (n.failureSummary || '').slice(0, 300) })), count: v.nodes.length })))
        const final = new URL(page.url()).pathname
        out.push({ vp, who, path, final, status: r?.status() ?? null, violations: res })
        if (final !== path.split('?')[0]) console.log(`  (átirányítva: ${final} – a cél oldala ezzel a fiókkal nem mérhető)`)
        // a hozzájárulási oldal mérése után a szintetikus fiók hozzájárul (mint a Karrieriránytű E2E), hogy a személyes oldalak mérhetők legyenek
        if (path === '/vedett-karrier/hozzajarulas') await giveConsent(page)
        const bad = res.filter(v => v.impact === 'serious' || v.impact === 'critical')
        console.log(`${bad.length ? 'FAIL' : 'PASS'} ${vp} ${who} ${path}${bad.length ? ' – ' + bad.map(v => `${v.id}(${v.count})`).join(', ') : ''}${res.length - bad.length ? ` · kisebb: ${res.length - bad.length}` : ''}`)
      } catch (e) { out.push({ vp, who, path, error: String(e.message).slice(0, 200) }); console.log(`ERROR ${vp} ${who} ${path}: ${String(e.message).slice(0, 120)}`) }
    }
    // állapot-visszaállítás: a hozzájárulás visszavonása (a Karrieriránytű E2E hozzájárulás nélküli kiinduló állapotot vár)
    if (who === 'RLS') {
      try {
        await page.goto(`${BASE}/vedett-karrier/hozzajarulas`)
        const w = page.getByRole('button', { name: /visszavonása/ })
        if (await w.isVisible().catch(() => false)) { await w.click(); await page.waitForURL(/visszavonva=1/).catch(() => {}) }
      } catch (e) { console.log(`FIGYELEM: a hozzájárulás visszavonása nem sikerült (${vp}): ${String(e.message).slice(0, 100)}`) }
    }
    await ctx.close()
  }
}
await browser.close()
mkdirSync('e2e-results/a11y', { recursive: true })
writeFileSync('e2e-results/a11y/results.json', JSON.stringify(out, null, 2))
const fails = out.filter(o => o.error || (o.violations ?? []).some(v => v.impact === 'serious' || v.impact === 'critical'))
console.log(`\nAkadálymentesség (axe, WCAG 2.1 AA, automatikus): ${out.length - fails.length}/${out.length} oldal serious/critical nélkül`)
process.exit(fails.length ? 1 : 0)
