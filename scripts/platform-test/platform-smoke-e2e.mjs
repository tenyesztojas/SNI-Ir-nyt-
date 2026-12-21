#!/usr/bin/env node
/**
 * Platform-regresszió – böngészős smoke (helyi szerver + eldobható helyi Supabase, szintetikus fiókok).
 *   PT_BASE_URL=http://localhost:3000 PT_USER_EMAIL=… PT_USER_PASSWORD=… PT_ADMIN_EMAIL=… PT_ADMIN_PASSWORD=… \
 *   PT_JWT_EXPIRY=30 node scripts/platform-test/platform-smoke-e2e.mjs
 * Kimenet: platform-results/results.json (PASS/FAIL/BLOCKED tételenként, asztali + mobil).
 * Valódi külső szolgáltatót (Google/GitHub OAuth, térképcsempe-szerver, e-mail) NEM hív: ezek BLOCKED-ként jelennek meg.
 */
import { chromium, devices } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { loginVia } from './_login.mjs'

const env = process.env
const BASE = env.PT_BASE_URL ?? 'http://localhost:3000'
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) { console.error('MEGTAGADVA: csak helyi szerver'); process.exit(2) }
for (const k of ['PT_USER_EMAIL', 'PT_USER_PASSWORD', 'PT_ADMIN_EMAIL', 'PT_ADMIN_PASSWORD']) if (!env[k]) { console.error(`hiányzik: ${k}`); process.exit(2) }
const JWT_EXPIRY = Number(env.PT_JWT_EXPIRY ?? 0)
const results = []
const rec = (vp, name, status, detail = '') => { results.push({ vp, name, status, detail }); console.log(`${status.padEnd(7)} [${vp}] ${name}${detail ? ' – ' + detail : ''}`) }
async function check(vp, name, fn) { try { const r = await fn(); rec(vp, name, r === true ? 'PASS' : 'FAIL', r === true ? '' : String(r)) } catch (e) { rec(vp, name, 'FAIL', String(e?.message ?? e).split('\n')[0].slice(0, 240)) } }
const authCookies = async ctx => (await ctx.cookies()).filter(c => /^sb-.*-auth-token(\.\d+)?$/.test(c.name))
// a lábléc mindig tartalmaz „Belépés / Regisztráció” linket – csak a profil tartalma (main) számít
async function loggedIn(page) { await page.goto(`${BASE}/profil`); return (await page.locator('main').getByRole('link', { name: /Belépés \/ Regisztráció/ }).count()) === 0 }

