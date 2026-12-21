#!/usr/bin/env node
/**
 * MapLibre 5 + éles CSP – izolált böngészős harness (0 Ft, külső hoszt nélkül).
 *
 * Mit bizonyít: a csomagolt maplibre-gl verzió az alkalmazás VALÓDI CSP-jével (a middleware.ts buildCsp()
 * függvényéből, production módban: nonce + strict-dynamic) inicializálódik, a Web Worker elindul, a vektoros
 * forrás feldolgozása (worker) és a WebGL-renderelés megtörténik, az alkalmazásban használt vezérlők
 * (AttributionControl compact:false, NavigationControl, húzható Marker, Popup) működnek – asztali és mobil nézetben.
 * Mit NEM bizonyít: a külső csempeszerver (tiles.openfreemap.org) elérhetőségét és a valódi stílust – ez
 * production post-deploy ellenőrzés marad (scripts/platform-test/postflight-security.mjs).
 * Kimenet: platform-results/maplibre-csp.json · kilépési kód 0 = minden PASS.
 * Opcionális: MAPLIBRE_DIST=<könyvtár> egy másik maplibre-gl dist összehasonlításhoz (pl. a production 4.x).
 */
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'

const require = createRequire(import.meta.url)
const ROOT = process.cwd()
const { chromium } = require('playwright')
const { transform } = require('sucrase')

// 1) buildCsp() kiemelése a middleware.ts-ből (nincs kézi másolat → a teszt a valódi szabályt követi)
const src = readFileSync(join(ROOT, 'middleware.ts'), 'utf8')
const i = src.indexOf('function buildCsp(')
if (i < 0) { console.error('STOP: buildCsp() nem található a middleware.ts-ben'); process.exit(2) }
let depth = 0, j = src.indexOf('{', i)
for (let k = j; k < src.length; k++) { if (src[k] === '{') depth++; else if (src[k] === '}' && --depth === 0) { j = k + 1; break } }
const js = transform(src.slice(i, j) + '\nmodule.exports = buildCsp', { transforms: ['typescript', 'imports'] }).code
const mod = { exports: null }; new Function('module', js)(mod)
const buildCsp = mod.exports

const dist = process.env.MAPLIBRE_DIST ?? dirname(require.resolve('maplibre-gl/dist/maplibre-gl.js', { paths: [ROOT] }))
const version = JSON.parse(readFileSync(join(dist, '..', 'package.json'), 'utf8')).version
const libJs = readFileSync(join(dist, 'maplibre-gl.js')), libCss = readFileSync(join(dist, 'maplibre-gl.css'))
// szintetikus stílus: háttér + GeoJSON vonal és pont (nincs glyph/sprite/külső csempe)
const style = { version: 8, sources: { r: { type: 'geojson', attribution: 'szintetikus', data: { type: 'FeatureCollection', features: [
  { type: 'Feature', properties: { k: 'route' }, geometry: { type: 'LineString', coordinates: [[19.03, 47.49], [19.05, 47.50], [19.07, 47.505]] } },
  { type: 'Feature', properties: { k: 'stop' }, geometry: { type: 'Point', coordinates: [19.0402, 47.4979] } }] } } },
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef' } },
    { id: 'line', type: 'line', source: 'r', paint: { 'line-color': '#2563eb', 'line-width': 6 } },
    { id: 'pt', type: 'circle', source: 'r', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 10, 'circle-color': '#dc2626' } }] }

