#!/usr/bin/env node
/**
 * F12 – munkáltatói adatminőség-panel (QualityPanel) valódi renderelése 3 szintetikus munkahelyre + axe (WCAG 2.1 A/AA).
 *   VK_CHROMIUM_PATH=… node --import ./scripts/vk-test-env/render/register.mjs scripts/vk-test-env/render/employer-quality-render-test.mjs
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const React = await import('react'); const { renderToStaticMarkup } = await import('react-dom/server')
const { default: QualityPanel } = await import('../../../components/vedett-karrier/employer/wizard/QualityPanel.tsx')
const { VKMM_SUB_DIMENSIONS, VKMM_DIMENSIONS } = await import('../../../lib/vedett-karrier/seed/vkmm-seed.ts')
const { SYNTHETIC_WORKPLACES, envRowsFor } = await import('../../../__tests__/vedett-karrier/fixtures/synthetic-workplaces.ts')
let fail = 0, n = 0
const ok = (c, name, why = '') => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const SUBS = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)
const pages = []
for (const key of ['iroda-csendes', 'konyha', 'ures']) {
  const w = SYNTHETIC_WORKPLACES.find(x => x.key === key)
  const html = renderToStaticMarkup(React.createElement(QualityPanel, { envValues: envRowsFor(w), subs: SUBS, dimensions: VKMM_DIMENSIONS }))
  const text = html.replace(/<[^>]+>/g, ' ')
  ok(!/%|pontszám|rangsor|autizmusbarát|neurodivergens/i.test(text), `${key}: nincs százalék, pontszám, rangsor vagy címke`)
  ok(!text.includes('BELSO-'), `${key}: belső munkáltatói megjegyzés nem jelenik meg`)
  ok((html.match(/<svg[^>]*>/g) ?? []).every(s => /aria-hidden="true"/.test(s)), `${key}: piktogramok dekoratívak`)
  pages.push([key, html, text])
}
ok(pages[0][2].includes('Részletes leírás') && !pages[0][2].includes('Javaslatok'), 'teljes leírás: „Részletes leírás”, nincs javaslat')
ok(pages[2][2].includes('Hiányos leírás') && pages[2][2].includes('Egy-két válasz is sokat segít'), 'üres leírás: „Hiányos leírás” + területenkénti javaslat')
const { chromium } = require('playwright')
const b = await chromium.launch(process.env.VK_CHROMIUM_PATH ? { executablePath: process.env.VK_CHROMIUM_PATH } : { channel: process.env.E2E_BROWSER_CHANNEL || undefined })
for (const [key, html] of pages) {
  const page = await b.newPage()
  await page.setContent(`<!doctype html><html lang="hu"><head><meta charset="utf-8"><title>Teszt</title></head><body><main>${html}</main></body></html>`)
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
  const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })).violations.map(x => ({ id: x.id, impact: x.impact })))
  ok(!v.some(x => x.impact === 'serious' || x.impact === 'critical'), `${key}: axe serious/critical nincs ${JSON.stringify(v)}`)
  await page.close()
}
await b.close()
console.log(`\nF12 ADATMINŐSÉG-PANEL RENDER + AXE: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})`)
process.exit(fail ? 1 : 0)
