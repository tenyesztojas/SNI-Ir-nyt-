#!/usr/bin/env node
/**
 * Önálló platformbiztonsági release – production POSTFLIGHT (csak olvas, 0 Ft).
 *   node scripts/platform-test/postflight-security.mjs --base https://vedettsarok.hu [--no-browser]
 * Nem jelentkezik be, nem ír adatot, nem kér jelszót/kulcsot. Kimenet: platform-results/postflight-<időbélyeg>.json
 * Proxy mögött (pl. vállalati hálózat): NODE_USE_ENV_PROXY=1 (Node 22.21+/24) a Node-oldali lekérésekhez.
 * Kilépési kód: 0 = minden PASS · 1 = ROLLBACK-FELTÉTEL (kritikus FAIL) · 3 = csak nem kritikus FAIL vagy NOT_RUN.
 * Fedi a helyben BLOCKED tételeket: térképstílus/csempe a CSP alatt, OAuth-indítás a valódi Google felé (a Google
 * bejelentkező oldalig, fiók nélkül), valamint a fő útvonalak, biztonsági fejlécek és a kliensoldali hibák.
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
const arg = n => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined }
let BASE = (arg('base') ?? process.env.POSTFLIGHT_BASE_URL ?? '').replace(/\/$/, '')
if (!/^https:\/\/[a-z0-9.-]+$/i.test(BASE)) { console.error('STOP: adj meg --base https://<production-domain> értéket'); process.exit(2) }
// kanonikus hoszt (pl. vedettsarok.hu → 308 → www.vedettsarok.hu): csak azonos regisztrált domainen belüli átirányítást követünk
try {
  const r0 = await fetch(`${BASE}/`, { redirect: 'manual', signal: AbortSignal.timeout(20000) }), loc = r0.headers.get('location')
  if (r0.status >= 300 && r0.status < 400 && loc) { const u = new URL(loc, BASE); const root = h => h.split('.').slice(-2).join('.')
    if (u.protocol === 'https:' && root(u.hostname) === root(new URL(BASE).hostname)) { console.log(`kanonikus hoszt: ${u.origin} (${r0.status})`); BASE = u.origin } }
} catch { /* a lenti ellenőrzések jelzik */ }
const results = []
const rec = (name, status, critical, detail = '') => { results.push({ name, status, critical, detail }); console.log(`${status.padEnd(7)} ${critical ? '[kritikus] ' : ''}${name}${detail ? ' – ' + detail : ''}`) }
const get = (u, o = {}) => fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'vk-postflight/1 (read-only)' }, ...o })
async function check(name, critical, fn) { try { const r = await fn(); rec(name, r === true ? 'PASS' : 'FAIL', critical, r === true ? '' : String(r)) } catch (e) { rec(name, 'FAIL', critical, e.message) } }

let csp = '', mapHost = null, sbHost = null
await check('főoldal 200 + biztonsági fejlécek (CSP nonce+strict-dynamic, XFO, nosniff)', true, async () => {
  const r = await get(`${BASE}/`); csp = r.headers.get('content-security-policy') ?? ''
  mapHost = (csp.match(/https:\/\/(tiles\.[a-z0-9.-]+)/) ?? [])[1] ?? null
  sbHost = (csp.match(/https:\/\/([a-z0-9]+\.supabase\.co)/) ?? [])[1] ?? null
  return (r.status === 200 && /'nonce-[^']+'/.test(csp) && /strict-dynamic/.test(csp) && /frame-ancestors 'none'/.test(csp) && r.headers.get('x-content-type-options') === 'nosniff') || `HTTP ${r.status} · CSP ${csp ? 'van' : 'nincs'}`
})
for (const [p, ok] of [['/belepes', s => s === 200], ['/vedett-utvonal', s => s < 400], ['/csalad', s => s < 400], ['/kozosseg', s => s < 400], ['/akademia', s => s < 400], ['/helyek', s => s < 400]])
  await check(`${p} elérhető (nem 5xx)`, true, async () => { const r = await get(`${BASE}${p}`); return ok(r.status) || `HTTP ${r.status}` })