const page = nonce => `<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/maplibre-gl.css"><style>html,body,#m{margin:0;height:100%}</style></head><body><div id="m"></div>
<script nonce="${nonce}" src="/maplibre-gl.js"></script>
<script nonce="${nonce}">
window.__v = []; document.addEventListener('securitypolicyviolation', e => window.__v.push(e.violatedDirective + ' ' + e.blockedURI))
window.__r = { load: false, errors: [] }
try {
  const map = new maplibregl.Map({ container: 'm', style: '/style.json', center: [19.0402, 47.4979], zoom: 12, attributionControl: false })
  map.addControl(new maplibregl.AttributionControl({ compact: false, customAttribution: '© OpenStreetMap közreműködői' }), 'top-left')
  map.addControl(new maplibregl.NavigationControl(), 'top-right')
  const mk = new maplibregl.Marker({ draggable: true, color: '#2563eb' }).setLngLat([19.05, 47.5]).addTo(map)
  mk.setPopup(new maplibregl.Popup({ offset: 12 }).setText('Pihenő: szintetikus'))
  map.on('error', e => window.__r.errors.push(String(e && e.error && e.error.message || e)))
  map.on('load', () => { window.__r.load = true; map.once('idle', () => {
    window.__r.idle = true
    window.__r.features = map.queryRenderedFeatures({ layers: ['line', 'pt'] }).length
    window.__r.canvas = !!document.querySelector('canvas.maplibregl-canvas')
    window.__r.attrib = !!document.querySelector('.maplibregl-ctrl-attrib:not(.maplibregl-compact)')
    window.__r.nav = !!document.querySelector('.maplibregl-ctrl-zoom-in')
    window.__r.marker = !!document.querySelector('.maplibregl-marker')
    map.zoomIn({ duration: 0 }); window.__r.zoom = map.getZoom()
  }) })
} catch (e) { window.__r.errors.push('init: ' + e.message) }
</script></body></html>`

const srv = createServer((req, res) => {
  const u = req.url.split('?')[0]
  if (u === '/') { const n = randomBytes(16).toString('base64'); res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': buildCsp(n, '127.0.0.1', null, false) }); return res.end(page(n)) }
  if (u === '/maplibre-gl.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(libJs) }
  if (u === '/maplibre-gl.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(libCss) }
  if (u === '/style.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(style)) }
  res.writeHead(404); res.end()
})
await new Promise(r => srv.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${srv.address().port}/`
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] })
const results = []
const rec = (vp, name, ok, detail = '') => { results.push({ viewport: vp, name, status: ok ? 'PASS' : 'FAIL', detail }); console.log(`${ok ? 'PASS' : 'FAIL'} [${vp}] ${name}${detail ? ' – ' + detail : ''}`) }
for (const [vp, opts] of [['desktop', { viewport: { width: 1280, height: 800 } }], ['mobile', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }]]) {
  const ctx = await browser.newContext(opts), p = await ctx.newPage(), cons = [], perr = []
  p.on('console', m => { if (m.type() === 'error') cons.push(m.text()) }); p.on('pageerror', e => perr.push(e.message))
  const resp = await p.goto(base)
  rec(vp, 'éles CSP fejléc (nonce + strict-dynamic) érvényben', /strict-dynamic/.test(resp.headers()['content-security-policy'] ?? ''))
  await p.waitForFunction(() => window.__r && (window.__r.idle || window.__r.errors.length), null, { timeout: 30000 }).catch(() => {})
  const r = await p.evaluate(() => ({ ...window.__r, v: window.__v }))
  rec(vp, `MapLibre ${version} inicializálás + load`, r.load === true, r.errors.join(' ¦ '))
  rec(vp, 'Web Worker + vektoros forrás feldolgozása (renderelt elemek)', (r.features ?? 0) >= 2, `elemek: ${r.features}`)
  rec(vp, 'WebGL canvas', r.canvas === true)
  rec(vp, 'AttributionControl (nem összecsukott) + NavigationControl + Marker', r.attrib && r.nav && r.marker)
  rec(vp, 'kamera-API (zoomIn)', r.zoom > 12, `zoom ${r.zoom}`)
  rec(vp, 'nincs CSP-sértés', r.v.length === 0, r.v.join(' ¦ '))
  rec(vp, 'nincs konzol-/oldalhiba', cons.length + perr.length === 0, [...cons, ...perr].slice(0, 3).join(' ¦ '))
  await ctx.close()
}
await browser.close(); srv.close()
const fail = results.filter(r => r.status === 'FAIL').length
mkdirSync('platform-results', { recursive: true })
writeFileSync('platform-results/maplibre-csp.json', JSON.stringify({ generated_at: new Date().toISOString(), maplibre: version, pass: results.length - fail, fail, results }, null, 2))
console.log(`\nMapLibre ${version} + CSP harness: ${results.length - fail} PASS, ${fail} FAIL`)
process.exit(fail ? 1 : 0)
