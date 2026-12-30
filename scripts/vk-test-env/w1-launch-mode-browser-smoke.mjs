#!/usr/bin/env node
/**
 * F39/F43 – böngészős füstteszt (CSAK helyi): admin üzemmód-szakasz, megerősítő panel (állapotot NEM módosít),
 * nem admin kizárása, health endpoint, axe (kritikus/súlyos szabálysértés nincs az üzemmód-szakaszban).
 *   VK_TEST_TARGET=local E2E_BASE_URL=http://127.0.0.1:3401 VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… VK_TEST_SERVICE_ROLE_KEY=… \
 *     node scripts/vk-test-env/w1-launch-mode-browser-smoke.mjs [--out=<json>]
 * A közös stacken a módot NEM váltja (a megerősítést csak érvénytelen, rövid indoklással próbálja – kliensoldali elutasítás).
 */
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { ResultLog, caseStart, onWatchdog, withTimeout } from './_watchdog.mjs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env
const api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), app = need(env, 'E2E_BASE_URL')
assertKarrierTestTarget({ env, urls: [api, app] })
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)
const log = new ResultLog(out, { suite: 'w1-launch-mode-browser-smoke (F39/F43)' })
const { createClient } = await import('@supabase/supabase-js')
const { chromium } = await import('playwright')
const admin = createClient(api, svc, { auth: { persistSession: false } })
const tag = `w1-${Date.now().toString(36)}`, users = []
let fail = 0, browser
const ok = (c, name, why = '') => { log.add(name, c, why); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const T = (p, what, ms = 30000) => withTimeout(p, ms, what)
async function cleanup() { await browser?.close().catch(() => {}); for (const u of users) await admin.auth.admin.deleteUser(u.id).catch(() => {}) }
onWatchdog(cleanup)
async function mkUser(label, role) {
  const email = `${tag}-${label}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await T(admin.auth.admin.createUser({ email, password, email_confirm: true }), 'createUser'); if (error) throw error
  users.push({ id: data.user.id })
  if (role) { const r = await admin.from('profiles').update({ role }).eq('id', data.user.id); if (r.error) throw r.error }
  const c = createClient(api, anonKey, { auth: { persistSession: false } })
  const si = await T(c.auth.signInWithPassword({ email, password }), 'signIn'); if (si.error) throw si.error
  return { id: data.user.id, session: si.data.session }
}
const cookieFor = s => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })

try {
  caseStart('health')
  const h = await T(fetch(`${app}/api/vedett-karrier/health`), 'health')
  const j = await h.json()
  ok(h.status === 200 && h.headers.get('cache-control') === 'no-store' && j.ok === true && j.db === 'ok' && 'commit' in j && typeof j.mode === 'string' && typeof j.checked_at === 'string'
     && !/eyJ|service_role|postgres:\/\//.test(JSON.stringify(j)), 'health: 200, no-store, szerződés szerinti mezők, titok nélkül', JSON.stringify(j))

  caseStart('admin')
  const adm = await mkUser('admin', 'admin'), plain = await mkUser('plain', null)
  browser = await T(chromium.launch(process.env.VK_CHROMIUM_PATH ? { executablePath: process.env.VK_CHROMIUM_PATH } : { channel: process.env.E2E_BROWSER_CHANNEL || undefined }), 'launch')
  const ctx = await browser.newContext({ locale: 'hu-HU', viewport: { width: 390, height: 844 } }); await ctx.addCookies([cookieFor(adm.session)])
  const p = await ctx.newPage()
  await T(p.goto(`${app}/admin/vedett-karrier`, { waitUntil: 'domcontentloaded' }), 'goto admin', 60000)
  const sec = p.getByTestId('vk-admin-launch-mode')
  await T(sec.waitFor(), 'section')
  const dbMode = (await sec.getByTestId('vk-launch-mode-db').innerText()).trim(), srvMode = (await sec.getByTestId('vk-launch-mode-server').innerText()).trim()
  ok(dbMode === 'Nyilvános indulás' && srvMode === 'Nyilvános indulás', 'admin: adatbázis- és alkalmazás-üzemmód megjelenik (helyi stack: PUBLIC_LAUNCH)', `${dbMode} / ${srvMode}`)
  ok((await sec.locator('tbody tr').count()) === 10, 'admin: 10 funkció soronként (alkalmazás + adatbázis)')
  ok((await sec.getByTestId('vk-cap-db-employer_registration').innerText()).trim() === 'engedi' && (await sec.getByTestId('vk-cap-server-admin').innerText()).trim() === 'nyitva', 'admin: képességcellák a mátrix szerint')
  await sec.locator('summary').click()
  const btn = sec.getByTestId('vk-launch-mode-to-EMERGENCY_RESTRICTED')
  await btn.getByRole('button', { name: /Vészhelyzeti korlátozás/ }).click()
  const ta = btn.locator('textarea'); await T(ta.waitFor(), 'textarea')
  await ta.fill('rövid')
  await btn.getByRole('button', { name: /megerősítés/ }).click()
  const alert = await T(btn.getByRole('alert').innerText(), 'alert')
  ok(/legalább 10 karakteres indoklást/.test(alert), 'admin: megerősítő panel kötelező indoklással; rövid indoklás kliensoldalon elutasítva (állapot nem változik)', alert)
  await btn.getByRole('button', { name: 'Mégse' }).click()
  // axe: az üzemmód-szakasz
  await p.addScriptTag({ path: process.env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js') })
  const ax = await T(p.evaluate(async () => { const r = await window.axe.run('[data-testid="vk-admin-launch-mode"]'); return r.violations.filter(v => ['critical', 'serious'].includes(v.impact)).map(v => v.id) }), 'axe')
  ok(ax.length === 0, 'axe: nincs kritikus/súlyos akadálymentességi hiba az üzemmód-szakaszban', ax.join(', '))

  caseStart('nem admin')
  const ctx2 = await browser.newContext({ locale: 'hu-HU' }); await ctx2.addCookies([cookieFor(plain.session)])
  const p2 = await ctx2.newPage()
  await T(p2.goto(`${app}/admin/vedett-karrier`, { waitUntil: 'domcontentloaded' }), 'goto plain', 60000)
  ok(!(await p2.getByTestId('vk-admin-launch-mode').count()) && !new URL(p2.url()).pathname.startsWith('/admin'), 'nem admin: nem látja az üzemmód-szakaszt (átirányítva)', p2.url())
} catch (e) {
  ok(false, 'váratlan hiba', e.stack ?? e.message)
} finally { await cleanup() }
log.flush(fail ? 'FAIL' : 'PASS')
console.log(`\nÖSSZESEN: ${log.results.length} eset, ${fail} hiba`)
process.exit(fail ? 1 : 0)
