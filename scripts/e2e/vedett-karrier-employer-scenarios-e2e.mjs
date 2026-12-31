#!/usr/bin/env node
/**
 * Védett Karrier – F12: a munkáltatói életciklus 12 szintetikus munkahelyi forgatókönyvvel, VALÓDI böngészőben (helyi).
 *
 *   VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3202 VK_CHROMIUM_PATH=… (+ VK_TEST_* a helyi Docker-Supabase-hez) \
 *     node scripts/e2e/vedett-karrier-employer-scenarios-e2e.mjs [--viewport=desktop|mobile|both] [--only=raktar,ures] [--out=<json>]
 *
 * Forgatókönyvenként (a 12 munkahely: __tests__/vedett-karrier/fixtures/synthetic-workplaces.ts, ugyanaz, mint az API-szintű
 * f11-f13-db-test.mjs-ben) a TÉNYLEGES felületen: regisztráció + munkáltatói feltételek → adminisztrátori jóváhagyás (szintetikus
 * admin, admin felület) → szervezeti profil → telephely → munkakör → vezetett környezeti felmérés a forgatókönyv értékeivel
 * (automatikus mentés + mentési állapot, „Nem tudjuk” / „Helyzettől függ”) → újratöltés utáni perzisztencia → kitöltöttség és
 * adatminőség-jelzés → belső megjegyzés (nyilvános nézetben, előnézetben és a munkakereső kompatibilitási oldalán SEHOL) →
 * előnézet → aktiválás (vagy a kapu helyes tiltása) → lehetőség létrehozása/publikálása → módosítás → szüneteltetés →
 * újraaktiválás → munkakör szüneteltetése/újraaktiválása → archiválás. Lépés- és kattintásszám forgatókönyvenként.
 * Negatív: másik munkáltató (URL-manipuláció, PostgREST, szerverművelet-paraméter átírása), függő és felfüggesztett munkáltató
 * nem publikálhat, a munkáltató nem látja a munkakereső profilját. axe (serious/critical = 0) a kulcsoldalakon.
 *
 * Minden fiók szintetikus (@e2e.invalid), a végén törlődik. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 * A nem alkalmazható lépés (pl. lehetőség nem aktiválható munkakörnél) „N/A” – nem számít PASS-nak.
 */
import { createRequire, register } from 'node:module'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
register('../vk-test-env/render/tsx-loader.mjs', import.meta.url)
import { assertKarrierTestTarget, need } from '../vk-test-env/_guard.mjs'
import { evidence } from './_evidence.mjs'
import { watchCsp } from './_csp.mjs'
import { isTransient, withInfraRetry } from './_infra-retry.mjs'
const require = createRequire(import.meta.url)

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env
const api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.VK_APP_URL ?? 'http://127.0.0.1:3202').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const VIEWPORTS = (arg('viewport') ?? 'both') === 'both' ? ['desktop', 'mobile'] : [arg('viewport')]
const ONLY = arg('only')?.split(',')
// F30: a forgatókönyvenkénti egységfuttató (f12-scenario-units.mjs) a nézetszintű negatív ellenőrzéseket külön egységként futtatja
const NO_GLOBAL = process.argv.includes('--no-global')
const OUT = arg('out')

const { createClient } = await import('@supabase/supabase-js')
const pg = (await import('pg')).default
const { VKMM_SUB_DIMENSIONS } = await import('../../lib/vedett-karrier/seed/vkmm-seed.ts')
const { WIZARD_STEP_DIMENSIONS } = await import('../../lib/vedett-karrier/types/employer.ts')
const { SYNTHETIC_WORKPLACES, envRowsFor } = await import('../../__tests__/vedett-karrier/fixtures/synthetic-workplaces.ts')
const { assessQuality, QUALITY_LEVEL_HU } = await import('../../lib/vedett-karrier/employer/quality.ts')
const { computeProfileCompletionPct, isCompletionSufficientForActivation } = await import('../../lib/vedett-karrier/employer/completion.ts')
const SUBS = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)
const STEP_OF = new Map(SUBS.map(s => [s.code, Number(Object.entries(WIZARD_STEP_DIMENSIONS).find(([, d]) => d.includes(s.dimension_code))?.[0])]))

