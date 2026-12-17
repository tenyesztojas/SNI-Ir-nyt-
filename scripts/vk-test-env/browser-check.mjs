#!/usr/bin/env node
// Böngésző-indíthatósági próba az E2E előtt (időkorláttal hívja a run-e2e-windows.ps1).
// E2E_BROWSER_CHANNEL=msedge → a rendszerre telepített, automatikusan frissülő Microsoft Edge (letöltés nincs);
// üres → a Playwright saját Chromiuma (PLAYWRIGHT_BROWSERS_PATH). Csak about:blank-et nyit, hálózatot nem használ.
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const pwVersion = require('playwright/package.json').version
const channel = process.env.E2E_BROWSER_CHANNEL || undefined
const t = setTimeout(() => { console.error('IDŐTÚLLÉPÉS: a böngésző 90 mp alatt nem indult'); process.exit(124) }, 90e3)
try {
  const b = await chromium.launch({ channel })
  const p = await b.newPage(); await p.goto('about:blank')
  console.log(`PASS: ${channel ?? 'playwright-chromium'} ${b.version()} · playwright ${pwVersion}`)
  await b.close(); clearTimeout(t); process.exit(0)
} catch (e) { console.error(`FAIL: ${String(e?.message ?? e).split('\n')[0]}`); process.exit(1) }
