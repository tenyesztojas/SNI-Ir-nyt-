/**
 * W4 – közös segéd a w4-* böngészős tesztekhez (csak tesztkód, csak helyi Docker-Supabase + saját `next start`).
 * Szintetikus fiókok (@e2e.invalid) egyedi `w4-<időbélyeg>` taggel; takarítás: a létrehozott auth-felhasználók törlése
 * (a munkáltatók, munkakörök, lehetőségek, moderációs adatok kaszkáddal / triggerrel törlődnek).
 */
import { createRequire } from 'node:module'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { withTimeout } from './_watchdog.mjs'
const require = createRequire(import.meta.url)

export function setup({ defaultPort = 3404 } = {}) {
  if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en (VK_TEST_TARGET=local).'); process.exit(2) }
  const env = process.env
  const api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
  const app = (env.VK_APP_URL ?? `http://127.0.0.1:${defaultPort}`).replace(/\/$/, '')
  assertKarrierTestTarget({ env, urls: [api, dbUrl] })
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
  return { env, api, anonKey, svc, dbUrl, app }
}

export async function connect(cfg, tagPrefix = 'w4') {
  const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
  const db = new pg.Client({ connectionString: cfg.dbUrl }); await db.connect()
  const admin = createClient(cfg.api, cfg.svc, { auth: { persistSession: false } })
  const tag = `${tagPrefix}-${Date.now().toString(36)}`
  const uids = []
  async function mkUser(label) {
    const email = `${tag}-${label}@e2e.invalid`, password = `T${tag}!aA1`
    const { data, error } = await withTimeout(admin.auth.admin.createUser({ email, password, email_confirm: true }), 20000, 'createUser'); if (error) throw error
    uids.push(data.user.id)
    const si = await withTimeout(createClient(cfg.api, cfg.anonKey, { auth: { persistSession: false } }).auth.signInWithPassword({ email, password }), 20000, 'signIn'); if (si.error) throw si.error
    return { id: data.user.id, email, password, session: si.data.session,
      c: createClient(cfg.api, cfg.anonKey, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${si.data.session.access_token}` } } }) }
  }
  const cookieFor = s => ({ name: `sb-${new URL(cfg.api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: cfg.app })
  async function mkAdmin(label = 'admin') { const u = await mkUser(label); await db.query(`update profiles set role='admin' where id=$1`, [u.id]); return u }
  /** jóváhagyott munkáltató (admin RPC-vel), opcionálisan aktív munkakörrel */
  async function mkEmployer(adm, label, { approve = true, activeRole = false } = {}) {
    const u = await mkUser(label)
    const org = `E2E-SZINTETIKUS ${tag} ${label} Kft.`
    const empId = (await db.query(`insert into vk_employers (owner_user_id, organization_name, contact_email) values ($1,$2,$3) returning id`, [u.id, org, u.email])).rows[0].id
    if (approve) { const r = await adm.c.rpc('vk_admin_set_employer_status', { p_employer_id: empId, p_new_status: 'approved' }); if (r.error) throw new Error(r.error.message) }
    let roleId = null
    if (activeRole) {
      roleId = (await db.query(`insert into vk_job_roles (vk_employer_id, title_hu, status, profile_completion_pct, published_at) values ($1,$2,'active',100,now()) returning id`, [empId, `W4 szintetikus munkakör ${label}`])).rows[0].id
    }
    return { ...u, empId, org, roleId }
  }
  async function cleanup() {
    for (const id of uids) await withTimeout(admin.auth.admin.deleteUser(id), 20000, 'deleteUser').catch(() => {})
    await db.end().catch(() => {})
  }
  return { db, admin, tag, uids, mkUser, mkAdmin, mkEmployer, cookieFor, cleanup }
}

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
/** axe a teljes oldalon; a közös fejléc (nem Karrier-komponens) találatai külön listában (nem rejtjük el). */
export async function axeSerious(page) {
  await withTimeout(page.addScriptTag({ path: process.env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js') }), 30000, 'axe betöltése')
  return withTimeout(page.evaluate(async tags => {
    const all = (await window.axe.run(document, { runOnly: tags })).violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
    const own = [], header = []
    for (const v of all) for (const nd of v.nodes) {
      const el = document.querySelector(nd.target[0]); const inHeader = !!el && !!el.closest('header')
      ;(inHeader ? header : own).push(`${v.id}: ${nd.html.slice(0, 100)}`)
    }
    return { own, header }
  }, AXE_TAGS), 60000, 'axe-vizsgálat')
}

/** Vízszintes túlcsordulás (dokumentumszint) és a görgethető konténeren kívül kilógó elemek a <main>-ben. */
export function overflowOf(page) {
  return withTimeout(page.evaluate(() => {
    const doc = document.documentElement.scrollWidth - document.documentElement.clientWidth
    const inScroller = e => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowX)) return true; return false }
    const w = document.documentElement.clientWidth
    const bad = [...document.querySelectorAll('main *')].filter(e => e.getClientRects().length && !inScroller(e))
      .map(e => ({ d: Math.round(e.getBoundingClientRect().right - w), t: e.tagName + '.' + String(e.className).slice(0, 50) })).filter(x => x.d > 1).sort((a, b) => b.d - a.d)
    return { doc, elements: bad.slice(0, 3) }
  }), 15000, 'túlcsordulás-mérés')
}

/**
 * Érintési célpontok (WCAG 2.5.8, minimum 24×24 CSS px) a <main>-ben: gombok, linkek, űrlapvezérlők.
 * Kivétel (a szabvány szerint): soron belüli szöveges link egy mondatban (a szülő blokk szövege hosszabb a linknél),
 * valamint a rejtett elemek. A <label>-be ágyazott jelölőnégyzet/rádió a címkével együtt mérve.
 */
export function smallTargets(page, min = 24) {
  return withTimeout(page.evaluate(min => {
    const out = []
    for (const el of document.querySelectorAll('main a[href], main button, main input:not([type=hidden]), main select, main textarea, main summary')) {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue
      if (getComputedStyle(el).visibility === 'hidden') continue
      let box = r
      const lab = el.closest('label'); if (lab && (el.type === 'checkbox' || el.type === 'radio')) box = lab.getBoundingClientRect()
      if (el.tagName === 'A') {
        const blk = el.parentElement; const own = (el.textContent ?? '').trim().length
        if (blk && getComputedStyle(el).display === 'inline' && (blk.textContent ?? '').trim().length > own + 3) continue   // mondaton belüli link
      }
      if (box.width < min - 0.5 || box.height < min - 0.5) out.push(`${el.tagName.toLowerCase()} „${(el.textContent || el.getAttribute('aria-label') || el.name || '').trim().slice(0, 40)}” ${Math.round(box.width)}×${Math.round(box.height)}`)
    }
    return out
  }, min), 15000, 'érintési célpontok')
}
