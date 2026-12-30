#!/usr/bin/env node
/**
 * W2 – F28 kezdőlap, F29 álláskeresői onboarding, F30 Karrieriránytű 3.0: böngészős E2E VALÓDI CSS-sel
 * (helyi `next start` + helyi Docker-Supabase; csak helyi), 375 és 1440 px.
 *   VK_TEST_TARGET=local VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… VK_TEST_SERVICE_ROLE_KEY=… VK_TEST_DB_URL=… \
 *     VK_APP_URL=http://127.0.0.1:3402 VK_CHROMIUM_PATH=… VK_AXE_PATH=… \
 *     node --import ./scripts/vk-test-env/_watchdog.mjs scripts/vk-test-env/w2-onboarding-e2e.mjs [--out=<json>]
 *
 * Esetek (nézetablakonként egy-egy ÚJ szintetikus felhasználóval):
 *   kezdőlap anonim: szakaszok, SEO-metaadatok, valódi lehetőségek vagy üres állapot (nincs kitalált tartalom);
 *   onboarding teljes út: kezdőlap „Hol tartasz?” → hozzájárulás → munkaprofil (automatikus mentés gombnyomás nélkül)
 *   → következő rész → MEGSZAKÍTÁS (böngészőkontextus bezárása) → új munkamenet: folytatás az első hiányos résznél
 *   → visszalépés adatvesztés nélkül → „Később folytatom” → kezdőlap „Folytatom” → képességek → Iránytű („Miért mutatjuk?”)
 *   → fejlődési terv („Miért javasoljuk?”, hozzáadás, kész jelölés, szűrő, szerkesztés) → mentett lehetőségek (hiányjelzés)
 *   → hozzájárulás visszavonása: megerősítés nélkül szerveroldali elutasítás, megerősítéssel törlés (billentyűzettel a mobilon);
 *   a saját Karrier-adatok törlődnek, a kontrollfelhasználó adatai és a jogi napló megmaradnak.
 * Minden oldalon: axe (WCAG 2.1 A/AA) serious/critical 0, nincs vízszintes túlcsordulás, nincs konzolhiba.
 * Szintetikus fiókok (@e2e.invalid, `w2-` előtag), a végén csak a sajátjaink törlődnek. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { createRequire } from 'node:module'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { makeFixtures } from './discovery-fixtures.mjs'
import { withTimeout, caseStart, ResultLog, onWatchdog } from './_watchdog.mjs'
const require = createRequire(import.meta.url)
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.VK_APP_URL ?? 'http://127.0.0.1:3402').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)

const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const tag = `w2-${Date.now()}`
const fx = makeFixtures({ api, anonKey, svc, db, tag, createClient })
const log = new ResultLog(out, { suite: 'w2-onboarding-e2e', app, tag })
const ok = (c, name, why = '') => { log.add(name, c, why); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + String(why).slice(0, 600)}`) }
const info = msg => { console.log(`INFO  ${msg}`); log.meta.info = [...(log.meta.info ?? []), msg] }
const cookieFor = s => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const T = 30000

async function axe(page) {
  await page.addScriptTag({ path: (env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js')) })
  return withTimeout(page.evaluate(async tags => (await window.axe.run(document, { runOnly: tags })).violations
    .filter(x => x.impact === 'serious' || x.impact === 'critical').map(x => ({ id: x.id, n: x.nodes.length, where: x.nodes.slice(0, 2).map(n => n.html.slice(0, 120)) })), AXE_TAGS), 60000, 'axe')
}
const overflow = page => page.evaluate(() => {
  const cw = document.documentElement.clientWidth
  const els = [...document.querySelectorAll('body *')].filter(e => e.getClientRects().length && getComputedStyle(e).position !== 'fixed' && !e.closest('[aria-hidden="true"], .sr-only'))
  const worst = els.map(e => ({ e, d: e.getBoundingClientRect().right - cw })).sort((a, b) => b.d - a.d)[0]
  return { doc: document.documentElement.scrollWidth - cw, el: Math.max(0, worst?.d ?? 0), who: worst && worst.d > 1 ? worst.e.outerHTML.slice(0, 140) : '' }
})

const { chromium } = require('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : {})
onWatchdog(async () => { await browser.close().catch(() => {}); await fx.cleanup(); await db.end().catch(() => {}) })

async function newPage(user, viewport) {
  const ctx = await browser.newContext({ viewport })
  ctx.setDefaultTimeout(T); ctx.setDefaultNavigationTimeout(45000)
  if (user) await ctx.addCookies([cookieFor(user.session)])
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(`pageerror: ${e.message.slice(0, 200)}`))
  page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`) })
  return { ctx, page, errors }
}
async function dismissCookies(page) {
  const b = page.getByRole('button', { name: /Csak szükséges sütik/ })
  if (await b.isVisible().catch(() => false)) await b.click()
}
/** Oldalszintű ellenőrzés: axe, túlcsordulás, konzolhiba. */
async function checkPage(c, label) {
  const { page, errors, vp } = c
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.locator('[role="status"]', { hasText: /betöltése…/ }).first().waitFor({ state: 'detached', timeout: T }).catch(() => {})
  const o = await overflow(page)
  ok(o.doc <= 1 && o.el <= 1, `[${vp}] ${label}: nincs vízszintes túlcsordulás`, JSON.stringify(o))
  const v = await axe(page)
  ok(v.length === 0, `[${vp}] ${label}: axe serious/critical 0`, JSON.stringify(v))
  const errs = errors.splice(0)
  ok(errs.length === 0, `[${vp}] ${label}: nincs konzolhiba / hidratálási hiba`, JSON.stringify(errs.slice(0, 3)))
}
const count = async (sql, args) => Number((await db.query(sql, args)).rows[0].n)
const userCounts = async uid => ({
  profiles: await count('select count(*) n from career_profiles where user_id=$1', [uid]),
  dims: await count('select count(*) n from career_profile_dimensions d join career_profiles p on p.id=d.career_profile_id where p.user_id=$1', [uid]),
  skills: await count('select count(*) n from user_skills where user_id=$1', [uid]),
  interests: await count('select count(*) n from career_interests where user_id=$1', [uid]),
  steps: await count('select count(*) n from vk_development_steps where user_id=$1', [uid]),
  saved: await count('select count(*) n from vk_saved_opportunities where user_id=$1', [uid]),
})
const dimsOf = uid => count('select count(*) n from career_profile_dimensions d join career_profiles p on p.id=d.career_profile_id where p.user_id=$1', [uid])
async function waitFor(fn, ms, what) {
  const until = Date.now() + ms
  while (Date.now() < until) { if (await fn()) return true; await new Promise(r => setTimeout(r, 300)) }
  throw new Error(`nem teljesült ${ms} ms alatt: ${what}`)
}
const unknownRadios = page => page.getByRole('radio', { name: 'Nem tudom / még nincs tapasztalatom' })
async function answerUnknownAll(page) {
  // a részváltás simított görgetéssel a lap tetejére ugrik – a kattintás előtt megvárjuk, hogy a görgetés megálljon
  await page.waitForFunction(() => new Promise(res => { const y = window.scrollY; setTimeout(() => res(window.scrollY === y), 250) }), null, { timeout: 10000 }).catch(() => {})
  const r = unknownRadios(page); const n = await r.count()
  for (let i = 0; i < n; i++) await r.nth(i).check()
  return n
}
const partText = page => page.locator('text=/^\\d+ \\/ \\d+\\. rész$/').first().innerText()