const browser = await chromium.launch(env.PT_BROWSER_CHANNEL ? { channel: env.PT_BROWSER_CHANNEL } : {})
for (const vp of ['desktop', 'mobile']) {
  const opts = vp === 'mobile' ? { ...devices['Pixel 7'], locale: 'hu-HU' } : { viewport: { width: 1366, height: 900 }, locale: 'hu-HU' }
  const ctx = await browser.newContext(opts); const page = await ctx.newPage()
  const pageErrors = [], serverErrors = [], cspViolations = []
  // CSP-sértések gyűjtése a teljes bejárás alatt (a 985429a-s production-hiba – Zod 4 eval-próba – regressziós védelme)
  await ctx.exposeBinding('__cspv', (_src, v) => { cspViolations.push(v) })
  await ctx.addInitScript(() => document.addEventListener('securitypolicyviolation', e => (window).__cspv(`${location.pathname}: ${e.violatedDirective} ${e.blockedURI} @ ${e.sourceFile}:${e.lineNumber}`)))
  page.on('pageerror', e => pageErrors.push(String(e?.message ?? e).slice(0, 200)))
  page.on('response', r => { if (r.status() >= 500 && r.url().startsWith(BASE)) serverErrors.push(`${r.status()} ${new URL(r.url()).pathname}`) })

  await check(vp, 'publikus főoldal HTTP 200, 5xx és böngészőhiba nélkül', async () => {
    const r = await page.goto(`${BASE}/`); await page.waitForLoadState('networkidle').catch(() => {})
    return r.status() === 200 && !serverErrors.length && !pageErrors.length || `HTTP ${r.status()} · 5xx: ${serverErrors.join(', ')} · hibák: ${pageErrors.join(' | ')}`
  })
  await check(vp, 'anonim oldalak CSP-sértés nélkül (Útvonal, Család, Közösség, Akadémia, Helyek, Belépés)', async () => {
    const before = cspViolations.length
    for (const path of ['/vedett-utvonal', '/csalad', '/kozosseg', '/akademia', '/helyek', '/belepes']) { await page.goto(`${BASE}${path}`); await page.waitForLoadState('networkidle').catch(() => {}) }
    const v = cspViolations.slice(before); return v.length === 0 || v.slice(0, 3).join(' ¦ ')
  })
  if (vp === 'desktop') await check(vp, 'biztonsági fejlécek (CSP, X-Frame-Options, nosniff)', async () => {
    const h = (await page.request.get(`${BASE}/`)).headers()
    return (!!h['content-security-policy'] && /default-src/.test(h['content-security-policy']) && h['x-frame-options'] === 'DENY' && h['x-content-type-options'] === 'nosniff') || JSON.stringify({ csp: !!h['content-security-policy'], xfo: h['x-frame-options'], xcto: h['x-content-type-options'] })
  })
  await check(vp, 'kijelentkezett állapotban a profil belépésre hív', async () => !(await loggedIn(page)) || 'belépés nélkül is belépett nézet')
  await check(vp, 'bejelentkezés e-maillel (helyi GoTrue) + auth-cookie', async () => {
    await loginVia(page, { base: BASE, next: '/profil', email: env.PT_USER_EMAIL, password: env.PT_USER_PASSWORD })
    const c = await authCookies(ctx)
    return (c.length > 0 && c.every(x => x.httpOnly === false || x.httpOnly === true) && await loggedIn(page)) || `auth-cookie: ${c.map(x => x.name).join(',') || 'nincs'}`
  })
  await check(vp, 'auth-cookie attribútumok (path=/, SameSite=Lax)', async () => {
    const c = await authCookies(ctx); return (c.length > 0 && c.every(x => x.path === '/' && x.sameSite === 'Lax')) || JSON.stringify(c.map(x => ({ n: x.name, p: x.path, s: x.sameSite })))
  })
  await check(vp, 'nem admin felhasználó nem éri el az admin felületet', async () => { await page.goto(`${BASE}/admin`); return !new URL(page.url()).pathname.startsWith('/admin') || `URL: ${page.url()}` })
  await check(vp, 'érzékeny útvonal: privát cache (Védett Útvonal fiók)', async () => {
    const r = await page.goto(`${BASE}/vedett-utvonal/fiok`); const cc = r.headers()['cache-control'] ?? ''
    return /no-store|private/.test(cc) || `Cache-Control: ${cc || 'nincs'}`
  })
  await check(vp, 'Védett Útvonal: munkafelület (keresőűrlap) renderel, 5xx és böngészőhiba nélkül', async () => {
    const e0 = pageErrors.length, s0 = serverErrors.length
    const r = await page.goto(`${BASE}/vedett-utvonal`); await page.waitForLoadState('networkidle').catch(() => {})
    if (r.status() !== 200) return `HTTP ${r.status()}`
    const inputs = await page.locator('main input[type="text"], main input:not([type]), main input[type="search"]').count()
    return (inputs > 0 && pageErrors.length === e0 && serverErrors.length === s0) || `mezők: ${inputs} · új hibák: ${pageErrors.slice(e0).join(' | ')} ${serverErrors.slice(s0).join(', ')}`
  })
  // A MapLibre-térkép csak külső geokódolás/útvonaltervezés eredménye után jelenik meg (VedettUtvonalWorkspace) → helyben nem
  // inicializálható; a MapLibre 5 kompatibilitást a unit teszt (vedett-route térkép-dasharray) fedi.
  rec(vp, 'MapLibre-térkép az alkalmazáson belül (geokódolás után)', 'BLOCKED', 'admin geokódolás + külső szolgáltató kell; a MapLibre 5 + éles CSP inicializálást a maplibre-csp-harness.mjs igazolja')
  await check(vp, 'Védett Család oldal (bejelentkezve) HTTP 200, 5xx nélkül', async () => { const r = await page.goto(`${BASE}/csalad`); return r.status() === 200 || `HTTP ${r.status()}` })
  for (const [n, u] of [['Közösség', '/kozosseg'], ['Akadémia', '/akademia'], ['Helyek', '/helyek'], ['Tudásbázis', '/tudasbazis']]) {
    await check(vp, `${n} navigáció HTTP < 400`, async () => { const r = await page.goto(`${BASE}${u}`); return r.status() < 400 || `HTTP ${r.status()}` })
  }
  if (JWT_EXPIRY > 0 && vp === 'desktop') await check(vp, `session-frissítés lejárt access tokennel (JWT ${JWT_EXPIRY} mp)`, async () => {
    const before = (await authCookies(ctx)).map(c => c.value).join('')
    await page.waitForTimeout((JWT_EXPIRY + 5) * 1000)   // a helyi GoTrue rövid JWT-élettartama miatt (nem tetszőleges várakozás)
    const ok = await loggedIn(page); const after = (await authCookies(ctx)).map(c => c.value).join('')
    return (ok && after !== before) || `bejelentkezve: ${ok} · cookie megújult: ${after !== before}`
  })
  await check(vp, 'kijelentkezés: auth-cookie törlődik, a profil ismét belépésre hív', async () => {
    await page.goto(`${BASE}/profil`)
    const btn = page.getByRole('button', { name: /Kijelentkezés/ }).first()
    if (!(await btn.count())) return 'nincs Kijelentkezés gomb a profilon'
    await btn.click(); await page.waitForLoadState('networkidle').catch(() => {})
    return ((await authCookies(ctx)).length === 0 && !(await loggedIn(page))) || `maradt cookie: ${(await authCookies(ctx)).map(c => c.name).join(',')}`
  })
  await check(vp, 'OAuth callback érvénytelen kóddal: kezelt átirányítás, nem 5xx', async () => {
    const r = await page.goto(`${BASE}/auth/callback?code=invalid-e2e-code`); return (r.status() < 500 && !serverErrors.some(e => e.includes('/auth/callback'))) || `HTTP ${r.status()}`
  })
  await check(vp, 'OAuth indítás (Google): PKCE + helyes redirect_to + code-verifier süti', async () => {
    // a külső szolgáltatóhoz NEM megy ki: a GoTrue /authorize kérést a böngésző szintjén elfogjuk
    const octx = await browser.newContext(opts), op = await octx.newPage(); let auth = null
    await op.route('**/auth/v1/authorize**', r => { auth = r.request().url(); return r.fulfill({ status: 200, contentType: 'text/plain', body: 'intercepted' }) })
    let gr = await op.goto(`${BASE}/belepes`)
    for (let a = 0; gr?.status() === 429 && a < 2; a++) {   // a rate limitet nem lazítjuk: a szerver Retry-After idejét kivárjuk
      const s = Math.min(70, Math.max(1, Number(gr.headers()['retry-after']) || 60)); console.log(`  rate limit (429, OAuth-indítás) – várakozás ${s} mp`)
      await op.waitForTimeout(s * 1000); gr = await op.goto(`${BASE}/belepes`)
    }
    if (gr?.status() !== 200) { await octx.close(); return `GET /belepes HTTP ${gr?.status()}` }
    const b = op.getByRole('button', { name: /google/i }).first()
    await b.waitFor({ timeout: 20000 }).catch(() => {})   // a gomb csak hidratálás után jelenik meg (iOS-natív ellenőrzés)
    if (!(await b.count())) { await octx.close(); return 'nincs Google-gomb a /belepes oldalon' }
    await b.click(); await op.waitForTimeout(2500)
    const ck = (await octx.cookies()).map(c => c.name); await octx.close()
    if (!auth) return 'nem indult /auth/v1/authorize kérés'
    const u = new URL(auth), rt = u.searchParams.get('redirect_to') ?? ''
    const ok = u.searchParams.get('provider') === 'google' && !!u.searchParams.get('code_challenge') && /^s256$/i.test(u.searchParams.get('code_challenge_method') ?? '')
      && rt.startsWith(`${BASE}/auth/callback`) && ck.some(n => /code-verifier/.test(n))
    return ok || `authorize: provider=${u.searchParams.get('provider')} challenge=${!!u.searchParams.get('code_challenge')} redirect_to=${rt} sütik=${ck.join(',')}`
  })
  rec(vp, 'OAuth teljes kör valódi szolgáltatóval (Google/Facebook visszairányítás)', 'BLOCKED', 'külső szolgáltató és éles redirect_uri szükséges → production postflight')

  if (vp === 'desktop') {
    const actx = await browser.newContext(opts); const ap = await actx.newPage()
    await check(vp, 'admin felhasználó eléri az admin felületet', async () => {
      await loginVia(ap, { base: BASE, next: '/admin', email: env.PT_ADMIN_EMAIL, password: env.PT_ADMIN_PASSWORD })
      const r = await ap.goto(`${BASE}/admin`); return (r.status() === 200 && new URL(ap.url()).pathname.startsWith('/admin')) || `HTTP ${r.status()} · ${ap.url()}`
    })
    await check(vp, 'Zod 4 validáció magyar hibaüzenettel (admin útvonal-API, üres cím)', async () => {
      const r = await ap.request.post(`${BASE}/api/admin/vedett-utvonal/car-route`, { data: { originAddress: '', destinationAddress: '' } })
      const t = await r.text(); return (r.status() === 400 && /Az indulási cím megadása kötelező/.test(t)) || `HTTP ${r.status()} · ${t.slice(0, 160)}`
    })
    await actx.close()
  }
  rec(vp, 'térképcsempék / útvonaltervező külső szolgáltató', 'BLOCKED', 'külső szolgáltató; csak a kliensoldali inicializálás ellenőrzött')
  await check(vp, 'teljes bejárás alatt nincs CSP-sértés (bejelentkezett oldalakkal együtt)', async () => cspViolations.length === 0 || cspViolations.slice(0, 3).join(' ¦ '))
  await ctx.close()
}
await browser.close()
const count = s => results.filter(r => r.status === s).length
mkdirSync('platform-results', { recursive: true })
writeFileSync('platform-results/results.json', JSON.stringify({ pass: count('PASS'), fail: count('FAIL'), blocked: count('BLOCKED'), results }, null, 2))
console.log(`\nPlatform smoke: ${count('PASS')} PASS, ${count('FAIL')} FAIL, ${count('BLOCKED')} BLOCKED`)
process.exit(count('FAIL') ? 1 : 0)
