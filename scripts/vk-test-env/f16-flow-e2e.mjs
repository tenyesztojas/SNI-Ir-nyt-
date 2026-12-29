#!/usr/bin/env node
/**
 * W1 – F16 böngészős folyamat-E2E VALÓDI CSS-sel (helyi `next start` + helyi Docker-Supabase; csak helyi), desktop 1280 és
 * mobil 375 px (minden lépésen 320 px-es túlcsordulás-ellenőrzéssel is).
 *   VK_TEST_TARGET=local VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… VK_TEST_SERVICE_ROLE_KEY=… VK_TEST_DB_URL=… \
 *     VK_APP_URL=http://127.0.0.1:3211 VK_CHROMIUM_PATH=… node scripts/vk-test-env/f16-flow-e2e.mjs [--out=<json>]
 *
 * Egy ÚJ (hozzájárulás nélküli) felhasználó végigjárja a teljes folyamatot, a felületen kattintva:
 *   kezdőoldal (onboarding) → hozzájárulás → munkaprofil (egy rész mentése) → képességek (mentés) → Karrieriránytű
 *   → munkalehetőségek → lehetőség részletei → mentés → mentett lehetőségek → összehasonlítás → preferencialap,
 * valamint a kapcsolódó oldalak (munkakörtípusok, munkakörtípus-adatlap, munkatípus-összehasonlítás, fejlődési terv,
 * Kompatibilitási Térkép). Minden lépésen: 200-as válasz, egyetlen „Hol tartok?” lépésjelző a várt lépéssel
 * (aria-current="step"), „Mi a következő lépés?” kártya valódi továbbvezető linkkel (nem önmagára mutat – nincs zsákutca),
 * nincs beragadt betöltési állapot, nincs vízszintes túlcsordulás 320 és 375 px-en (desktopon 1280-on), axe (WCAG 2.1 A/AA)
 * serious/critical 0, nincs konzolhiba és React-hidratálási hiba.
 * HTTP-szint: a kapus oldalak anonim kérésre valódi 307-et adnak (a betöltési állapot nem rontja 200-ra), a nem létező
 * lehetőség / munkakörtípus 404 + továbblépés; a megosztott link 404-e megmarad.
 * Szintetikus fiókok és adatok (@e2e.invalid, egyedi előtag), a végén csak a sajátjaink törlődnek. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { makeFixtures } from './discovery-fixtures.mjs'
const require = createRequire(import.meta.url)
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.VK_APP_URL ?? 'http://127.0.0.1:3211').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)

const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const tag = `vkw1f16-${Date.now()}`
const fx = makeFixtures({ api, anonKey, svc, db, tag, createClient })
const results = []; let fail = 0
const ok = (c, name, why = '') => { results.push({ name, pass: !!c, why: c ? undefined : String(why).slice(0, 600) }); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + String(why).slice(0, 600)}`); if (!c) fail++ }
const cookieFor = s => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
async function axe(page) {
  await page.addScriptTag({ path: (process.env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js')) })
  return page.evaluate(async tags => (await window.axe.run(document, { runOnly: tags })).violations
    .filter(x => x.impact === 'serious' || x.impact === 'critical').map(x => ({ id: x.id, n: x.nodes.length, where: x.nodes.slice(0, 2).map(n => n.html.slice(0, 120)) })), AXE_TAGS)
}
/** Vízszintes túlcsordulás: a dokumentum görgethető szélessége és a látható elemek jobb széle a nézetablakhoz képest. */
const overflow = page => page.evaluate(() => {
  const cw = document.documentElement.clientWidth
  const els = [...document.querySelectorAll('body *')].filter(e => e.getClientRects().length && getComputedStyle(e).position !== 'fixed' && !e.closest('[aria-hidden="true"], .sr-only'))
  const worst = els.map(e => ({ e, d: e.getBoundingClientRect().right - cw })).sort((a, b) => b.d - a.d)[0]
  return { doc: document.documentElement.scrollWidth - cw, el: Math.max(0, worst?.d ?? 0), who: worst && worst.d > 1 ? worst.e.outerHTML.slice(0, 140) : '' }
})
const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const nm = (label, title) => new RegExp(`^${esc(label)}\\s*:\\s*${esc(title)}`)

