#!/usr/bin/env node
/**
 * F15.3 – helyi böngészős CSP-smoke a SAJÁT, helyben futó Next-szerveren (next start), a Vercel botvédelmének
 * megkerülése nélkül: a production-domainre nem kérünk, csak 127.0.0.1-re.
 *   VK_APP_URL=http://127.0.0.1:3100 [VK_CHROMIUM_PATH=…] node scripts/vk-test-env/csp-local-smoke.mjs
 * Ellenőrzi: CSP-fejléc minden oldalon, nincs 'unsafe-eval', script-src nonce-alapú, nincs futásidejű CSP-sértés
 * (securitypolicyviolation esemény, közös _csp.mjs segéd) és nincs konzolhiba CSP miatt.
 */
import { createRequire } from 'node:module'
import { watchCsp } from '../e2e/_csp.mjs'
const require = createRequire(import.meta.url)
const app = (process.env.VK_APP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '')
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver (a production-domain botvédelmét nem kerüljük meg).'); process.exit(2) }
// A '/' főoldal más modulok (places, categories) sémáját igényli, ami a csak Karrier-sémás helyi stackben nincs → itt nem mérjük.
const PAGES = ['/vedett-karrier', '/vedett-karrier/munkakorcsaladok', '/vedett-karrier/lehetosegek', '/belepes', '/vedett-karrier/szakertoi-validacio']
let fail = 0, n = 0
const ok = (c, name, why = '') => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const { chromium } = require('playwright')
const b = await chromium.launch(process.env.VK_CHROMIUM_PATH ? { executablePath: process.env.VK_CHROMIUM_PATH } : { channel: process.env.E2E_BROWSER_CHANNEL || undefined })
const ctx = await b.newContext(); const violations = []; await watchCsp(ctx, violations)
const consoleErr = []
for (const path of PAGES) {
  const page = await ctx.newPage()
  page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|CSP/i.test(m.text())) consoleErr.push(`${path}: ${m.text().slice(0, 160)}`) })
  let resp = await page.goto(app + path, { waitUntil: 'networkidle', timeout: 60000 })
  // a middleware percenkénti IP-korlátja (pl. /belepes: 20/perc) egy közvetlenül előtte futó, sok bejelentkezést végző csomag után
  // 429-et adhat – ez nem CSP-eredmény: a Retry-After szerint (legfeljebb 65 mp) várunk, és EGYSZER újratöltjük; az ellenőrzés változatlan
  if (resp.status() === 429) {
    const wait = Math.min(65, Math.max(1, Number((await resp.allHeaders())['retry-after']) || 60))
    console.log(`INFO: ${path} – HTTP 429 (sebességkorlát), ${wait} mp várakozás után egyszeri újratöltés`)
    await page.waitForTimeout(wait * 1000)
    resp = await page.goto(app + path, { waitUntil: 'networkidle', timeout: 60000 })
  }
  const final = new URL(page.url()).pathname
  const csp = (await resp.allHeaders())['content-security-policy'] ?? ''
  const scriptSrc = (csp.match(/script-src([^;]*)/) ?? [])[1] ?? ''
  ok(resp.status() < 400, `${path} → ${final}: HTTP ${resp.status()}`)
  ok(csp.length > 0, `${path}: CSP-fejléc jelen`)
  ok(!/unsafe-eval/.test(csp), `${path}: nincs 'unsafe-eval'`, scriptSrc)
  ok(/'nonce-[A-Za-z0-9+/=_-]{16,}'|'strict-dynamic'/.test(scriptSrc), `${path}: script-src nonce/strict-dynamic alapú`, scriptSrc.slice(0, 120))
  await page.close()
}
await b.close()
ok(violations.length === 0, `futásidejű CSP-sértés nincs (${violations.length})`, violations.slice(0, 3).join(' | '))
ok(consoleErr.length === 0, `CSP-konzolhiba nincs (${consoleErr.length})`, consoleErr.slice(0, 3).join(' | '))
console.log(`\nHELYI CSP-SMOKE: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n}) – LOCAL next start, nem production`)
process.exit(fail ? 1 : 0)