await check('/profil kijelentkezve: átirányítás belépésre, privát cache', true, async () => {
  const r = await get(`${BASE}/profil`); const l = r.headers.get('location') ?? ''
  return (r.status >= 300 && r.status < 400 && /belepes/.test(l)) || (r.status === 200 && /private|no-store/.test(r.headers.get('cache-control') ?? '')) || `HTTP ${r.status} → ${l}`
})
await check('/admin kijelentkezve: nem érhető el', true, async () => { const r = await get(`${BASE}/admin`); return r.status !== 200 || `HTTP ${r.status}` })
await check('/auth/callback érvénytelen kóddal: kezelt (nem 5xx)', true, async () => { const r = await get(`${BASE}/auth/callback?code=postflight-invalid`); return r.status < 500 || `HTTP ${r.status}` })
await check('térképstílus hosztja a CSP connect-src-ben', true, async () => mapHost ? true : 'nincs tiles.* a connect-src-ben')
let style = null
await check('térképstílus (MapLibre style.json) elérhető', false, async () => {
  const r = await get(`https://${mapHost}/styles/liberty`); if (r.status !== 200) return `HTTP ${r.status}`; style = await r.json(); return (!!style.sources && Array.isArray(style.layers)) || 'érvénytelen stílus'
})
await check('vektoros csempeforrás (TileJSON) elérhető', false, async () => {
  const src = Object.values(style?.sources ?? {}).find(s => s.type === 'vector' && s.url); if (!src) return 'nincs vektoros forrás'
  const r = await get(src.url); return (r.status === 200 && Array.isArray((await r.json()).tiles)) || `HTTP ${r.status}`
})
await check('OAuth indítás: Supabase /authorize → Google (redirect_uri a Supabase callbackre)', true, async () => {
  if (!sbHost) return 'nincs supabase.co a CSP-ben'
  const r = await get(`https://${sbHost}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(BASE + '/auth/callback')}`)
  const l = r.headers.get('location') ?? ''
  return (r.status >= 300 && r.status < 400 && /^https:\/\/accounts\.google\.com\//.test(l) && l.includes(encodeURIComponent(`https://${sbHost}/auth/v1/callback`))) || `HTTP ${r.status} → ${l.slice(0, 80)}`
})

if (!process.argv.includes('--no-browser')) {
  let chromium = null
  try { chromium = createRequire(import.meta.url)('playwright').chromium } catch { /* nincs playwright */ }
  if (!chromium) rec('böngészős postflight', 'NOT_RUN', false, 'playwright nem érhető el (--no-browser nélkül futtasd a repóban)')
  else {
    const ch = process.platform === 'win32' ? { channel: 'msedge' } : {}
    const browser = await chromium.launch(ch).catch(() => chromium.launch())
    for (const [vp, opts] of [['asztali', { viewport: { width: 1280, height: 800 } }], ['mobil', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]]) {
      const ctx = await browser.newContext(opts), p = await ctx.newPage(), errs = [], viol = []
      p.on('pageerror', e => errs.push(e.message))
      await p.addInitScript(() => document.addEventListener('securitypolicyviolation', e => (window.__v = window.__v || []).push(`${e.violatedDirective} ${e.blockedURI}`)))
      await check(`[${vp}] /vedett-utvonal: nincs CSP-sértés és kliensoldali hiba`, true, async () => {
        const resp = await p.goto(`${BASE}/vedett-utvonal`, { waitUntil: 'networkidle', timeout: 45000 })
        if (!mapHost) mapHost = ((resp?.headers()['content-security-policy'] ?? '').match(/https:\/\/(tiles\.[a-z0-9.-]+)/) ?? [])[1] ?? null
        viol.push(...(await p.evaluate(() => window.__v || []))); return (viol.length + errs.length === 0) || [...viol, ...errs].slice(0, 3).join(' ¦ ')
      })
      await check(`[${vp}] térképstílus letölthető az oldal CSP-je alatt`, true, async () => {
        const st = await p.evaluate(async u => { try { const r = await fetch(u); return r.status } catch (e) { return String(e) } }, `https://${mapHost}/styles/liberty`)
        return st === 200 || `fetch: ${st}`
      })
      await check(`[${vp}] Google-belépés gomb a Google bejelentkező oldalára visz (fiók nélkül megáll)`, true, async () => {
        let google = null
        await ctx.route(/accounts\.google\.com/, r => { google = r.request().url(); return r.fulfill({ status: 200, contentType: 'text/plain', body: 'postflight: itt megáll' }) })
        await p.goto(`${BASE}/belepes`, { waitUntil: 'domcontentloaded' })
        await p.getByRole('button', { name: /google/i }).first().click()
        await p.waitForTimeout(6000)
        // a Supabase 302-vel irányít át: az átirányított navigációt a route nem fogja el, ezért a végső URL is elfogadott
        const final = p.url(), g = /^https:\/\/accounts\.google\.com\//.test(final) ? final : google
        return (!!g && /redirect_uri|redirect_to/.test(decodeURIComponent(decodeURIComponent(g)))) || `nem érte el a Google-t (${final.slice(0, 80)})`
      })
      await ctx.close()
    }
    await browser.close()
  }
}
const crit = results.filter(r => r.status === 'FAIL' && r.critical).length, other = results.filter(r => r.status !== 'PASS').length - crit
mkdirSync('platform-results', { recursive: true })
const out = `platform-results/postflight-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
writeFileSync(out, JSON.stringify({ generated_at: new Date().toISOString(), base: BASE, critical_fail: crit, other_not_pass: other, results }, null, 2))
console.log(`\nPostflight: ${results.filter(r => r.status === 'PASS').length} PASS · kritikus FAIL ${crit} · egyéb nem-PASS ${other} → ${out}`)
if (crit) console.log('ROLLBACK-FELTÉTEL TELJESÜLT – lásd docs/security/NEXT15_STANDALONE_RELEASE.md „Rollback” (a szkript maga nem állít vissza semmit).')
process.exit(crit ? 1 : other ? 3 : 0)