const { chromium } = require('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : {})

async function newPage(user, viewport) {
  const ctx = await browser.newContext({ viewport })
  if (user) await ctx.addCookies([cookieFor(user.session)])
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(`pageerror: ${e.message.slice(0, 200)}`))
  page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`) })
  if (env.VK_E2E_DEBUG) { page.on('response', r => { if (r.request().method() === 'POST') console.log('DBG POST', r.status(), r.url(), r.headers()['x-action-redirect'] ?? '') }); page.on('framenavigated', f => f === page.mainFrame() && console.log('DBG NAV', f.url())) }
  return { ctx, page, errors }
}
async function dismissCookies(page) {
  const b = page.getByRole('button', { name: /Csak szükséges sütik/ })
  if (await b.isVisible().catch(() => false)) await b.click()
}

/**
 * Lépésenkénti ellenőrzés. step: a lépésjelzőben várt aktuális lépés (címke-részlet) vagy null (kezdőoldal, hozzájárulás).
 * A „következő lépés” a „Mi a következő lépés?” kártyából (vagy a kezdőoldalon az onboardingból) jön, és nem mutathat
 * az aktuális útvonalra (zsákutca).
 */
async function checkStep(ctx, label, { step, status = 200, resp, nextSel = 'section[aria-labelledby="vk-next-step"]' }) {
  const { page, errors, vpName } = ctx
  await page.waitForLoadState('networkidle')
  const here = new URL(page.url()), path = here.pathname
  const st = resp ? resp.status() : status
  // a streamelt betöltési állapotnak (Suspense-fallback) legfeljebb 30 s alatt el kell tűnnie – ha marad, az beragadt állapot
  const loadingLoc = page.locator('[role="status"]', { hasText: /betöltése…/ })
  await loadingLoc.first().waitFor({ state: 'detached', timeout: 30000 }).catch(() => {})
  const stuck = await loadingLoc.count()
  const navs = await page.locator('nav[aria-label="Védett Karrier lépései"]').count()
  const cur = step ? await page.locator('nav[aria-label="Védett Karrier lépései"] [aria-current="step"]').allInnerTexts() : []
  const nexts = await page.locator(`${nextSel} a[href]`).evaluateAll(as => as.map(a => new URL(a.getAttribute('href'), location.href)).map(u => ({ path: u.pathname, full: u.pathname + u.search })))
  const forward = nexts.filter(n => n.full !== path + here.search && n.path !== path && n.path.startsWith('/vedett-karrier'))
  ok(st === status && stuck === 0, `[${vpName}] ${label}: ${status}-as válasz, nincs beragadt betöltési állapot (${path})`, `status=${st} stuck=${stuck}`)
  if (step) ok(navs === 1 && cur.length === 1 && cur[0].includes(step), `[${vpName}] ${label}: „Hol tartok?” lépésjelző, aktuális lépés: ${step}`, JSON.stringify({ navs, cur }))
  ok(forward.length >= 1, `[${vpName}] ${label}: van „következő lépés” valódi továbbvezető linkkel (nincs zsákutca)`, JSON.stringify(nexts))
  // túlcsordulás: mobilon 375 és 320 px, desktopon 1280
  const widths = vpName.startsWith('mobil') ? [375, 320] : [1280]
  const ov = []
  for (const w of widths) {
    const vs = page.viewportSize(); await page.setViewportSize({ width: w, height: vs.height }); await page.waitForTimeout(150)
    ov.push({ w, ...(await overflow(page)) })
  }
  if (vpName.startsWith('mobil')) await page.setViewportSize({ width: 375, height: 812 })
  ok(ov.every(o => o.doc <= 1 && o.el <= 1), `[${vpName}] ${label}: nincs vízszintes túlcsordulás (${widths.join(' / ')} px)`, JSON.stringify(ov))
  const v = await axe(page)
  ok(v.length === 0, `[${vpName}] ${label}: axe serious/critical 0`, JSON.stringify(v))
  // a 404-es dokumentum saját „Failed to load resource: 404” bejegyzése várt (maga az oldal 404) – más hiba nem
  const errs = errors.splice(0).filter(e => !(status === 404 && /Failed to load resource: the server responded with a status of 404/.test(e)))
  ok(errs.length === 0, `[${vpName}] ${label}: nincs konzolhiba / React-hidratálási hiba`, JSON.stringify(errs.slice(0, 3)))
  return forward
}

const VIEWPORTS = [['desktop 1280', { width: 1280, height: 900 }], ['mobil 375', { width: 375, height: 812 }]]
try {
  // ── fixtúrák: jóváhagyott szintetikus munkáltató 3 aktív lehetőséggel ──
  const adm = await fx.adminUser()
  const { opps } = await fx.employerWithOpportunities(adm)
  const skillRows = (await db.query(`select id from skills where code = any($1)`, [['data-entry', 'attention-to-detail', 'rule-following', 'file-management', 'word-processing']])).rows
  const famRows = (await db.query(`select id from job_families where slug = any($1)`, [['admin-strukturalt', 'adatbevitel-adatkezeles']])).rows

  for (const [vpName, viewport] of VIEWPORTS) {
    const label = vpName.startsWith('mobil') ? 'mob' : 'desk'
    const u = await fx.mkUser(`uj-${label}`)   // ÚJ felhasználó: nincs hozzájárulás, nincs profil
    const c = await newPage(u, viewport); c.vpName = vpName
    const { page } = c
    const go = async p => page.goto(app + p, { waitUntil: 'networkidle' })

    // 1) kezdőoldal + onboarding
    let r = await go('/vedett-karrier'); await dismissCookies(page)
    ok(await page.getByRole('heading', { name: 'Hogyan kezdj hozzá?' }).count() === 1, `[${vpName}] kezdőoldal: onboarding („Hogyan kezdj hozzá?”)`)
    await checkStep(c, 'kezdőoldal', { step: null, resp: r, nextSel: 'section[aria-labelledby="vk-onboarding"]' })

    // 2) hozzájárulás (az onboarding első lépéséből), nincs előre bejelölt mező
    await Promise.all([page.waitForURL(/\/vedett-karrier\/hozzajarulas/), page.getByRole('link', { name: 'Bejelentkezés és hozzájárulás' }).click()])
    await page.waitForLoadState('networkidle')
    const terms = page.locator('input[name="terms_18"]'); await terms.waitFor({ timeout: 30000 }).catch(() => {})
    ok(await terms.count() === 1 && !(await terms.isChecked()), `[${vpName}] hozzájárulás: a nyilatkozat nincs előre bejelölve`)
    await checkStep(c, 'hozzájárulás (nyilatkozat)', { step: null, nextSel: 'main ul' })
    await terms.check(); await page.getByRole('button', { name: /^Tovább$/ }).click()
    const pers = page.locator('input[name="personalization"]'); await pers.waitFor({ timeout: 20000 })
    ok(!(await pers.isChecked()), `[${vpName}] hozzájárulás: a személyre szabás nincs előre bejelölve`)
    await pers.check()
    await Promise.all([page.waitForURL(/\/vedett-karrier\/munkaprofil/, { timeout: 30000 }), page.getByRole('button', { name: /Hozzájárulok/ }).click()])

    // 3) munkaprofil: onboarding, egy rész „Nem tudom” válaszokkal mentve
    await page.waitForLoadState('networkidle')
    await page.getByRole('heading', { name: 'Így működik' }).waitFor({ timeout: 30000 }).catch(() => {})
    ok(await page.getByRole('heading', { name: 'Így működik' }).count() === 1, `[${vpName}] munkaprofil: első belépéskor onboarding`)
    await checkStep(c, 'munkaprofil', { step: 'Munkaprofil' })
    const unknowns = page.getByRole('radio', { name: 'Nem tudom / még nincs tapasztalatom' })
    const nUnk = await unknowns.count()
    for (let i = 0; i < nUnk; i++) await unknowns.nth(i).check()
    await page.getByRole('button', { name: 'Mentés és folytatás' }).click()
    await page.getByText(/✓ Mentve/).first().waitFor({ timeout: 20000 })
    const saved = Number((await db.query(`select count(*) n from career_profile_dimensions d join career_profiles p on p.id=d.career_profile_id where p.user_id=$1`, [u.id])).rows[0].n)
    ok(nUnk > 0 && saved >= nUnk, `[${vpName}] munkaprofil: mentési visszajelzés („✓ Mentve”), a válaszok az adatbázisban`, `${nUnk} / ${saved}`)

    // 4) képességek: a lépésjelzőből; egy képesség hozzáadása a felületen, mentési visszajelzés
    await Promise.all([page.waitForURL(/\/vedett-karrier\/kepessegek/), page.locator('nav[aria-label="Védett Karrier lépései"] a', { hasText: 'Képességek' }).click()])
    await checkStep(c, 'képességek', { step: 'Képességek' })
    const add = page.getByRole('button', { name: /^Hozzáadom – .+/ }).first()
    await add.click(); await page.getByRole('button', { name: 'Mentés' }).first().click()
    await page.locator('[role="status"]', { hasText: /^Mentve: / }).first().waitFor({ timeout: 20000 })
    ok(true, `[${vpName}] képességek: mentési visszajelzés (role=status „Mentve: …”)`)
    // a Karrieriránytű javaslataihoz további saját képességek és érdeklődés (a felhasználó SAJÁT kliensével, RLS alatt)
    const have = new Set((await db.query(`select skill_id from user_skills where user_id=$1`, [u.id])).rows.map(x => x.skill_id))
    const more = skillRows.filter(s => !have.has(s.id)).map(s => ({ user_id: u.id, skill_id: s.id, proficiency: 'basic', is_confident: true, enjoys_it: true }))
    if (more.length) { const e = await u.c.from('user_skills').insert(more); if (e.error) throw new Error('skills: ' + e.error.message) }
    { const e = await u.c.from('career_interests').insert(famRows.map(f => ({ user_id: u.id, job_family_id: f.id, interest_level: 'interested', has_experience: false }))); if (e.error) throw new Error('interests: ' + e.error.message) }

    // 5) Karrieriránytű: a képességek „Mi a következő lépés?” kártyájából
    await Promise.all([page.waitForURL(/\/vedett-karrier\/karrieriranytu$/), page.locator('section[aria-labelledby="vk-next-step"] a', { hasText: 'Tovább: Karrieriránytű' }).click()])
    await checkStep(c, 'Karrieriránytű', { step: 'Karrieriránytű' })
    const boxes = page.locator('input[name="csaladok"]')
    ok(await boxes.count() >= 2, `[${vpName}] Karrieriránytű: van javaslat (összehasonlítható munkatípusok)`, String(await boxes.count()))
    // munkatípus-összehasonlítás → onnan továbbvezet a lehetőségekhez
    await boxes.nth(0).check(); await boxes.nth(1).check()
    await Promise.all([page.waitForURL(/karrieriranytu\/osszehasonlitas/), page.getByRole('button', { name: 'Összehasonlítás' }).click()])
    const fw = await checkStep(c, 'munkatípus-összehasonlítás', { step: 'Karrieriránytű' })
    ok(fw.some(f => f.path === '/vedett-karrier/lehetosegek' && /csalad=/.test(f.full)), `[${vpName}] munkatípus-összehasonlítás: továbblépés a munkatípus lehetőségeihez`, JSON.stringify(fw))
    r = await go('/vedett-karrier/karrieriranytu/fejlodesi-terv?csalad=admin-strukturalt')
    await checkStep(c, 'fejlődési terv (üres)', { step: 'Karrieriránytű', resp: r })
    await Promise.all([page.waitForURL(/ok=hozzaadva/), page.getByRole('button', { name: /^Hozzáadom/ }).first().click()])
    ok(await page.locator('[role="status"]', { hasText: 'A lépést elmentettük.' }).count() === 1, `[${vpName}] fejlődési terv: mentési visszajelzés`)
    r = await go('/vedett-karrier/karrieriranytu')

    // 6) munkalehetőségek: a Karrieriránytű következő lépéséből
    await Promise.all([page.waitForURL(/\/vedett-karrier\/lehetosegek$/), page.locator('section[aria-labelledby="vk-next-step"] a', { hasText: 'Munkalehetőségek böngészése' }).click()])
    await checkStep(c, 'munkalehetőségek', { step: 'Lehetőségek' })
    await go(`/vedett-karrier/lehetosegek?q=${encodeURIComponent(tag)}`)
    // 7) lehetőség részletei → mentés
    await Promise.all([page.waitForURL(new RegExp(`/lehetosegek/${opps.A.oppId}`)), page.getByRole('link', { name: `Részletek: ${opps.A.title}` }).click()])
    await checkStep(c, 'lehetőség részletei', { step: 'Lehetőségek' })
    await Promise.all([page.waitForURL(/ok=mentve/), page.getByRole('button', { name: nm('☆ Mentés', opps.A.title) }).click()])
    await page.waitForLoadState('networkidle')
    const savedMsg = page.locator('[role="status"]', { hasText: 'Elmentettük.' })
    await savedMsg.first().waitFor({ timeout: 30000 }).catch(() => {})
    ok(await savedMsg.count() === 1 && await savedMsg.getByRole('link', { name: 'Mentett lehetőségeim' }).count() === 1, `[${vpName}] mentés: visszajelzés + link a mentett lehetőségekhez`)
    const nSaved = Number((await db.query(`select count(*) n from vk_saved_opportunities where user_id=$1`, [u.id])).rows[0].n)
    ok(nSaved === 1, `[${vpName}] mentés: az adatbázisban (csak a saját sor)`, String(nSaved))
    // Kompatibilitási Térkép (a részletek következő lépése)
    await Promise.all([page.waitForURL(/\/vedett-karrier\/kompatibilitas\//), page.locator('section[aria-labelledby="vk-next-step"] a', { hasText: 'Tovább: Kompatibilitási Térkép' }).click()])
    await checkStep(c, 'Kompatibilitási Térkép', { step: 'Lehetőségek' })
    // második mentés a listából, majd a mentett lehetőségek
    await go(`/vedett-karrier/lehetosegek?q=${encodeURIComponent(tag)}`)
    await Promise.all([page.waitForURL(/ok=mentve/), page.getByRole('button', { name: nm('☆ Mentés', opps.B.title) }).click()])
    await page.waitForLoadState('networkidle')
    await Promise.all([page.waitForURL(/mentett-lehetosegek/), page.locator('[role="status"]').getByRole('link', { name: 'Mentett lehetőségeim' }).click()])
    await checkStep(c, 'mentett lehetőségek', { step: 'Lehetőségek' })
    // 8) összehasonlítás a mentettekből
    for (const t of [opps.A.title, opps.B.title]) await page.getByRole('checkbox', { name: nm('Összehasonlításhoz', t) }).check()
    await Promise.all([page.waitForURL(/lehetosegek\/osszehasonlitas/), page.getByRole('button', { name: 'Összehasonlítás' }).click()])
    const t = await page.locator('main').textContent()
    ok(t.includes(opps.A.title) && t.includes(opps.B.title), `[${vpName}] összehasonlítás: a két mentett lehetőség egymás mellett`)
    await checkStep(c, 'lehetőség-összehasonlítás', { step: 'Lehetőségek' })
    // 9) preferencialap: az összehasonlítás következő lépéséből
    await Promise.all([page.waitForURL(/\/vedett-karrier\/preferencialap$/), page.locator('section[aria-labelledby="vk-next-step"] a', { hasText: 'Tovább: Munkakörülményeim' }).click()])
    await checkStep(c, 'preferencialap', { step: 'Munkakörülményeim' })

    // kapcsolódó nyilvános oldalak: munkakörtípusok → adatlap → lehetőségek a munkakörtípusban
    r = await go('/vedett-karrier/munkakorcsaladok')
    await checkStep(c, 'munkakörtípusok', { step: 'Munkakörtípusok', resp: r })
    await Promise.all([page.waitForURL(/munkakorcsaladok\/adatbevitel-adatkezeles/), page.locator('main a[href="/vedett-karrier/munkakorcsaladok/adatbevitel-adatkezeles"]').first().click()])
    const fw2 = await checkStep(c, 'munkakörtípus-adatlap', { step: 'Munkakörtípusok' })
    ok(fw2.some(f => f.full === '/vedett-karrier/lehetosegek?csalad=adatbevitel-adatkezeles'), `[${vpName}] munkakörtípus-adatlap: továbblépés a munkakörtípus lehetőségeihez`, JSON.stringify(fw2))
    await c.ctx.close()
  }

  // ── anonim látogató: onboarding, nyilvános oldalak; a kapus oldalak VALÓDI 307-et adnak; 404 + továbblépés ──
  {
    const c = await newPage(null, { width: 375, height: 812 }); c.vpName = 'mobil 375 anon'
    const r = await c.page.goto(`${app}/vedett-karrier`, { waitUntil: 'networkidle' }); await dismissCookies(c.page)
    await checkStep(c, 'kezdőoldal (anon)', { step: null, resp: r, nextSel: 'section[aria-labelledby="vk-onboarding"]' })
    const r2 = await c.page.goto(`${app}/vedett-karrier/lehetosegek`, { waitUntil: 'networkidle' })
    await checkStep(c, 'munkalehetőségek (anon)', { step: 'Lehetőségek', resp: r2 })
    const r3 = await c.page.goto(`${app}/vedett-karrier/lehetosegek/00000000-0000-4000-8000-000000000000`, { waitUntil: 'networkidle' })
    await checkStep(c, 'nem létező lehetőség (anon)', { step: null, status: 404, resp: r3, nextSel: 'main ul' })
    await c.ctx.close()
    for (const p of ['/vedett-karrier/munkaprofil', '/vedett-karrier/kepessegek', '/vedett-karrier/hozzajarulas', '/vedett-karrier/karrieriranytu', '/vedett-karrier/karrieriranytu/fejlodesi-terv',
      '/vedett-karrier/karrieriranytu/mentett-lehetosegek', '/vedett-karrier/preferencialap']) {
      const raw = await fetch(app + p, { redirect: 'manual' })
      ok(raw.status === 307 && /\/belepes\?next=/.test(raw.headers.get('location') ?? ''), `anon ${p}: valódi 307 a bejelentkezésre (a betöltési állapot nem rontja 200-ra)`, `${raw.status} ${raw.headers.get('location')}`)
    }
    for (const p of ['/vedett-karrier/munkakorcsaladok/nincs-ilyen-tipus', '/vedett-karrier/preferencialap/megosztas/nincs-ilyen-token']) {
      const raw = await fetch(app + p, { redirect: 'manual' })
      ok(raw.status === 404, `anon ${p}: 404 marad`, String(raw.status))
    }
    // hozzájárulás nélküli bejelentkezett felhasználó: a kapus oldal valódi 307-tel a hozzájárulásra visz
    const nc = await fx.mkUser('nocons')
    const raw = await fetch(`${app}/vedett-karrier/munkaprofil`, { redirect: 'manual', headers: { cookie: `${cookieFor(nc.session).name}=${cookieFor(nc.session).value}` } })
    ok(raw.status === 307 && /\/vedett-karrier\/hozzajarulas\?next=/.test(raw.headers.get('location') ?? ''), 'hozzájárulás nélkül: a munkaprofil valódi 307-tel a hozzájárulási oldalra irányít', `${raw.status} ${raw.headers.get('location')}`)
  }
} catch (e) {
  ok(false, 'futás', e.stack ?? String(e))
} finally {
  await browser.close(); await fx.cleanup(); await db.end()
}
console.log(`\n${results.length - fail}/${results.length} PASS`)
if (out) writeFileSync(out, JSON.stringify({ app, tag, when: new Date().toISOString(), pass: results.length - fail, fail, results }, null, 2))
process.exit(fail ? 1 : 0)