const VIEWPORTS = [['mobil 375', { width: 375, height: 812 }], ['desktop 1440', { width: 1440, height: 900 }]]
let fatal = null
try {
  caseStart('fixtúrák')
  const before = await count(`select count(*) n from vk_opportunities where status='active'`)
  const ctrl = await withTimeout(fx.seeker('ctrl'), 60000, 'kontroll-felhasználó')
  const ctrlBefore = await userCounts(ctrl.id)

  // ── F28: kezdőlap anonim (az üres állapot csak akkor igazolható, ha a közös DB-n épp nincs aktív lehetőség) ──
  for (const [vp, viewport] of VIEWPORTS) {
    caseStart(`[${vp}] kezdőlap anonim`)
    const c = await newPage(null, viewport); c.vp = vp
    const nowActive = await count(`select count(*) n from vk_opportunities where status='active'`)
    const r = await c.page.goto(`${app}/vedett-karrier`, { waitUntil: 'networkidle' }); await dismissCookies(c.page)
    ok(r.status() === 200, `[${vp}] kezdőlap: 200`, String(r.status()))
    for (const h of ['Álláskeresőknek', 'Munkáltatóknak', 'Hogyan működik?', 'Hogyan kezdj hozzá?', 'Mit NEM csinál a Védett Karrier?', 'Friss munkalehetőségek', 'Adatvédelem röviden', 'Gyakori kérdések', 'Segítség és kapcsolat'])
      ok(await c.page.getByRole('heading', { name: h, exact: true }).count() === 1, `[${vp}] kezdőlap: „${h}” szakasz`)
    ok(await c.page.getByRole('heading', { name: 'Hol tartasz?' }).count() === 0, `[${vp}] kezdőlap anonim: nincs személyes „Hol tartasz?” blokk`)
    const howSteps = await c.page.locator('section[aria-labelledby="vk-how"] ol > li').count()
    ok(howSteps >= 3 && howSteps <= 5, `[${vp}] kezdőlap: 3–5 lépéses „Hogyan működik?”`, String(howSteps))
    const meta = await c.page.evaluate(() => ({
      title: document.title, desc: document.querySelector('meta[name="description"]')?.content ?? '',
      ogt: document.querySelector('meta[property="og:title"]')?.content ?? '', ogd: document.querySelector('meta[property="og:description"]')?.content ?? '',
      ogu: document.querySelector('meta[property="og:url"]')?.content ?? '', can: document.querySelector('link[rel="canonical"]')?.href ?? '',
      robots: document.querySelector('meta[name="robots"]')?.content ?? '',
    }))
    ok(/Védett Karrier/.test(meta.title) && !/Védett Karrier – Védett Karrier/.test(meta.title) && meta.desc.length > 50 && meta.ogt && meta.ogd && /\/vedett-karrier$/.test(meta.ogu) && /\/vedett-karrier$/.test(meta.can) && !/noindex/.test(meta.robots),
      `[${vp}] kezdőlap: SEO (title, description, og:title/description/url, canonical, indexelhető)`, JSON.stringify(meta))
    // FAQ billentyűzettel nyitható
    const sum = c.page.locator('section[aria-labelledby="vk-faq"] summary').first()
    await sum.focus(); await c.page.keyboard.press('Enter')
    ok(await c.page.locator('section[aria-labelledby="vk-faq"] details').first().evaluate(d => d.open), `[${vp}] kezdőlap: a GYIK billentyűzettel (Enter) nyitható`)
    const shown = await c.page.locator('[data-testid="vk-landing-latest"] a').evaluateAll(as => as.map(a => a.getAttribute('href').split('/').pop()))
    const empty = await c.page.locator('[data-testid="vk-landing-empty"]').count()
    if (shown.length === 0) {
      ok(empty === 1, `[${vp}] kezdőlap: lehetőség hiányában üres állapot („Jelenleg nincs nyilvános munkalehetőség”)`)
    } else {
      // a közös DB-n más munkafolyamatok közben lezárhatnak lehetőséget: a kitalált tartalom kizárása a lényeg (minden
      // megjelenített azonosító létező lehetőség); az aktív állapot eltérését külön jelezzük
      const exist = await count(`select count(*) n from vk_opportunities where id = any($1::uuid[])`, [shown])
      const act = await count(`select count(*) n from vk_opportunities where status='active' and id = any($1::uuid[])`, [shown])
      ok(empty === 0 && exist === shown.length && shown.length <= 3, `[${vp}] kezdőlap: csak valódi (az adatbázisban létező) lehetőség jelenik meg, legfeljebb 3 (nincs kitalált tartalom)`, JSON.stringify({ shown, exist }))
      if (act !== shown.length) info(`[${vp}] ${shown.length - act} megjelenített lehetőség a renderelés óta már nem aktív (párhuzamos munkafolyamat)`)
      info(`[${vp}] az üres állapot böngészőben NEM igazolható: a közös DB-n ${nowActive} aktív lehetőség van (más munkafolyamatoké); az ágat a unit teszt fedi`)
    }
    const txt = await c.page.locator('#vk-landing').innerText()
    ok(!/\d+\s*%|legjobb találat|pontszámod/i.test(txt), `[${vp}] kezdőlap: nincs százalék, „legjobb találat”, pontszám`)
    await checkPage(c, 'kezdőlap anonim')
    await c.ctx.close()
  }
  info(`aktív lehetőségek a futás elején: ${before}`)
  const adm = await withTimeout(fx.adminUser(), 30000, 'admin')
  const { opps } = await withTimeout(fx.employerWithOpportunities(adm), 90000, 'munkáltatói fixtúra')

  for (const [vp, viewport] of VIEWPORTS) {
    const short = vp.startsWith('mobil') ? 'mob' : 'desk'
    const u = await fx.mkUser(`ob-${short}`)
    let c = await newPage(u, viewport); c.vp = vp
    let { page } = c
    const go = async p => page.goto(app + p, { waitUntil: 'networkidle' })

    caseStart(`[${vp}] kezdőlap bejelentkezve, hozzájárulás nélkül`)
    await go('/vedett-karrier'); await dismissCookies(page)
    const prog = page.locator('section[aria-labelledby="vk-onboarding-progress"]')
    ok(await prog.count() === 1 && /Még nem kezdted el/.test(await prog.innerText()), `[${vp}] kezdőlap: „Hol tartasz?” áttekintés, a hozzájárulás még hiányzik`)
    await checkPage(c, 'kezdőlap (bejelentkezve)')

    caseStart(`[${vp}] hozzájárulás`)
    await Promise.all([page.waitForURL(/\/vedett-karrier\/hozzajarulas/), page.getByRole('link', { name: 'Bejelentkezés és hozzájárulás' }).click()])
    await page.locator('input[name="terms_18"]').check(); await page.getByRole('button', { name: /^Tovább$/ }).click()
    await page.locator('input[name="personalization"]').waitFor()
    await page.locator('input[name="personalization"]').check()
    await Promise.all([page.waitForURL(/\/vedett-karrier\/munkaprofil/, { timeout: 45000 }), page.getByRole('button', { name: /Hozzájárulok/ }).click()])

    caseStart(`[${vp}] munkaprofil: automatikus mentés gombnyomás nélkül`)
    await page.waitForLoadState('networkidle')
    await unknownRadios(page).first().waitFor()
    ok(/^1 \/ \d+\. rész$/.test(await partText(page)) && await page.getByRole('progressbar', { name: 'Haladás' }).count() === 1, `[${vp}] munkaprofil: lépésjelző és haladásjelző (1. rész)`)
    await checkPage(c, 'munkaprofil 1. rész')
    const n1 = await answerUnknownAll(page)
    await waitFor(async () => (await dimsOf(u.id)) >= n1, 20000, 'automatikus mentés (1. rész)')
    await page.getByText(/✓ Mentve/).first().waitFor({ timeout: 15000 })
    ok(n1 > 0, `[${vp}] munkaprofil: a válaszok gombnyomás nélkül, automatikusan mentődtek (${n1} kérdés) és „✓ Mentve” visszajelzés`)

    caseStart(`[${vp}] munkaprofil: következő rész, URL-ben tartott állapot`)
    await page.getByRole('button', { name: 'Következő rész' }).click()
    await page.waitForFunction(() => location.hash === '#resz=2')
    ok(/^2 \/ /.test(await partText(page)), `[${vp}] munkaprofil: 2. rész, az URL-ben #resz=2`)
    const n2 = await answerUnknownAll(page)
    await waitFor(async () => (await dimsOf(u.id)) >= n1 + n2, 20000, 'automatikus mentés (2. rész)')
    ok(true, `[${vp}] munkaprofil: 2. rész automatikusan mentve`)

    caseStart(`[${vp}] megszakítás és folytatás új munkamenetben`)
    await c.ctx.close()   // megszakítás: a böngészőablak bezárul
    c = await newPage(u, viewport); c.vp = vp; page = c.page
    await go('/vedett-karrier/munkaprofil'); await dismissCookies(page)
    await unknownRadios(page).first().waitFor()
    ok(/^3 \/ /.test(await partText(page)) && await page.getByText(/Ott folytatod, ahol legutóbb abbahagytad: 3\. rész/).count() === 1,
      `[${vp}] munkaprofil: újranyitáskor az első hiányos résznél (3.) folytatódik, tájékoztató üzenettel`, await partText(page))
    ok(await page.getByRole('button', { name: /^1\. .*\(kitöltve\)$/ }).count() === 1 && await page.getByRole('button', { name: /^2\. .*\(kitöltve\)$/ }).count() === 1,
      `[${vp}] munkaprofil: a kitöltött részek a lépésjelzőn jelölve`)
    await checkPage(c, 'munkaprofil (folytatás)')

    caseStart(`[${vp}] visszalépés adatvesztés nélkül`)
    await page.getByRole('button', { name: 'Előző rész' }).click()
    await page.waitForFunction(() => location.hash === '#resz=2')
    const checked2 = await unknownRadios(page).evaluateAll(rs => rs.filter(r => r.checked).length)
    await page.getByRole('button', { name: /^1\. / }).click()
    await page.waitForFunction(() => location.hash === '#resz=1')
    const checked1 = await unknownRadios(page).evaluateAll(rs => rs.filter(r => r.checked).length)
    ok(checked2 === n2 && checked1 === n1, `[${vp}] munkaprofil: visszalépve a korábbi válaszok megvannak`, JSON.stringify({ checked1, n1, checked2, n2 }))
    // frissítés: ugyanaz a rész marad (?resz=1)
    await page.reload({ waitUntil: 'networkidle' })
    ok(/^1 \/ /.test(await partText(page)), `[${vp}] munkaprofil: frissítés után ugyanaz a rész nyílik meg`)

    caseStart(`[${vp}] „Később folytatom”`)
    await page.getByRole('button', { name: 'Következő rész' }).click()
    await page.getByRole('button', { name: 'Következő rész' }).click()
    await page.waitForFunction(() => location.hash === '#resz=3')
    await unknownRadios(page).first().check()
    await Promise.all([page.waitForURL(/\/vedett-karrier\?mentve=1/, { timeout: 45000 }), page.getByRole('button', { name: 'Később folytatom' }).click()])
    await page.waitForLoadState('networkidle')
    ok(await page.getByText('Elmentettük a válaszaidat.', { exact: false }).count() === 1 && (await dimsOf(u.id)) >= n1 + n2 + 1,
      `[${vp}] „Később folytatom”: a nem mentett válasz is elmentődött, visszajelzés a kezdőlapon`)
    const pText = await page.locator('section[aria-labelledby="vk-onboarding-progress"]').innerText()
    ok(/Elkezdted/.test(pText) && await page.getByRole('link', { name: 'Folytatom: Munkaprofil' }).count() === 1, `[${vp}] kezdőlap: „Hol tartasz?” – Munkaprofil elkezdve, „Folytatom” gomb`, pText.slice(0, 300))
    await checkPage(c, 'kezdőlap (mentve)')
    await Promise.all([page.waitForURL(/\/vedett-karrier\/munkaprofil/), page.getByRole('link', { name: 'Folytatom: Munkaprofil' }).click()])
    await unknownRadios(page).first().waitFor()
    ok(/^3 \/ /.test(await partText(page)), `[${vp}] „Folytatom”: a munkaprofil ott nyílik meg, ahol abbahagyta (3. rész)`)

    caseStart(`[${vp}] képességek és érdeklődés`)
    await go('/vedett-karrier/kepessegek')
    await page.getByRole('button', { name: /^Hozzáadom – .+/ }).first().click(); await page.getByRole('button', { name: 'Mentés' }).first().click()
    await page.locator('[role="status"]', { hasText: /^Mentve: / }).first().waitFor({ timeout: 20000 })
    ok((await count('select count(*) n from user_skills where user_id=$1', [u.id])) >= 1, `[${vp}] képességek: mentve (DB)`)
    await checkPage(c, 'képességek')
    const skillRows = (await db.query(`select id from skills where code = any($1)`, [['data-entry', 'attention-to-detail', 'rule-following', 'file-management']])).rows
    const have = new Set((await db.query(`select skill_id from user_skills where user_id=$1`, [u.id])).rows.map(x => x.skill_id))
    const more = skillRows.filter(s => !have.has(s.id)).map(s => ({ user_id: u.id, skill_id: s.id, proficiency: 'basic', is_confident: true, enjoys_it: true }))
    if (more.length) { const e = await u.c.from('user_skills').insert(more); if (e.error) throw new Error('skills: ' + e.error.message) }
    const fam = (await db.query(`select id from job_families where slug = any($1)`, [['admin-strukturalt']])).rows
    { const e = await u.c.from('career_interests').insert(fam.map(f => ({ user_id: u.id, job_family_id: f.id, interest_level: 'interested', has_experience: false }))); if (e.error) throw new Error('interests: ' + e.error.message) }

    caseStart(`[${vp}] Karrieriránytű`)
    await go('/vedett-karrier/karrieriranytu')
    await page.locator('[role="status"]', { hasText: /betöltése…/ }).first().waitFor({ state: 'detached', timeout: T }).catch(() => {})
    const cards = await page.locator('article[aria-labelledby^="vk-family-"]').count()
    const ctext = await page.locator('main').evaluate(m => m.textContent)   // a lenyitható részletek szövege is
    ok(cards >= 1 && /Miért mutatjuk\?/.test(ctext) && /Bizonytalan információk|bizonytalan/i.test(ctext), `[${vp}] Karrieriránytű: javaslat „Miért mutatjuk?” indoklással és bizonytalansági jelzéssel`, String(cards))
    ok(!/\d+\s*%|legjobb találat|alkalmassági pontszám/i.test(ctext.replace(/Nem ad pontszámot/g, '')), `[${vp}] Karrieriránytű: nincs százalék / „legjobb találat” / pontszám`)
    await checkPage(c, 'Karrieriránytű')

    caseStart(`[${vp}] F30 fejlődési terv`)
    await go('/vedett-karrier/karrieriranytu/fejlodesi-terv?csalad=admin-strukturalt')
    const whyN = await page.getByText('Miért javasoljuk?').count()
    ok(whyN >= 2, `[${vp}] terv: a javaslatok „Miért javasoljuk?” indoklással`, String(whyN))
    await checkPage(c, 'fejlődési terv (javaslatok)')
    await Promise.all([page.waitForURL(/ok=hozzaadva/), page.getByRole('button', { name: /^Hozzáadom/ }).first().click()])
    const step = (await db.query('select id, title_hu, status from vk_development_steps where user_id=$1', [u.id])).rows[0]
    ok(step?.status === 'planned', `[${vp}] terv: javaslat hozzáadva (DB)`, JSON.stringify(step))
    await Promise.all([page.waitForURL(/ok=kesz/), page.getByRole('button', { name: new RegExp(`^Megjelölöm késznek`) }).first().click()])
    const dst = (await db.query('select status from vk_development_steps where id=$1', [step.id])).rows[0].status
    await page.locator('[role="status"]', { hasText: 'Késznek jelölted a lépést.' }).first().waitFor({ timeout: 15000 }).catch(() => {})
    const msg = await page.locator('[role="status"]').allInnerTexts()
    ok(dst === 'done' && msg.some(m => m.includes('Késznek jelölted a lépést.')), `[${vp}] terv: kész jelölés (DB + visszajelzés)`, JSON.stringify({ dst, msg }))
    await Promise.all([page.waitForURL(/allapot=done/), page.getByRole('link', { name: 'Megcsináltam (1)' }).click()])
    ok(await page.locator('ol > li h3').count() === 1, `[${vp}] terv: állapotszűrő („Megcsináltam (1)”) a kész lépést mutatja`)
    await page.getByText(/^Szerkesztés/).first().click()
    await page.locator(`#st-${step.id}`).selectOption('in_progress')
    await page.locator(`#n-${step.id}`).fill(`Megjegyzés ${tag}`)
    await Promise.all([page.waitForURL(/ok=modositva/), page.getByRole('button', { name: 'Módosítás mentése' }).first().click()])
    const after = (await db.query('select status, note_hu, job_family_slug from vk_development_steps where id=$1', [step.id])).rows[0]
    ok(after.status === 'in_progress' && after.note_hu === `Megjegyzés ${tag}` && after.job_family_slug === 'admin-strukturalt', `[${vp}] terv: szerkesztés (állapot, megjegyzés; a munkatípus megmarad)`, JSON.stringify(after))
    await checkPage(c, 'fejlődési terv (szerkesztve)')

    caseStart(`[${vp}] F30 mentett lehetőségek`)
    { const e = await u.c.from('vk_saved_opportunities').insert({ user_id: u.id, opportunity_id: opps.C.oppId }); if (e.error) throw new Error('save: ' + e.error.message) }
    await go('/vedett-karrier/karrieriranytu/mentett-lehetosegek')
    const st = await page.locator('main').innerText()
    ok(st.includes(opps.C.title) && /körülményről nincs adat/.test(st) && /nem jelent sem előnyt, sem hátrányt/.test(st) && await page.getByRole('link', { name: /^Kompatibilitási Térkép/ }).count() === 1,
      `[${vp}] mentett: őszinte hiányjelzés és továbblépés (Kompatibilitási Térkép)`)
    await checkPage(c, 'mentett lehetőségek')

    caseStart(`[${vp}] hozzájárulás visszavonása és a saját adatok törlése`)
    await go('/vedett-karrier/hozzajarulas')
    ok(await page.locator('section[aria-labelledby="vk-onboarding-progress"]').count() === 1 && await page.getByRole('heading', { name: 'Hozzájárulás visszavonása és a Karrier-adataim törlése' }).count() === 1,
      `[${vp}] hozzájárulás: „Hol tartasz?” és jól látható törlési szakasz`)
    await checkPage(c, 'hozzájárulás (adataim)')
    const beforeDel = await userCounts(u.id)
    // a lépésjelző linkje is ide visz
    // szerveroldali megerősítés: a böngésző `required` ellenőrzését megkerülve sem töröl
    await page.locator('#adataim-torlese input[name="confirm"]').evaluate(el => el.removeAttribute('required'))
    await page.getByRole('button', { name: 'Hozzájárulás visszavonása és adataim törlése' }).click()
    await page.locator('#adataim-torlese [role="alert"]').waitFor({ timeout: 20000 })
    ok(JSON.stringify(await userCounts(u.id)) === JSON.stringify(beforeDel) && beforeDel.dims > 0 && beforeDel.steps > 0 && beforeDel.saved > 0,
      `[${vp}] visszavonás megerősítés nélkül: szerveroldali hibaüzenet, semmi nem törlődött`, JSON.stringify(beforeDel))
    if (vp.startsWith('mobil')) {
      // billentyűzettel: Tab a megerősítő mezőig, Szóköz, Tab a gombra, Enter
      await page.locator('#vk-withdraw-h').evaluate(h => { h.tabIndex = -1; h.focus() })
      let reached = false
      for (let i = 0; i < 40 && !reached; i++) { await page.keyboard.press('Tab'); reached = await page.evaluate(() => document.activeElement?.getAttribute('name') === 'confirm') }
      ok(reached, `[${vp}] visszavonás: a megerősítő mező billentyűzettel elérhető`)
      await page.keyboard.press('Space')
      let onBtn = false
      for (let i = 0; i < 5 && !onBtn; i++) { await page.keyboard.press('Tab'); onBtn = await page.evaluate(() => /Hozzájárulás visszavonása/.test(document.activeElement?.textContent ?? '')) }
      ok(onBtn, `[${vp}] visszavonás: a gomb billentyűzettel elérhető`)
      await Promise.all([page.waitForURL(/visszavonva=1/, { timeout: 45000 }), page.keyboard.press('Enter')])
    } else {
      await page.locator('#adataim-torlese input[name="confirm"]').check()
      await Promise.all([page.waitForURL(/visszavonva=1/, { timeout: 45000 }), page.getByRole('button', { name: 'Hozzájárulás visszavonása és adataim törlése' }).click()])
    }
    await page.waitForLoadState('networkidle')
    const gone = await userCounts(u.id)
    ok(Object.values(gone).every(v => v === 0), `[${vp}] visszavonás után a saját Karrier-adatok törlődtek (profil, válaszok, képességek, érdeklődés, terv, mentettek)`, JSON.stringify(gone))
    ok(await count(`select count(*) n from vk_legal_events where user_id=$1 and event_type='personalization_consent_withdrawn'`, [u.id]) === 1, `[${vp}] visszavonás: a jogi napló bejegyzése megmaradt`)
    ok(JSON.stringify(await userCounts(ctrl.id)) === JSON.stringify(ctrlBefore), `[${vp}] visszavonás: más felhasználó adatai érintetlenek`)
    ok(await page.getByText('a Karrier-adataidat töröltük', { exact: false }).count() === 1 && await page.locator('input[name="personalization"]').count() === 1,
      `[${vp}] visszavonás: visszajelzés, a személyre szabás újra bekapcsolható`)
    await checkPage(c, 'hozzájárulás (visszavonva)')
    const raw = await fetch(`${app}/vedett-karrier/munkaprofil`, { redirect: 'manual', headers: { cookie: `${cookieFor(u.session).name}=${cookieFor(u.session).value}` } })
    ok(raw.status === 307 && /hozzajarulas/.test(raw.headers.get('location') ?? ''), `[${vp}] visszavonás után a személyes oldal a hozzájárulásra irányít`, `${raw.status} ${raw.headers.get('location')}`)
    await c.ctx.close()
  }
} catch (e) {
  fatal = e
  ok(false, 'futás', e.stack ?? String(e))
} finally {
  await browser.close().catch(() => {}); await fx.cleanup(); await db.end().catch(() => {})
}
const fail = log.results.filter(r => !r.pass).length
log.flush(fail ? 'FAIL' : 'PASS')
console.log(`\n${log.results.length - fail}/${log.results.length} PASS${fatal ? ' (megszakadt)' : ''}`)
process.exit(fail ? 1 : 0)