const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const admin = createClient(api, svc, { auth: { persistSession: false } })
const RUN = `vkf12s-${Date.now()}`
const uids = []
// ── F25.4: korlátozott, diagnosztizált, idempotens helyreállítás az igazoltan átmeneti infrastruktúrahibákra ──
// Csak a GoTrue/Kong átmeneti hibái (AuthRetryableFetchError, HTTP 502/503/504, hálózati hiba) ismételhetők, legfeljebb
// INFRA_MAX_ATTEMPTS-szer, rögzített várakozással (nincs korlátlan retry, nincs általános timeout-emelés). Ismétlés ELŐTT
// ellenőrizzük, hogy az előző kérés nem hozta-e már létre a fiókot (auth.users e-mail szerint) – ha igen, azt használjuk.
// Minden ismétlés és diagnosztika látható eredményként kerül a jelentésbe (infra_events), nem rejtett.
const INFRA_MAX_ATTEMPTS = 3, INFRA_BACKOFF_MS = [3000, 10000]
const infraEvents = []
const STACK = env.VK_STACK_PROJECT_ID || 'vk-karrier-parity'
const maskLog = t => String(t).replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<jwt>').replace(/("?(password|token|secret|apikey|authorization)"?\s*[:=]\s*)"?[^",\s]+/gi, '$1<masked>').replace(/[\w.+-]+@(?!e2e\.invalid)[\w-]+\.[\w.]+/g, '<email>')
async function infraSnapshot(reason) {
  const snap = { at: new Date().toISOString(), reason }
  const t0 = Date.now()
  try { const r = await fetch(`${api}/auth/v1/health`, { headers: { apikey: anonKey }, signal: AbortSignal.timeout(10000) }); snap.gotrue_health = { status: r.status, ms: Date.now() - t0 } } catch (e) { snap.gotrue_health = { error: String(e?.message ?? e).slice(0, 120), ms: Date.now() - t0 } }
  try {
    snap.pg_activity = (await db.query(`select state, coalesce(wait_event_type,'-') wait, count(*)::int n from pg_stat_activity where datname = current_database() group by 1,2 order by 3 desc`)).rows
    snap.pg_blocked = (await db.query(`select pid, pg_blocking_pids(pid) blockers, left(query, 120) q, now() - query_start age from pg_stat_activity where cardinality(pg_blocking_pids(pid)) > 0`)).rows.map(r => ({ ...r, age: String(r.age) }))
    snap.auth_users_e2e = (await db.query(`select count(*)::int n from auth.users where email like '%@e2e.invalid'`)).rows[0].n
  } catch (e) { snap.pg_error = String(e?.message ?? e).slice(0, 160) }
  // csak a SAJÁT stack konténerei, pontos névvel; idegen konténerhez nem nyúl, nem állít le semmit
  const { execFileSync } = await import('node:child_process')
  for (const svcName of ['auth', 'kong', 'rest', 'db']) {
    const name = `supabase_${svcName}_${STACK}`
    try {
      snap[`docker_${svcName}`] = execFileSync('docker', ['inspect', '-f', '{{.State.Status}} restarts={{.RestartCount}} oom={{.State.OOMKilled}}', name], { encoding: 'utf8', timeout: 10000 }).trim()
      if (svcName === 'auth' || svcName === 'kong') snap[`log_${svcName}`] = maskLog(execFileSync('docker', ['logs', '--since', '5m', '--tail', '40', name], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] })).split('\n').slice(-40)
    } catch { snap[`docker_${svcName}`] = 'nem elérhető (nem ez a stack vagy nincs docker)' }
  }
  try { snap.docker_stats = execFileSync('docker', ['stats', '--no-stream', '--format', '{{.Name}} {{.CPUPerc}} {{.MemUsage}}', ...['auth', 'kong', 'rest', 'db'].map(x => `supabase_${x}_${STACK}`)], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n') } catch {}
  return snap
}
const withRetry = (what, fn, o = {}) => withInfraRetry(what, fn, { events: infraEvents, snapshot: infraSnapshot, maxAttempts: INFRA_MAX_ATTEMPTS, backoffMs: INFRA_BACKOFF_MS, ...o })
async function mkUser(label) {
  const email = `${RUN}-${label}@e2e.invalid`, password = `T${RUN}!aA1`
  const existing = async () => { const r = (await db.query(`select id from auth.users where email=$1`, [email])).rows[0]; return r ? { user: { id: r.id } } : null }
  const data = await withRetry(`createUser(${label})`, async () => {
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error; return data
  }, { exists: existing })
  uids.push(data.user.id)
  const c = createClient(api, anonKey, { auth: { persistSession: false } })
  const si = await withRetry(`signIn(${label})`, async () => { const r = await c.auth.signInWithPassword({ email, password }); if (r.error) throw r.error; return r })
  return { id: data.user.id, email, c, session: si.data.session }
}
const cookieFor = s => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
async function axe(page) {
  await page.addScriptTag({ path: (process.env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js')) })
  return page.evaluate(async tags => (await window.axe.run(document, { runOnly: tags })).violations
    .filter(x => x.impact === 'serious' || x.impact === 'critical').map(x => ({ id: x.id, impact: x.impact, n: x.nodes.length, where: x.nodes.slice(0, 2).map(n => n.html.slice(0, 120)) })), AXE_TAGS)
}
const text = page => page.locator('body').innerText()
function expect(c, msg) { if (!c) throw new Error(msg) }

// ── eredmények ──
const results = []          // { viewport, scenario, no, name, status: PASS|FAIL|SKIP|NA, error? }
const serverErrors = []     // F25.4: { at, status, path } – az oldalak 5xx válaszai
const metrics = []          // forgatókönyvenkénti lépés-/kattintásszám
const axeResults = []
const cspViolations = []
let fail = 0

const { chromium } = require('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : {})
const VP = {
  desktop: { viewport: { width: 1280, height: 900 } },
  mobile: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
}
async function newPage(viewport, session, counter) {
  const ctx = await browser.newContext({ ...VP[viewport], locale: 'hu-HU' })
  ctx.setDefaultTimeout(30000); ctx.setDefaultNavigationTimeout(30000)
  await ctx.addInitScript(() => { try { localStorage.setItem('pwa-banner-dismissed', String(Date.now())) } catch {} })
  await watchCsp(ctx, cspViolations)
  if (session) await ctx.addCookies([cookieFor(session)])
  const page = await ctx.newPage()
  page.__counter = counter ?? { clicks: 0, fills: 0, posts: 0 }
  page.on('request', r => { if (r.method() === 'POST' && r.url().startsWith(app)) page.__counter.posts++ })
  // F25.4: minden 5xx válasz rögzítése (a lépéshiba okának elkülönítése: termékhiba vagy infrastruktúra)
  page.on('response', r => { if (r.status() >= 500 && (r.url().startsWith(app) || r.url().startsWith(api))) serverErrors.push({ at: Date.now(), status: r.status(), path: new URL(r.url()).pathname.replace(/[0-9a-f-]{36}/g, ':id') }) })
  return page
}
// mért interakciók: minden kattintás/kijelölés/választás egy felhasználói kattintás, minden kitöltés egy mezőkitöltés
const click = async (page, loc) => { page.__counter.clicks++; await loc.click() }
const fill = async (page, loc, v) => { page.__counter.fills++; await loc.fill(v) }
const select = async (page, loc, v) => { page.__counter.clicks++; await loc.selectOption(v) }
async function dismiss(page) {
  for (const name of [/Csak szükséges sütik/, /^Most nem$/]) {
    const b = page.getByRole('button', { name }); if (await b.isVisible().catch(() => false)) await b.click()
  }
}
/** F30: a süti-sáv a hidratáció után, késleltetve jelenik meg (F30.1 gyökérok) – megvárjuk és a felület saját gombjával zárjuk. */
async function settleConsent(page) {
  const stored = await page.evaluate(() => localStorage.getItem('vs-analytics-consent')).catch(() => null)
  if (stored === 'granted' || stored === 'denied') return
  const banner = page.getByRole('dialog', { name: 'Süti beállítások' })
  await banner.waitFor({ state: 'visible', timeout: 20000 })
  await banner.getByRole('button', { name: /Csak szükséges sütik/ }).click()
  await banner.waitFor({ state: 'hidden', timeout: 10000 })
}
async function postDone(page, act) {
  const [r] = await Promise.all([page.waitForResponse(x => x.request().method() === 'POST' && x.url().startsWith(app), { timeout: 30000 }), act()])
  expect(r.status() < 400, `a művelet HTTP ${r.status()} választ adott`)
}
async function axeCheck(page, viewport, scenario, label) {
  await page.waitForLoadState('networkidle').catch(() => {})
  const v = await axe(page)
  axeResults.push({ viewport, scenario, page: label, path: new URL(page.url()).pathname, serious_critical: v.length, violations: v })
  expect(v.length === 0, `axe serious/critical (${label}): ${JSON.stringify(v).slice(0, 400)}`)
}
async function anonStatus(page, path) { const r = await page.goto(`${app}${path}`); return { status: r?.status() ?? 0, html: await page.content() } }

function scenarioPlan(w) {
  const rows = envRowsFor(w)
  const valueOf = new Map(rows.map(r => [r.sub_dimension_code, r.ordinal_value ?? r.categorical_value ?? r.boolean_value ?? r.frequency_value]))
  const missing = SUBS.map(s => s.code).filter(c => !valueOf.has(c))
  const marks = new Map(missing.filter((_, i) => i % 2 === 0).map((c, i) => [c, i % 2 ? 'varies' : 'dont_know']))
  return { rows, valueOf, marks }
}
const inputSel = (s, v) => `input[name="${s.value_type}-${s.code}"][value="${String(v)}"]`

// ─────────────────────────────────────────────────────────────────────────────
// Közös szereplők (nézetenként): szintetikus admin, munkakereső, „másik” munkáltató saját munkakörrel
// ─────────────────────────────────────────────────────────────────────────────
async function approvedEmployerViaApi(label, adminUser) {
  const u = await mkUser(label)
  await u.c.rpc('vk_record_legal_event', { p_event_type: 'employer_terms_accepted' })
  const reg = await u.c.from('vk_employers').insert({ owner_user_id: u.id, organization_name: `E2E-SZINTETIKUS ${RUN} ${label}`, contact_email: `${RUN}-${label}-c@e2e.invalid` }).select('id').single()
  if (reg.error) throw new Error(`${label}: ${reg.error.message}`)
  const ap = await adminUser.c.rpc('vk_admin_set_employer_status', { p_employer_id: reg.data.id, p_new_status: 'approved' }); if (ap.error) throw new Error(ap.error.message)
  const wp = (await u.c.from('vk_employer_workplaces').insert({ vk_employer_id: reg.data.id, name_hu: `${label} telephely` }).select('id').single()).data
  return { ...u, employerId: reg.data.id, org: `E2E-SZINTETIKUS ${RUN} ${label}`, workplaceId: wp.id }
}
async function activeRoleViaApi(e, title) {
  const role = (await e.c.from('vk_job_roles').insert({ vk_employer_id: e.employerId, workplace_id: e.workplaceId, title_hu: title, job_family_slug: null }).select('id').single()).data
  const valOf = s => s.value_type === 'ordinal' ? { ordinal_value: 2 } : s.value_type === 'categorical' ? { categorical_value: s.categorical_options[0] } : s.value_type === 'boolean' ? { boolean_value: false } : { frequency_value: s.frequency_options[0] }
  const ins = await e.c.from('job_role_env_values').insert(SUBS.slice(0, 45).map(s => ({ job_role_id: role.id, sub_dimension_code: s.code, data_source: 'SELF_REPORTED', ...valOf(s) })))
  if (ins.error) throw new Error(ins.error.message)
  await e.c.from('vk_job_roles').update({ status: 'active', published_at: new Date().toISOString(), profile_completion_pct: 88 }).eq('id', role.id)
  const opp = (await e.c.from('vk_opportunities').insert({ vk_employer_id: e.employerId, job_role_id: role.id, description_hu: 'E2E-SZINTETIKUS felfüggesztési lehetőség.', application_method: 'EMAIL', application_email: e.email }).select('id').single()).data
  await e.c.from('vk_opportunities').update({ status: 'active' }).eq('id', opp.id)
  return { roleId: role.id, oppId: opp.id }
}

async function adminDecide(adm, org, action, reason) {
  await adm.goto(`${app}/admin/vedett-karrier/munkaltatok`)
  const card = adm.locator('li').filter({ hasText: org }).first()
  await card.waitFor({ timeout: 15000 })
  if (reason) {
    await click(adm, card.getByRole('button', { name: action }))
    await fill(adm, card.locator('textarea'), reason)
    await postDone(adm, () => click(adm, card.getByRole('button', { name: /megerősítése/ })))
  } else {
    // F20 (integráció): minden admindöntés megerősítést kér
    await click(adm, card.getByRole('button', { name: action }))
    await postDone(adm, () => click(adm, card.getByRole('button', { name: /megerősítése/ })))
  }
  await adm.reload()
}

// ─────────────────────────────────────────────────────────────────────────────
// Egy forgatókönyv
// ─────────────────────────────────────────────────────────────────────────────
async function runScenario(viewport, w, idx, actors) {
  const { adm, anon, seekerPage, other, otherPage } = actors
  const plan = scenarioPlan(w)
  const label = `${viewport}/${w.key}`
  const counter = { clicks: 0, fills: 0, posts: 0, answerClicks: 0 }
  const t0 = Date.now()
  const ORG = `E2E-SZINTETIKUS ${RUN} ${viewport} ${w.title}`
  const WP = `${w.title} telephely ${RUN}`
  const TITLE = `${w.title} – munkakör ${RUN} ${viewport}`
  const NOTE_INT = `BELSO-${w.key}-${RUN}`, NOTE_PUB = `NYILV-${w.key}-${RUN}`
  const st = { blocked: false, steps: 0 }
  const doAxe = idx === 0 || w.key === 'ures'
  const emp = await mkUser(`${viewport}-${w.key.normalize('NFD').replace(/[^a-z0-9-]/gi, '')}`)
  const page = await newPage(viewport, emp.session, counter)
  const step = async (no, name, fn, { always = false, na = null } = {}) => {
    if (na) { results.push({ viewport, scenario: w.key, no, name, status: 'NA', reason: na }); console.log(`N/A   ${label} ${no}. ${name} – ${na}`); return }
    if (st.blocked && !always) { results.push({ viewport, scenario: w.key, no, name, status: 'SKIP', reason: 'egy korábbi lépés hibája miatt nem futott' }); console.log(`SKIP  ${label} ${no}. ${name}`); fail++; return }
    const tStep = Date.now()
    try { await fn(); st.steps++; results.push({ viewport, scenario: w.key, no, name, status: 'PASS', ms: Date.now() - tStep }); console.log(`PASS  ${label} ${no}. ${name} (${Math.round((Date.now() - tStep) / 1000)} s)`) }
    catch (e) {
      fail++; st.blocked = true
      // a lépés alatti 5xx válaszok és (ha voltak) infrastruktúra-pillanatkép: a hiba oka elkülöníthető, de a lépés FAIL marad
      const s5 = serverErrors.filter(x => x.at >= tStep)
      const infra = s5.length || isTransient(e) || /\b50[234]\b/.test(String(e?.message ?? '')) ? await infraSnapshot(`${label} ${no}. lépés: ${String(e?.message ?? e).slice(0, 120)}`) : null
      const shot = `${OUT ? dirname(OUT) : '.'}/fail-${viewport}-${w.key}-${no}.png`
      await page.screenshot({ path: shot, fullPage: true }).catch(() => {})
      results.push({ viewport, scenario: w.key, no, name, status: 'FAIL', error: String(e?.message ?? e).slice(0, 600), url: page.url().replace(app, ''), ms: Date.now() - tStep, server_5xx: s5.slice(0, 10), infra_snapshot: infra, cause: infra ? 'infrastruktúra gyanú (5xx a lépés alatt) – a lépés FAIL marad' : 'termék/teszt' })
      console.log(`FAIL  ${label} ${no}. ${name}: ${String(e?.message ?? e).slice(0, 300)}`)
    }
  }
  const S = {}
  const expectedRows = new Map(plan.rows.map(r => [r.sub_dimension_code, r]))
  const pct = computeProfileCompletionPct(plan.rows)
  const activatable = isCompletionSufficientForActivation(pct)

  await step(1, 'Regisztráció a munkáltatói feltételek elfogadásával', async () => {
    await page.goto(`${app}/vedett-karrier/munkaltato`)
    await dismiss(page)
    await click(page, page.getByRole('link', { name: 'Munkáltatói regisztráció' }))
    await page.waitForURL(/\/munkaltato\/regisztracio$/)
    if (doAxe) await axeCheck(page, viewport, w.key, 'regisztráció')
    await fill(page, page.locator('#vk-org-name'), ORG)
    await fill(page, page.locator('#vk-contact-email'), emp.email)
    await fill(page, page.locator('#vk-website'), 'https://e2e-szintetikus.invalid')
    const terms = page.locator('input[name="terms_accepted"]')
    expect(!(await terms.isChecked()), 'a feltételek előre be vannak jelölve')
    await click(page, terms)
    await click(page, page.getByRole('button', { name: /Regisztráció beküldése/ }))
    await page.waitForURL(/\/vedett-karrier\/munkaltato$/, { timeout: 20000 })
    await page.getByText('A munkáltatói fiókod jóváhagyásra vár.').waitFor()
    const legal = (await db.query(`select count(*)::int n from vk_legal_events where user_id=$1 and event_type='employer_terms_accepted'`, [emp.id]).catch(() => ({ rows: [{ n: -1 }] }))).rows[0].n
    expect(legal !== 0, 'a feltételek elfogadása nincs naplózva')
  })

  await step(2, 'Függő fiók: nincs telephely-/munkakör-létrehozás és publikálás (UI + PostgREST)', async () => {
    expect(!(await page.locator('#vk-workplace-name').isVisible().catch(() => false)), 'függő állapotban telephely-űrlap látszik')
    await page.goto(`${app}/vedett-karrier/munkaltato/munkakorok/new`)
    expect(!(await page.locator('#title').isVisible().catch(() => false)), 'függő munkáltató munkakör-űrlapot kapott')
    await page.goto(`${app}/vedett-karrier/munkaltato/lehetosegek/new?jobRoleId=${actors.otherRole.roleId}`)
    expect((await text(page)).includes('nem jóváhagyott'), 'függő munkáltató lehetőség-űrlapot kapott')
    const eid = (await db.query(`select id from vk_employers where owner_user_id=$1`, [emp.id])).rows[0].id
    S.employerId = eid
    const r = await emp.c.from('vk_job_roles').insert({ vk_employer_id: eid, title_hu: 'tiltott' })
    expect(!!r.error, 'függő munkáltató PostgREST-en munkakört hozott létre')
    const o = await emp.c.from('vk_opportunities').insert({ vk_employer_id: eid, job_role_id: actors.otherRole.roleId, description_hu: 'tiltott lehetőség', application_method: 'EMAIL' })
    expect(!!o.error, 'függő munkáltató PostgREST-en lehetőséget hozott létre')
  })

  await step(3, 'Adminisztrátori jóváhagyás (szintetikus admin, admin felület)', async () => {
    await adminDecide(adm, ORG, 'Jóváhagyás')
    await adm.locator('li').filter({ hasText: ORG }).first().getByText('Jóváhagyott').first().waitFor({ timeout: 10000 })
  })

  await step(4, 'Szervezeti profil a munkáltatói felületen', async () => {
    await page.goto(`${app}/vedett-karrier/munkaltato`)
    const prof = page.getByTestId('vk-org-profile')
    await prof.waitFor()
    const t = await prof.innerText()
    expect(t.includes(ORG) && t.includes('https://e2e-szintetikus.invalid') && t.includes(emp.email), 'a szervezeti profil adatai hiányoznak')
    await page.getByText('Jóváhagyott').first().waitFor()
    if (doAxe) await axeCheck(page, viewport, w.key, 'munkáltatói felület')
  })

  await step(5, 'Telephely felvétele', async () => {
    await fill(page, page.locator('#vk-workplace-name'), WP)
    await fill(page, page.locator('#vk-workplace-city'), 'Szintetikusváros')
    await click(page, page.getByRole('button', { name: /Telephely hozzáadása/ }))
    await page.getByText(`Telephely mentve: ${WP}`).waitFor({ timeout: 15000 })
  })

  await step(6, 'Munkakör létrehozása és alapadatok (varázsló 1. lépés)', async () => {
    await click(page, page.getByRole('link', { name: '+ Új munkakör feltérképezése' }))
    await page.waitForURL(/munkakorok\/new$/)
    await fill(page, page.locator('#title'), TITLE)
    await click(page, page.getByRole('button', { name: /Munkakör létrehozása/ }))
    await page.waitForURL(/\/munkakorok\/([0-9a-f-]{36})\/szerkesztes/, { timeout: 20000 })
    S.roleId = page.url().match(/munkakorok\/([0-9a-f-]{36})/)[1]
    await select(page, page.locator('#workplace'), { label: `${WP} – Szintetikusváros` })
    const fam = await page.locator('#family option').evaluateAll(os => os.map(o => o.value).filter(Boolean))
    expect(fam.length > 0, 'nincs választható munkakörcsalád')
    await select(page, page.locator('#family'), fam[idx % fam.length])
    await fill(page, page.locator('#summary'), `Szintetikus, tényszerű összefoglaló: ${w.title}.`)
    await fill(page, page.getByLabel('1. feladat'), 'Szintetikus fő feladat')
    await click(page, page.getByText('Részmunkaidő'))
    await click(page, page.getByRole('button', { name: /Mentés és tovább/ }))
    await page.getByRole('heading', { name: /^2\. / }).waitFor({ timeout: 15000 })
  })

  await step(7, `Vezetett környezeti felmérés: ${plan.rows.length} érték, ${plan.marks.size} „nem tudjuk / helyzettől függ” (automatikus mentés)`, async () => {
    let notesDone = false
    for (let s = 2; s <= 6; s++) {
      const cards = page.getByTestId('vk-dimension-card')
      await cards.first().waitFor({ timeout: 15000 })
      await dismiss(page)
      if (doAxe && s === 2) await axeCheck(page, viewport, w.key, 'varázsló 2. lépés')
      const codes = await cards.evaluateAll(els => els.map(e => e.getAttribute('data-subdimension')))
      for (const code of codes) {
        const sub = SUBS.find(x => x.code === code)
        const card = page.locator(`[data-testid="vk-dimension-card"][data-subdimension="${code}"]`)
        if (plan.valueOf.has(code)) {
          const v = plan.valueOf.get(code)
          const input = card.locator(inputSel(sub, v))
          counter.answerClicks++
          await postDone(page, () => click(page, card.locator('label').filter({ has: page.locator(inputSel(sub, v)) })))
          await card.getByRole('status').filter({ hasNotText: 'Mentés…' }).waitFor({ timeout: 15000 })
          expect((await card.getByRole('alert').count()) === 0, `${code}: mentési hiba`)
          expect(await input.isChecked(), `${code}: a választás nem maradt kijelölve`)
          if (!notesDone) {
            // belső megjegyzés + nyilvános magyarázat + ellenőrzött adat az első megadott értékhez
            const det = card.getByTestId('vk-dimension-details')
            await click(page, det.locator('summary'))
            await postDone(page, () => click(page, det.getByRole('checkbox')))
            await det.getByTestId('vk-details-status').filter({ hasText: '✓ Kiegészítés mentve' }).waitFor({ timeout: 15000 })
            await fill(page, det.getByLabel(/Nyilvános magyarázat/), NOTE_PUB)
            await fill(page, det.getByLabel(/Belső megjegyzés/), NOTE_INT)
            await postDone(page, () => click(page, det.getByRole('button', { name: 'Megjegyzések mentése' })))
            await det.getByTestId('vk-details-status').filter({ hasText: '✓ Kiegészítés mentve' }).waitFor({ timeout: 15000 })
            // módosítás: másik értékre váltás – a megjegyzések és az „ellenőrzött” jelölés NEM vész el (gyökérok-javítás)
            const dom = sub.value_type === 'ordinal' ? [1, 2, 3, 4, 5] : sub.value_type === 'boolean' ? [true, false] : sub.value_type === 'categorical' ? sub.categorical_options : sub.frequency_options
            const other = dom.find(x => String(x) !== String(v))
            await postDone(page, () => click(page, card.locator('label').filter({ has: page.locator(inputSel(sub, other)) })))
            await card.getByRole('status').filter({ hasNotText: 'Mentés…' }).waitFor({ timeout: 15000 })
            plan.valueOf.set(code, other)
            const r = (await db.query(`select employer_note, public_context_note, data_source from job_role_env_values where job_role_id=$1 and sub_dimension_code=$2`, [S.roleId, code])).rows[0]
            expect(r?.employer_note === NOTE_INT && r?.public_context_note === NOTE_PUB && r?.data_source === 'CONFIRMED',
              `értékmódosítás után elveszett a kiegészítés: ${JSON.stringify(r)}`)
            S.noteCode = code; notesDone = true
          }
        } else if (plan.marks.has(code)) {
          const reason = plan.marks.get(code)
          counter.answerClicks++
          await postDone(page, () => click(page, card.getByRole('button', { name: reason === 'varies' ? 'Helyzettől függ' : 'Nem tudjuk' })))
          await card.getByText(/^Jelölve\./).waitFor({ timeout: 15000 })
          expect((await card.getByRole('alert').count()) === 0, `${code}: jelölési hiba`)
          // érték nélkül nincs kiegészítő panel (a megjegyzés az értékhez tartozik)
          expect((await card.getByTestId('vk-dimension-details').count()) === 0, `${code}: érték nélkül is megjelent a megjegyzés-panel`)
        }
      }
      await click(page, page.getByRole('button', { name: /Következő/ }))
      await page.getByRole('heading', { name: new RegExp(`^${s + 1}\\. `) }).waitFor({ timeout: 15000 })
      const top = await page.evaluate(() => window.scrollY)
      expect(top < 50, `lépésváltás után nem a lap tetején vagyunk (scrollY=${top})`)
    }
    if (plan.rows.length === 0) expect(!notesDone, 'üres forgatókönyv')
  })

  await step(8, 'Adatbázis-perzisztencia és újratöltés utáni visszaolvasás (értékek, jelölések, belső megjegyzés)', async () => {
    const vals = (await db.query(`select sub_dimension_code c, ordinal_value o, categorical_value k, boolean_value b, frequency_value f, data_source ds from job_role_env_values where job_role_id=$1`, [S.roleId])).rows
    const unk = (await db.query(`select sub_dimension_code c, reason from vk_job_role_env_unknowns where job_role_id=$1`, [S.roleId])).rows
    expect(vals.length === plan.rows.length, `mentett értékek: ${vals.length}, várt: ${plan.rows.length}`)
    for (const v of vals) expect(String(v.o ?? v.k ?? v.b ?? v.f) === String(plan.valueOf.get(v.c)), `${v.c}: a mentett érték eltér`)
    expect(unk.length === plan.marks.size && unk.every(u => plan.marks.get(u.c) === u.reason), `jelölések: ${unk.length}, várt: ${plan.marks.size}`)
    // a varázsló a lépést háttérben menti: megvárjuk, amíg az adatbázisban is a 7. lépés szerepel, majd újratöltünk
    for (let i = 0; i < 50 && (await db.query(`select last_saved_step from vk_job_roles where id=$1`, [S.roleId])).rows[0].last_saved_step !== 7; i++) await page.waitForTimeout(200)
    await page.reload()
    await page.getByRole('heading', { name: /^7\. / }).waitFor()     // a varázsló ott folytatódik, ahol abbamaradt
    const sample = [...plan.valueOf.keys()].filter((_, i) => i % 7 === 0).concat([...plan.marks.keys()].filter((_, i) => i % 5 === 0))
    for (let s = 2; s <= 6; s++) {
      const inStep = sample.filter(c => STEP_OF.get(c) === s)
      if (!inStep.length) continue
      await click(page, page.getByRole('button', { name: new RegExp(`^${s}\\.(\\s|$)`) }))
      for (const code of inStep) {
        const sub = SUBS.find(x => x.code === code)
        const card = page.locator(`[data-testid="vk-dimension-card"][data-subdimension="${code}"]`)
        await card.waitFor()
        if (plan.valueOf.has(code)) expect(await card.locator(inputSel(sub, plan.valueOf.get(code))).isChecked(), `${code}: újratöltés után nincs kijelölve`)
        else expect(await card.getByRole('button', { name: plan.marks.get(code) === 'varies' ? 'Helyzettől függ' : 'Nem tudjuk' }).getAttribute('aria-pressed') === 'true', `${code}: a jelölés elveszett`)
      }
    }
    if (S.noteCode) {
      await click(page, page.getByRole('button', { name: new RegExp(`^${STEP_OF.get(S.noteCode)}\\.(\\s|$)`) }))
      const det = page.locator(`[data-testid="vk-dimension-card"][data-subdimension="${S.noteCode}"]`).getByTestId('vk-dimension-details')
      expect(await det.getByLabel(/Belső megjegyzés/).inputValue() === NOTE_INT, 'a belső megjegyzés nem olvasható vissza a tulajdonosi szerkesztőben')
      expect(await det.getByRole('checkbox').isChecked(), 'az „ellenőrzött” jelölés nem olvasható vissza')
    }
  })

  await step(9, `Kitöltöttség és adatminőség-jelzés (várt: ${pct}%, ${w.expectLevel})`, async () => {
    const q = assessQuality([...plan.valueOf.entries()].map(([c, v]) => { const r = expectedRows.get(c); const s = SUBS.find(x => x.code === c); return { ...r, ordinal_value: s.value_type === 'ordinal' ? v : null, categorical_value: s.value_type === 'categorical' ? v : null, boolean_value: s.value_type === 'boolean' ? v : null, frequency_value: s.value_type === 'frequency' ? v : null } }), SUBS, [...plan.marks.keys()])
    expect(q.level === w.expectLevel, `a számított szint (${q.level}) eltér a forgatókönyvétől (${w.expectLevel})`)
    const head = Number(((await page.getByText(/\d+% kitöltve/).first().textContent()) ?? '').match(/(\d+)%/)?.[1])
    expect(head === pct, `a fejléc kitöltöttsége ${head}%, várt ${pct}%`)
    await page.getByText('nem a munkahely minőségét és nem alkalmasságot').first().waitFor()
    await click(page, page.getByRole('button', { name: /^7\.(\s|$)/ }))
    const panel = page.locator('section[aria-labelledby="vk-quality"]')
    await panel.waitFor()
    const t = await panel.innerText()
    expect(t.includes(QUALITY_LEVEL_HU[w.expectLevel].title), `az adatminőség-jelzés nem „${QUALITY_LEVEL_HU[w.expectLevel].title}”: ${t.slice(0, 120)}`)
    expect(t.includes(`${plan.rows.length} / ${SUBS.length} körülmény megadva`), 'a megadott körülmények száma hibás')
    if (plan.marks.size) expect(t.includes('nem tudja vagy helyzettől függ'), 'a jelölt bizonytalan válaszok nem jelennek meg a minőségjelzésben')
    expect(!/pontszám|alkalmas(?!ság)|rangsor/i.test(t), 'a minőségjelzés pontszámot/alkalmasságot sugall')
    if (doAxe) await axeCheck(page, viewport, w.key, 'varázsló 7. lépés')
  })

  await step(10, 'Előnézet: a nyilvános nézet a belső megjegyzés nélkül', async () => {
    await click(page, page.getByRole('link', { name: 'Előnézet: így látják az álláskeresők' }))
    await page.waitForURL(/elonezet=1/)
    await page.getByText('Előnézet: így látják az álláskeresők.').waitFor()
    expect(!(await text(page)).includes(NOTE_INT), 'az előnézet látható szövegében megjelent a belső megjegyzés')
    // teljes betöltés: a kliensoldali navigáció a szerkesztő (tulajdonosi) oldal beágyazott adatait a DOM-ban hagyja,
    // ezért a szerver által küldött előnézeti HTML-t külön, tisztán ellenőrizzük
    await page.reload()
    const html = await page.content()
    expect(!html.includes(NOTE_INT) && !html.includes('BELSO-'), 'az előnézetben megjelent a belső megjegyzés')
    if (S.noteCode) expect(html.includes(NOTE_PUB), 'az előnézetből hiányzik a nyilvános magyarázat')
    if (plan.marks.size) expect((await text(page)).includes('érdemes rákérdezni'), 'a „nem tudjuk / helyzettől függ” jelölés nem látszik az előnézetben')
    expect(!(await page.getByTestId('vk-role-lifecycle').count()), 'az előnézetben tulajdonosi elemek látszanak')
    if (doAxe) await axeCheck(page, viewport, w.key, 'előnézet')
    await click(page, page.getByRole('link', { name: 'Vissza a szerkesztéshez' }))   // a felület saját visszaútja (nem böngésző-vissza)
    await page.waitForURL(/szerkesztes$/)
  })

  await step(11, activatable ? 'Aktiválás (a kapu teljesül)' : `Aktiválás tiltva (kitöltöttség ${pct}% < 80%) – helyes kapu`, async () => {
    // a visszalépés teljes betöltés: a varázsló az utoljára mentett lépésnél nyílik – az ellenőrző lépésre a lépésjelzővel megyünk
    await page.getByTestId('vk-dimension-card').or(page.getByRole('heading', { name: /^\d\. / })).first().waitFor()
    await click(page, page.getByRole('button', { name: /^7\.(\s|$)/ }))
    await page.getByRole('heading', { name: /^7\. / }).waitFor()
    const btn = page.getByRole('button', { name: 'Munkakör aktiválása' })
    if (activatable) {
      await postDone(page, () => click(page, btn))
      await page.getByText('✓ A munkakör sikeresen aktiválva.').waitFor({ timeout: 20000 })
      expect((await db.query(`select status from vk_job_roles where id=$1`, [S.roleId])).rows[0].status === 'active', 'a munkakör nem aktív az adatbázisban')
    } else {
      expect(await btn.isDisabled(), 'nem aktiválható munkakörnél az aktiválógomb nem tiltott')
      expect((await text(page)).includes('VKMM profil kitöltése'), 'a hiányzó feltétel nincs megnevezve')
      expect((await db.query(`select status from vk_job_roles where id=$1`, [S.roleId])).rows[0].status === 'draft', 'a munkakör nem piszkozat')
    }
  })

  await step(12, 'Nyilvános nézet (bejelentkezés nélkül) és munkakereső kompatibilitási oldala: belső megjegyzés sehol', async () => {
    const pub = await anonStatus(anon, `/vedett-karrier/munkaltato/munkakorok/${S.roleId}`)
    if (activatable) {
      expect(pub.status === 200, `az aktív munkakör nyilvánosan nem elérhető (${pub.status})`)
      expect(!pub.html.includes(NOTE_INT), 'a nyilvános nézetben megjelent a belső megjegyzés')
      if (S.noteCode) expect(pub.html.includes(NOTE_PUB), 'a nyilvános magyarázat hiányzik')
      const r = await seekerPage.goto(`${app}/vedett-karrier/kompatibilitas/${S.roleId}`)
      await seekerPage.waitForLoadState('networkidle').catch(() => {})
      const c = await seekerPage.content()
      expect(r.status() === 200 && /Kompatibilit/.test(c), `a kompatibilitási oldal nem töltődött be (${r.status()})`)
      expect(!c.includes(NOTE_INT) && !c.includes('BELSO-'), 'a kompatibilitási oldalon megjelent a belső megjegyzés')
      if (idx === 0) await axeCheck(seekerPage, viewport, w.key, 'kompatibilitási oldal (munkakereső)')
    } else {
      expect(pub.status === 404, `a piszkozat nyilvánosan elérhető (${pub.status})`)
    }
    const api = await actors.anonClient.from('job_role_env_values').select('employer_note').eq('job_role_id', S.roleId)
    expect(!!api.error || (api.data ?? []).every(x => !x.employer_note), 'PostgREST-en a belső megjegyzés olvasható')
  })

  await step(13, 'Lehetőség létrehozása és publikálása', async () => {
    await page.goto(`${app}/vedett-karrier/munkaltato/munkakorok/${S.roleId}`)
    if (doAxe) await axeCheck(page, viewport, w.key, 'munkakör kezelése')
    await click(page, page.getByRole('link', { name: /Új álláslehetőség ehhez a munkakör/ }))
    await page.waitForURL(/lehetosegek\/new/)
    if (doAxe) await axeCheck(page, viewport, w.key, 'új lehetőség')
    await fill(page, page.locator('#description_hu'), `E2E-SZINTETIKUS lehetőség ${w.key} ${RUN}.`)
    await select(page, page.locator('#application_method'), 'EMAIL')
    await fill(page, page.locator('#application_email'), emp.email)
    await click(page, page.getByRole('button', { name: /Lehetőség mentése/ }))
    await page.waitForURL(/\/lehetosegek\/([0-9a-f-]{36})$/, { timeout: 20000 })
    S.oppId = page.url().match(/lehetosegek\/([0-9a-f-]{36})/)[1]
    await click(page, page.getByRole('button', { name: /Aktiválás \(nyilvánosra\)/ }))
    await page.getByText('A lehetőség aktív és nyilvános.').waitFor({ timeout: 20000 })
    if (doAxe) await axeCheck(page, viewport, w.key, 'lehetőség kezelése')
    const pub = await anonStatus(anon, `/vedett-karrier/lehetosegek/${S.oppId}`)
    expect(pub.status === 200 && pub.html.includes(`E2E-SZINTETIKUS lehetőség ${w.key}`), 'a publikált lehetőség nem látszik')
  }, { na: activatable ? null : 'nem aktiválható munkakör – lehetőség nem hozható létre (ellenőrizve a 19. lépésben)' })

  await step(14, 'Lehetőség módosítása', async () => {
    await click(page, page.getByRole('link', { name: 'Módosítás' }))
    await page.waitForURL(/szerkesztes$/)
    if (doAxe) await axeCheck(page, viewport, w.key, 'lehetőség módosítása')
    expect((await page.locator('#description_hu').inputValue()).includes(`lehetőség ${w.key}`), 'a módosító űrlap nem a mentett adatokkal töltődött be')
    await fill(page, page.locator('#description_hu'), `E2E-SZINTETIKUS módosított leírás ${w.key} ${RUN}.`)
    await click(page, page.getByRole('button', { name: 'Módosítások mentése' }))
    await page.getByText('A módosítások mentve.').waitFor({ timeout: 20000 })
    const pub = await anonStatus(anon, `/vedett-karrier/lehetosegek/${S.oppId}`)
    expect(pub.html.includes(`módosított leírás ${w.key}`), 'a módosítás nem jelent meg nyilvánosan')
  }, { na: activatable ? null : 'nincs lehetőség' })

  await step(15, 'Lehetőség szüneteltetése és újraaktiválása', async () => {
    await click(page, page.getByRole('button', { name: 'Szüneteltetés' }))
    await page.getByText(/A lehetőség szüneteltetve/).waitFor({ timeout: 20000 })
    expect((await anonStatus(anon, `/vedett-karrier/lehetosegek/${S.oppId}`)).status === 404, 'a szüneteltetett lehetőség nyilvános')
    await click(page, page.getByRole('button', { name: /Aktiválás \(nyilvánosra\)/ }))
    await page.getByText('A lehetőség aktív és nyilvános.').waitFor({ timeout: 20000 })
    expect((await anonStatus(anon, `/vedett-karrier/lehetosegek/${S.oppId}`)).status === 200, 'az újraaktivált lehetőség nem nyilvános')
  }, { na: activatable ? null : 'nincs lehetőség' })

  await step(16, 'Másik munkáltató: nem éri el és nem módosíthatja (URL-manipuláció + PostgREST)', async () => {
    const r1 = await otherPage.goto(`${app}/vedett-karrier/munkaltato/munkakorok/${S.roleId}/szerkesztes`)
    expect(r1.status() === 404 && !(await otherPage.locator('#workplace').count()), `idegen munkakör szerkesztője megnyílt (${r1.status()})`)
    if (!activatable) { const r = await otherPage.goto(`${app}/vedett-karrier/munkaltato/munkakorok/${S.roleId}`); expect(r.status() === 404, 'idegen piszkozat látható') }
    else {
      await otherPage.goto(`${app}/vedett-karrier/munkaltato/munkakorok/${S.roleId}`)
      expect(!(await otherPage.getByTestId('vk-role-lifecycle').count()) && !(await otherPage.getByRole('button', { name: /Szüneteltetés|Archiválás/ }).count()), 'idegen munkakör kezelőgombjai látszanak')
      for (const p of [`/vedett-karrier/munkaltato/lehetosegek/${S.oppId}`, `/vedett-karrier/munkaltato/lehetosegek/${S.oppId}/szerkesztes`]) {
        const r = await otherPage.goto(`${app}${p}`); expect(r.status() === 404, `${p}: idegen lehetőség elérhető (${r.status()})`)
      }
    }
    await otherPage.goto(`${app}/vedett-karrier/munkaltato/lehetosegek/new?jobRoleId=${S.roleId}`)
    expect((await text(otherPage)).includes('nem található, nem a tiéd'), 'idegen munkakörhöz lehetőség-űrlap nyílt')
    const before = (await db.query(`select title_hu, status from vk_job_roles where id=$1`, [S.roleId])).rows[0]
    await other.c.from('vk_job_roles').update({ title_hu: 'FELTÖRT', status: 'archived' }).eq('id', S.roleId)
    await other.c.from('job_role_env_values').update({ employer_note: 'FELTÖRT' }).eq('job_role_id', S.roleId)
    if (S.oppId) await other.c.from('vk_opportunities').update({ status: 'closed', description_hu: 'FELTÖRT lehetőség' }).eq('id', S.oppId)
    const after = (await db.query(`select title_hu, status from vk_job_roles where id=$1`, [S.roleId])).rows[0]
    const notes = (await db.query(`select count(*)::int n from job_role_env_values where job_role_id=$1 and employer_note='FELTÖRT'`, [S.roleId])).rows[0].n
    const opp = S.oppId ? (await db.query(`select status from vk_opportunities where id=$1`, [S.oppId])).rows[0].status : 'active'
    expect(after.title_hu === before.title_hu && after.status === before.status && notes === 0 && opp === 'active', 'a másik munkáltató PostgREST-en módosította az adatokat')
    const own = await other.c.from('job_role_env_values').select('sub_dimension_code').eq('job_role_id', S.roleId)
    expect(activatable || (own.data ?? []).length === 0, 'a másik munkáltató látja az idegen piszkozat adatait')
  }, { always: false })

  await step(17, 'Munkakör szüneteltetése: a Térkép és a lehetőség nem nyilvános; a lehetőség nem aktiválható', async () => {
    await page.goto(`${app}/vedett-karrier/munkaltato/munkakorok/${S.roleId}`)
    await click(page, page.getByRole('button', { name: 'Szüneteltetés' }))
    await page.getByText(/A munkakör szüneteltetve/).waitFor({ timeout: 20000 })
    await page.getByRole('heading', { name: 'Állapot: Szüneteltetve' }).waitFor()
    expect((await anonStatus(anon, `/vedett-karrier/munkaltato/munkakorok/${S.roleId}`)).status === 404, 'a szüneteltetett munkakör nyilvános')
    expect((await anonStatus(anon, `/vedett-karrier/lehetosegek/${S.oppId}`)).status === 404, 'a szüneteltetett munkakör lehetősége nyilvános')
    await click(page, page.getByRole('link', { name: new RegExp(`${w.title}`) }).first())
    await page.waitForURL(/lehetosegek\/[0-9a-f-]{36}$/)
    await click(page, page.getByRole('button', { name: /Aktiválás \(nyilvánosra\)/ }))
    await page.getByText(/Az aktiválás nem sikerült/).waitFor({ timeout: 20000 })
    expect((await anonStatus(anon, `/vedett-karrier/lehetosegek/${S.oppId}`)).status === 404, 'szüneteltetett munkakörnél a lehetőség aktiválható volt')
  }, { na: activatable ? null : 'nem aktív munkakör nem szüneteltethető' })

  await step(18, 'Munkakör újraaktiválása, majd a lehetőség újraaktiválása', async () => {
    await page.goto(`${app}/vedett-karrier/munkaltato/munkakorok/${S.roleId}`)
    await click(page, page.getByRole('button', { name: 'Újraaktiválás' }))
    await page.getByText(/A munkakör újra aktív/).waitFor({ timeout: 20000 })
    expect((await anonStatus(anon, `/vedett-karrier/munkaltato/munkakorok/${S.roleId}`)).status === 200, 'az újraaktivált munkakör nem nyilvános')
    await click(page, page.getByRole('link', { name: new RegExp(`${w.title}`) }).first())
    await click(page, page.getByRole('button', { name: /Aktiválás \(nyilvánosra\)/ }))
    await page.getByText('A lehetőség aktív és nyilvános.').waitFor({ timeout: 20000 })
    expect((await anonStatus(anon, `/vedett-karrier/lehetosegek/${S.oppId}`)).status === 200, 'a lehetőség nem nyilvános újra')
  }, { na: activatable ? null : 'nem aktív munkakör' })

  await step(19, activatable ? 'Archiválás: végleges, csak olvasható, a lehetőség lezárul' : 'Lehetőség nem hozható létre nem aktív munkakörhöz; archiválás piszkozatból', async () => {
    if (!activatable) {
      await page.goto(`${app}/vedett-karrier/munkaltato/lehetosegek/new?jobRoleId=${S.roleId}`)
      expect((await text(page)).includes('nem aktív'), 'nem aktív munkakörhöz lehetőség-űrlap nyílt')
    }
    await page.goto(`${app}/vedett-karrier/munkaltato/munkakorok/${S.roleId}`)
    page.once('dialog', d => d.accept())
    await click(page, page.getByRole('button', { name: 'Archiválás' }))
    await page.getByText(/A munkakör archiválva/).waitFor({ timeout: 20000 })
    await page.getByRole('heading', { name: 'Állapot: Archivált' }).waitFor()
    expect((await db.query(`select status from vk_job_roles where id=$1`, [S.roleId])).rows[0].status === 'archived', 'nem archivált az adatbázisban')
    if (S.oppId) expect((await db.query(`select status from vk_opportunities where id=$1`, [S.oppId])).rows[0].status === 'closed', 'a lehetőség nem zárult le')
    expect((await anonStatus(anon, `/vedett-karrier/munkaltato/munkakorok/${S.roleId}`)).status === 404, 'az archivált munkakör nyilvános')
    await page.goto(`${app}/vedett-karrier/munkaltato/munkakorok/${S.roleId}/szerkesztes`)
    await page.getByText('Ez a munkakör archivált, ezért nem szerkeszthető.').waitFor()
    expect(!(await page.locator('[data-testid="vk-dimension-card"]').count()), 'az archivált munkakör szerkeszthető')
  })

  metrics.push({ viewport, scenario: w.key, coverage: w.coverage, values: plan.rows.length, uncertain_marks: plan.marks.size, completion_pct: pct, quality: w.expectLevel,
    activated: activatable, lifecycle_steps_passed: st.steps, clicks_total: counter.clicks, answer_clicks: counter.answerClicks, clicks_excluding_answers: counter.clicks - counter.answerClicks,
    fields_filled: counter.fills, server_posts: counter.posts, seconds: Math.round((Date.now() - t0) / 1000) })
  await page.context().close()
}

// ─────────────────────────────────────────────────────────────────────────────
// Globális negatív ellenőrzések (nézetenként egyszer)
// ─────────────────────────────────────────────────────────────────────────────
async function globalNegatives(viewport, actors) {
  const { adm, anon, other, otherPage, seeker } = actors
  const g = async (name, fn) => {
    try { await fn(); results.push({ viewport, scenario: '(globális)', name, status: 'PASS' }); console.log(`PASS  ${viewport}/globális ${name}`) }
    catch (e) { fail++; results.push({ viewport, scenario: '(globális)', name, status: 'FAIL', error: String(e?.message ?? e).slice(0, 600) }); console.log(`FAIL  ${viewport}/globális ${name}: ${String(e?.message ?? e).slice(0, 300)}`) }
  }
  await g('Szerverművelet-paraméter átírása: másik munkáltató munkakörébe nem ír (saveJobRoleDimension, saveJobRoleDimensionDetails)', async () => {
    const victim = actors.otherRole.victimRoleId
    const before = (await db.query(`select count(*)::int n from job_role_env_values where job_role_id=$1`, [victim])).rows[0].n
    await otherPage.goto(`${app}/vedett-karrier/munkaltato/munkakorok/${actors.otherRole.draftRoleId}/szerkesztes`)
    await otherPage.getByRole('heading', { name: /^\d\. / }).first().waitFor()
    await settleConsent(otherPage)
    // F30: a lépésváltás a háttérben elmenti az aktuális lépést (saveWizardStep – a törzsében szintén a munkakör-azonosító).
    // Lassú gépen ez a kérés az átírás telepítése UTÁN indulhatott: az átírás és a válaszvárakozás ezt fogta meg (csendben
    // elutasítva, hibajelzés nélkül) a dimenziómentés helyett. Ezért a lépésmentést az átírás előtt megvárjuk.
    const step2 = otherPage.getByRole('heading', { name: /^2\. / })
    if (!(await step2.isVisible())) await postDone(otherPage, () => otherPage.getByRole('button', { name: /^2\.(\s|$)/ }).click())   // lépésváltás → lépésmentés
    await step2.waitFor()
    let rewritten = 0
    await otherPage.route('**/*', async route => {
      const req = route.request()
      const body = req.method() === 'POST' ? req.postData() : null
      if (body && body.includes(actors.otherRole.draftRoleId)) { rewritten++; return route.continue({ postData: body.split(actors.otherRole.draftRoleId).join(victim) }) }
      return route.continue()
    })
    const card = otherPage.getByTestId('vk-dimension-card').first()
    const seen = []   // F30: diagnosztika – a válasz státusza és az átírás ténye
    const onResp = (r) => { if (r.request().method() === 'POST' && r.url().startsWith(app)) seen.push(r.status()) }
    otherPage.on('response', onResp)
    // csak a dimenziómentés válasza számít (az átírt kérés: a törzsben az aldimenzió-kód is szerepel)
    const code = await card.getAttribute('data-subdimension').catch(() => null)
    const [resp] = await Promise.all([
      otherPage.waitForResponse(x => x.request().method() === 'POST' && x.url().startsWith(app) && (!code || (x.request().postData() ?? '').includes(code)), { timeout: 30000 }),
      card.locator('label:has(input[type="radio"])').first().click(),
    ])
    seen.push(`dim:${resp.status()}`)
    try { await card.getByRole('alert').waitFor({ timeout: 15000 }) }   // az elutasított mentés hibát jelez (a státuszsor ilyenkor üres)
    catch (e) {
      const txt = (await card.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)
      const checked = await card.locator('input[type="radio"]:checked').count().catch(() => -1)
      // a diagnosztika az ELSŐ sorba kerül (a futtatói összesítő csak az első sort mutatja)
      throw new Error(`nincs hibajelzés 15 s-on belül [átírt kérés: ${rewritten}, POST-válaszok: ${seen.join(',')}, kijelölt rádió: ${checked}, kártya: „${txt}”] – ${String(e.message).split('\n')[0]}`)
    } finally { otherPage.off('response', onResp) }
    await otherPage.unroute('**/*')
    const after = (await db.query(`select count(*)::int n from job_role_env_values where job_role_id=$1`, [victim])).rows[0].n
    expect(rewritten >= 1, 'a kérés átírása nem történt meg')
    expect(after === before, `a másik munkáltató munkakörébe írt a szerverművelet (${before} → ${after})`)
    expect((await card.getByRole('alert').count()) === 1, 'az elutasított mentés nem jelzett hibát a felületen')
  })
  await g('A munkáltató nem látja a munkakereső profilját (PostgREST + böngésző)', async () => {
    for (const t of ['career_profiles', 'career_profile_dimensions', 'vk_compatibility_results']) {
      const r = await other.c.from(t).select('*').limit(50)
      expect(!!r.error || !(r.data ?? []).some(x => x.user_id === seeker.id || x.career_profile_id === actors.seekerProfileId), `${t}: a munkáltató látja a munkakereső adatait`)
    }
    await otherPage.goto(`${app}/vedett-karrier/munkaprofil`, { waitUntil: 'networkidle' })   // átirányítás után olvasunk (versenyhelyzet volt: page.content navigáció közben)
    const html = await otherPage.content()
    expect(!html.includes(actors.seekerMarker), 'a munkáltató böngészőjében megjelent a munkakereső megjegyzése')
  })
  await g('Felfüggesztett munkáltató nem publikálhat és nem módosíthat (UI + PostgREST), a tartalma nem nyilvános', async () => {
    const sus = actors.suspended
    await adminDecide(adm, sus.org, 'Felfüggesztés', 'E2E-SZINTETIKUS felfüggesztési teszt.')
    await adm.locator('li').filter({ hasText: sus.org }).first().getByText('Felfüggesztett').first().waitFor({ timeout: 10000 })
    const p = actors.suspendedPage
    await p.goto(`${app}/vedett-karrier/munkaltato`)
    await p.getByText('A munkáltatói fiók fel van függesztve.').waitFor()
    await p.goto(`${app}/vedett-karrier/munkaltato/munkakorok/new`); expect(!(await p.locator('#title').count()), 'felfüggesztve is létrehozható munkakör')
    await p.goto(`${app}/vedett-karrier/munkaltato/munkakorok/${sus.roleId}/szerkesztes`); expect(!(await p.locator('[data-testid="vk-dimension-card"], #workplace').count()), 'felfüggesztve is szerkeszthető')
    await p.goto(`${app}/vedett-karrier/munkaltato/lehetosegek/${sus.oppId}`)
    expect(!(await p.getByRole('button', { name: /Aktiválás|Szüneteltetés|lezárása/ }).count()) && !(await p.getByRole('link', { name: 'Módosítás' }).count()), 'felfüggesztve is kezelhető a lehetőség')
    await p.goto(`${app}/vedett-karrier/munkaltato/lehetosegek/${sus.oppId}/szerkesztes`); expect((await text(p)).includes('nem módosítható'), 'felfüggesztve is módosítható a lehetőség')
    await p.goto(`${app}/vedett-karrier/munkaltato/munkakorok/${sus.roleId}`)
    expect(!(await p.getByRole('button', { name: /Szüneteltetés|Archiválás|Újraaktiválás/ }).count()), 'felfüggesztve is látszanak az életciklus-gombok')
    expect((await anonStatus(anon, `/vedett-karrier/lehetosegek/${sus.oppId}`)).status === 404, 'felfüggesztett munkáltató lehetősége nyilvános')
    expect((await anonStatus(anon, `/vedett-karrier/munkaltato/munkakorok/${sus.roleId}`)).status === 404, 'felfüggesztett munkáltató munkaköre nyilvános')
    const o = await sus.c.from('vk_opportunities').insert({ vk_employer_id: sus.employerId, job_role_id: sus.roleId, description_hu: 'tiltott lehetőség', application_method: 'EMAIL' })
    await sus.c.from('vk_opportunities').update({ description_hu: 'FELTÖRT' }).eq('id', sus.oppId)
    const d = (await db.query(`select description_hu from vk_opportunities where id=$1`, [sus.oppId])).rows[0].description_hu
    expect(!!o.error && d !== 'FELTÖRT', 'felfüggesztett munkáltató PostgREST-en írt')
    await adminDecide(adm, sus.org, 'Újraaktiválás')
    expect((await anonStatus(anon, `/vedett-karrier/lehetosegek/${sus.oppId}`)).status === 200, 'visszaállítás után sem nyilvános')
  })
}

// ─────────────────────────────────────────────────────────────────────────────
try {
  for (const viewport of VIEWPORTS) {
    const admU = await mkUser(`${viewport}-admin`); await db.query(`update profiles set role='admin' where id=$1`, [admU.id])
    const seeker = await mkUser(`${viewport}-seeker`)
    for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given']) { const r = await seeker.c.rpc('vk_record_legal_event', { p_event_type: e }); if (r.error) throw new Error(`${e}: ${r.error.message}`) }
    const cp = (await seeker.c.from('career_profiles').insert({ user_id: seeker.id }).select('id').single()).data
    const seekerMarker = `MUNKAKERESO-PRIVAT-${RUN}`
    const hi = SUBS.filter(s => s.comparison_type === 'HIGHER_IS_MORE_DEMANDING').slice(0, 4)
    await seeker.c.from('career_profile_dimensions').insert([
      ...hi.slice(0, 3).map(s => ({ career_profile_id: cp.id, sub_dimension_code: s.code, preferred_max_value: 3, acceptable_max_value: 4, user_note: seekerMarker })),
      { career_profile_id: cp.id, sub_dimension_code: hi[3].code, is_unknown: true, unknown_reason: 'depends' },
    ])
    const other = await approvedEmployerViaApi(`${viewport}-masik`, admU)
    const otherRole = await activeRoleViaApi(other, `Másik munkáltató aktív munkaköre ${RUN}`)
    otherRole.draftRoleId = (await other.c.from('vk_job_roles').insert({ vk_employer_id: other.employerId, workplace_id: other.workplaceId, title_hu: 'Másik munkáltató piszkozata' }).select('id').single()).data.id
    const victim = await approvedEmployerViaApi(`${viewport}-aldozat`, admU)
    otherRole.victimRoleId = (await victim.c.from('vk_job_roles').insert({ vk_employer_id: victim.employerId, workplace_id: victim.workplaceId, title_hu: 'Áldozat piszkozata' }).select('id').single()).data.id
    const suspended = await approvedEmployerViaApi(`${viewport}-felfuggesztett`, admU)
    Object.assign(suspended, await activeRoleViaApi(suspended, `Felfüggesztendő munkakör ${RUN}`))
    const actors = {
      adm: await newPage(viewport, admU.session), anon: await newPage(viewport, null), seekerPage: await newPage(viewport, seeker.session),
      other, otherPage: await newPage(viewport, other.session), otherRole, seeker, seekerProfileId: cp.id, seekerMarker,
      suspended, suspendedPage: await newPage(viewport, suspended.session), anonClient: createClient(api, anonKey, { auth: { persistSession: false } }),
    }
    const list = SYNTHETIC_WORKPLACES.filter(w => !ONLY || ONLY.includes(w.key))
    // F25.4: forgatókönyvenkénti izoláció – egy forgatókönyv előkészítési hibája (pl. GoTrue 504 a fiók létrehozásakor,
    // a korlátozott helyreállítás után is) FAIL-ként rögzül, és a következő forgatókönyv fut; nem szakítja meg a teljes futást
    for (const [i, w] of list.entries()) {
      try { await runScenario(viewport, w, i, actors) }
      catch (e) {
        fail++
        results.push({ viewport, scenario: w.key, no: 0, name: 'Forgatókönyv előkészítése (fiók, böngészőkontextus)', status: 'FAIL', error: String(e?.message ?? e).slice(0, 600), cause: e?.infra ? 'infrastruktúra (korlátozott helyreállítás után is)' : 'termék/teszt' })
        console.log(`FAIL  ${viewport}/${w.key} előkészítés: ${String(e?.message ?? e).slice(0, 300)}`)
      }
    }
    if (!NO_GLOBAL) await globalNegatives(viewport, actors)
  }
} catch (e) {
  fail++; results.push({ viewport: '-', scenario: '-', name: 'váratlan hiba', status: 'FAIL', error: String(e?.stack ?? e).slice(0, 800) }); console.log('FAIL váratlan hiba:', e)
} finally {
  await browser.close()
  for (const id of uids) await admin.auth.admin.deleteUser(id).catch(() => {})
  await db.end()
}
// F25.4: teljes leltár – minden nézet × előírt forgatókönyv megjelenik; ami nem futott, explicit SKIP (nem tűnik el csendben)
const PLANNED = SYNTHETIC_WORKPLACES.filter(w => !ONLY || ONLY.includes(w.key)).map(w => w.key)
for (const viewport of VIEWPORTS) for (const key of PLANNED) {
  if (!results.some(r => r.viewport === viewport && r.scenario === key)) { fail++; results.push({ viewport, scenario: key, no: 0, name: 'Forgatókönyv nem futott', status: 'SKIP', reason: 'egy megelőző, nézetszintű hiba miatt nem indult' }) }
}
const inventory = VIEWPORTS.flatMap(viewport => PLANNED.map(key => {
  const rs = results.filter(r => r.viewport === viewport && r.scenario === key), c = st => rs.filter(r => r.status === st).length
  return { viewport, scenario: key, pass: c('PASS'), fail: c('FAIL'), skip: c('SKIP'), na: c('NA'), failed_steps: rs.filter(r => r.status === 'FAIL').map(r => `${r.no}. ${r.name}`), status: c('FAIL') ? 'FAIL' : c('SKIP') ? 'SKIP' : 'PASS' }
}))
if (cspViolations.length) { fail++; results.push({ viewport: '-', scenario: '-', name: 'Nincs CSP-sértés', status: 'FAIL', error: cspViolations.slice(0, 5).join(' ¦ ') }) }
else results.push({ viewport: '-', scenario: '-', name: 'Nincs CSP-sértés', status: 'PASS' })
const count = s => results.filter(r => r.status === s).length
const summary = { at: new Date().toISOString(), run: RUN, evidence: evidence(), app, viewports: VIEWPORTS, pass: count('PASS'), fail: count('FAIL'), skip: count('SKIP'), na: count('NA'),
  axe_pages_checked: axeResults.length, axe_serious_critical_total: axeResults.reduce((a, x) => a + x.serious_critical, 0), metrics, inventory, infra_events: infraEvents, server_5xx_total: serverErrors.length, results, axe: axeResults }
if (OUT) { mkdirSync(dirname(OUT), { recursive: true }); writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n') }
console.log('\nForgatókönyvenkénti mérés (kattintás összesen / ebből válasz / egyéb; mezőkitöltés; szerverkérés; mp):')
for (const m of metrics) console.log(`  ${m.viewport.padEnd(7)} ${m.scenario.padEnd(16)} ${String(m.completion_pct).padStart(3)}% ${m.activated ? 'aktiválva' : 'piszkozat'}  lépés ${m.lifecycle_steps_passed}  kattintás ${m.clicks_total} (${m.answer_clicks} + ${m.clicks_excluding_answers})  mező ${m.fields_filled}  POST ${m.server_posts}  ${m.seconds} mp`)
console.log('\nForgatókönyvenkénti leltár (PASS/FAIL/SKIP/N/A):')
for (const r of inventory) console.log(`  ${r.status.padEnd(4)} ${r.viewport.padEnd(7)} ${r.scenario.padEnd(16)} ${r.pass}/${r.fail}/${r.skip}/${r.na}${r.failed_steps.length ? '  hibás: ' + r.failed_steps.join('; ') : ''}`)
if (infraEvents.length) console.log(`Infrastruktúra-események (korlátozott helyreállítás): ${infraEvents.length} – részletek a JSON infra_events mezőjében`)
console.log(`\nF12 MUNKÁLTATÓI FORGATÓKÖNYVEK (böngésző): ${fail ? 'FAIL' : 'PASS'} – ${summary.pass} PASS, ${summary.fail} FAIL, ${summary.skip} SKIP, ${summary.na} N/A; axe: ${summary.axe_pages_checked} oldal, serious/critical ${summary.axe_serious_critical_total}`)
process.exit(fail ? 1 : 0)
