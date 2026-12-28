#!/usr/bin/env node
/**
 * UAT előtti automatikus füstpróba: minden szintetikus UAT-szerepkör bejelentkezik (valódi böngésző, valódi süti), és a
 * szerepköréhez tartozó kulcsoldalak hibamentesen betöltődnek – hogy a tulajdonos ne technikai hibát teszteljen.
 *   VK_TEST_TARGET=local VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… E2E_BASE_URL=http://localhost:31xx \
 *     node scripts/vk-test-env/uat-smoke.mjs [--accounts=.vk-test-env/uat-accounts.local.md]
 * Ellenőrzés oldalanként: HTTP < 400, nem irányít a belépésre, nincs oldalhiba (pageerror) és nincs hibaoldal-szöveg.
 * Kilépés: 0 PASS, 1 FAIL, 2 megtagadva. Jelszót nem ír ki.
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
const require = createRequire(import.meta.url)
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), app = need(env, 'E2E_BASE_URL').replace(/\/$/, '')
try { assertKarrierTestTarget({ env, urls: [api] }) } catch (e) { console.error(`MEGTAGADVA: ${e.message}`); process.exit(2) }
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const file = process.argv.find((a) => a.startsWith('--accounts='))?.slice(11) ?? '.vk-test-env/uat-accounts.local.md'
const acc = Object.fromEntries(readFileSync(file, 'utf8').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((c) => /@uat\.invalid$/.test(c[2] ?? '')).map((c) => [c[2].split('@')[0], c[3]]))

const { createClient } = await import('@supabase/supabase-js')
const { chromium } = require('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : { channel: env.E2E_BROWSER_CHANNEL || undefined })
const cookieFor = (s) => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })
const PLAN = {
  'uat-uj-felhasznalo': ['/vedett-karrier', '/vedett-karrier/hozzajarulas'],
  'uat-kitoltott': ['/vedett-karrier', '/vedett-karrier/munkaprofil', '/vedett-karrier/karrieriranytu', '/vedett-karrier/lehetosegek', '/vedett-karrier/preferencialap',
    '/vedett-karrier/karrieriranytu/fejlodesi-terv', '/vedett-karrier/karrieriranytu/mentett-lehetosegek', '/vedett-karrier/kepessegek', '/vedett-karrier/pilot'],
  'uat-munkaltato': ['/vedett-karrier/munkaltato'],
  'uat-szakerto': ['/vedett-karrier/szakertoi-validacio'],
  'uat-admin': ['/admin/vedett-karrier', '/admin/vedett-karrier/munkaltatok', '/admin/vedett-karrier/munkakorok', '/admin/vedett-karrier/lehetosegek',
    '/admin/vedett-karrier/szakertok', '/admin/vedett-karrier/referenciaadatok', '/admin/vedett-karrier/pilotok', '/admin/vedett-karrier/naplo'],
}
let fail = 0, n = 0
try {
  for (const [label, paths] of Object.entries(PLAN)) {
    if (!acc[label]) { n++; fail++; console.log(`FAIL  ${label}: nincs a fióklistában`); continue }
    const c = createClient(api, anonKey, { auth: { persistSession: false } })
    const si = await c.auth.signInWithPassword({ email: `${label}@uat.invalid`, password: acc[label] })
    if (si.error) { n++; fail++; console.log(`FAIL  ${label}: bejelentkezés – ${si.error.message}`); continue }
    const ctx = await browser.newContext(); await ctx.addCookies([cookieFor(si.data.session)])
    const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(e.message))
    for (const p of paths) {
      n++; errs.length = 0
      const r = await page.goto(app + p, { waitUntil: 'networkidle', timeout: 90000 }).catch((e) => ({ status: () => 0, err: e.message }))
      const url = page.url(), body = await page.locator('body').innerText().catch(() => '')
      const why = r.status() === 0 ? `betöltés: ${r.err}` : r.status() >= 400 ? `HTTP ${r.status()}` : /\/belepes(\?|$)/.test(new URL(url).pathname + new URL(url).search) && p !== '/belepes' ? 'belépésre irányított'
        : errs.length ? `oldalhiba: ${errs[0].slice(0, 120)}` : /Application error|Unhandled Runtime Error|Hiba történt az oldal betöltésekor/i.test(body) ? 'hibaoldal' : ''
      if (why) fail++
      console.log(`${why ? 'FAIL' : 'PASS'}  ${label} ${p}${why ? ' – ' + why : ''}`)
    }
    await ctx.close()
  }
} finally { await browser.close() }
console.log(`UAT-FÜSTPRÓBA: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})`)
process.exit(fail ? 1 : 0)
