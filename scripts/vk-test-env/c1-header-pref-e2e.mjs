#!/usr/bin/env node
/**
 * C1 – böngészős E2E VALÓDI CSS-sel, helyi `next start` + helyi Docker-Supabase ellen (csak helyi).
 *   VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3203 node scripts/vk-test-env/c1-header-pref-e2e.mjs [--out=<json>]
 *
 *  1) Közös fejléc (B-10) regresszió: 320 / 375 / 640×dpr2 (200% nagyítás) / 768 / 1024 / 1440 px; kijelentkezve és admin-
 *     ként (a legtöbb menüponttal); a kezdőoldalon, a Védett Család, a Védett Útvonal és a Védett Karrier kezdőoldalán:
 *     a fejléc nem lóg túl; minden menüpont billentyűzettel elérhető és a látható területen van.
 *  2) F11/F16 a C1 oldalain (kezdőoldal, hozzájárulás, munkaprofil, képességek, preferencialap): axe (WCAG 2.1 A/AA),
 *     vízszintes túlcsordulás 320–1440 px és 200%-on, lépésjelző (aria-current), nézetválasztó, bizonytalan válaszok.
 *  3) F19 Preferencialap 2.0 desktop (1280) + mobil (375): témaválasztás, saját szöveg, egészségügyi figyelmeztetés,
 *     teljes előnézet, mentés, PDF (fejlécek + pdftotext), megosztás hozzájárulással, megosztott oldal (noindex, no-store,
 *     axe), tokenrotáció, visszavonás, más felhasználó / anon tiltása, szerkesztés.
 * Szintetikus fiókok (@e2e.invalid), a végén törlődnek. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { pdfText, pdftotextAvailable } from './pdf-text.mjs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { preferenceColumns } from '../e2e/_vkmm-preference-fixture.mjs'
const require = createRequire(import.meta.url)
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.VK_APP_URL ?? 'http://127.0.0.1:3203').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)
const ONLY = process.argv.find(a => a.startsWith('--csak='))?.slice(7)   // fejlesztői gyorsfuttatás: --csak=f19 (a teljes bizonyítékhoz kapcsoló nélkül)

const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const { VKMM_SUB_DIMENSIONS } = await import('../../lib/vedett-karrier/seed/vkmm-seed.ts')
const SUBS = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const admin = createClient(api, svc, { auth: { persistSession: false } })
let fail = 0; const results = []
const ok = (c, name, why = '') => { results.push({ name, pass: !!c, why: c ? undefined : String(why).slice(0, 400) }); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + String(why).slice(0, 400)}`); if (!c) fail++ }
const tag = `vkc1e2e-${Date.now()}`, uids = []
async function mkUser(label) {
  const email = `${tag}-${label}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error
  uids.push(data.user.id)
  const c = createClient(api, anonKey, { auth: { persistSession: false } })
  const si = await c.auth.signInWithPassword({ email, password }); if (si.error) throw si.error
  return { id: data.user.id, c, session: si.data.session }
}
async function consent(u) { for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given']) { const r = await u.c.rpc('vk_record_legal_event', { p_event_type: e }); if (r.error) throw new Error(e + ': ' + r.error.message) } }
const cookieFor = s => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
async function axe(page, include) {
  await page.addScriptTag({ path: (process.env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js')) })
  return page.evaluate(async ([tags, inc]) => (await window.axe.run(inc ? { include: [inc] } : document, { runOnly: tags })).violations.map(x => ({ id: x.id, impact: x.impact, n: x.nodes.length, where: x.nodes.slice(0, 2).map(nd => nd.html.slice(0, 120)) })), [AXE_TAGS, include])
}
const serious = v => v.filter(x => x.impact === 'serious' || x.impact === 'critical')
const pdftotext = pdfText   // pdftotext (Linux) vagy a keresztellenőrzött saját kinyerő (natív Windows)
const VIEWPORTS = [['320', { width: 320, height: 700 }, {}], ['375', { width: 375, height: 800 }, {}], ['640×dpr2 (200%)', { width: 640, height: 450 }, { deviceScaleFactor: 2 }],
  ['768', { width: 768, height: 1000 }, {}], ['1024', { width: 1024, height: 800 }, {}], ['1440', { width: 1440, height: 900 }, {}]]
const overflowOf = (page, sel) => page.evaluate(s => Math.max(0, ...[...document.querySelectorAll(s)].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect().right - document.documentElement.clientWidth)), sel)

const { chromium } = require('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : {})
const consoleErrors = []
async function ctxFor(user, vp = { width: 1280, height: 900 }, extra = {}) {
  const ctx = await browser.newContext({ viewport: vp, ...extra })
  if (user) await ctx.addCookies([cookieFor(user.session)])
  const page = await ctx.newPage()
  // diagnosztika: VK_CPU_THROTTLE=N / VK_NET_LATENCY_MS=N – CPU-lassítás és hálózati késleltetés (CDP), a lassú CI-gépen jelentkező időzítési versenyek helyi előhozására
  if (Number(env.VK_CPU_THROTTLE) > 1 || Number(env.VK_NET_LATENCY_MS) > 0) {
    const cdp = await ctx.newCDPSession(page)
    if (Number(env.VK_CPU_THROTTLE) > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(env.VK_CPU_THROTTLE) })
    if (Number(env.VK_NET_LATENCY_MS) > 0) { await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: Number(env.VK_NET_LATENCY_MS), downloadThroughput: -1, uploadThroughput: -1 }) }
  }
  page.on('pageerror', e => consoleErrors.push(`${page.url().replace(/\/megosztas\/[^/?#]+/, '/megosztas/<token>')} :: ${e.message.slice(0, 160)}`))
  return { ctx, page }
}

/** Billentyűzetes bejárás: Tab-bal végigmegy a fejlécen; visszaadja az elért elemek címkéit és a látható területen kívülieket. */
async function tabThroughHeader(page, max = 80) {
  // a szekvenciális fókusznavigáció kezdőpontja a dokumentum eleje (blur() után a böngésző onnan folytatná, ahol abbahagyta)
  await page.evaluate(() => { window.scrollTo(0, 0); const t = document.createElement('button'); t.id = 'vk-e2e-start'; t.textContent = 'start'; t.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0';   // nem tolja el az elrendezést
    document.body.prepend(t); t.focus() })
  const reached = [], offscreen = []
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab')
    const info = await page.evaluate(() => {
      const el = document.activeElement; if (!el || !el.closest('header')) return null
      const r = el.getBoundingClientRect()
      return { label: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('alt') || '').trim().replace(/\s+/g, ' '), href: el.getAttribute('href'),
        inView: r.right <= document.documentElement.clientWidth + 1 && r.left >= -1 && r.bottom <= window.innerHeight + 1 && r.top >= -1 }
    })
    if (!info) { if (reached.length) break; else continue }
    reached.push(info); if (!info.inView) offscreen.push(info.label)
  }
  await page.evaluate(() => document.getElementById('vk-e2e-start')?.remove())
  return { reached, offscreen }
}

try {
  // ── fixtúrák ──
  const adm = await mkUser('admin'); await db.query(`update profiles set role='admin' where id=$1`, [adm.id])
  const user = await mkUser('user'); await consent(user)
  const other = await mkUser('other'); await consent(other)
  const cp = (await user.c.from('career_profiles').insert({ user_id: user.id }).select('id').single()).data
  const rows = SUBS.map(s => {
    const c = preferenceColumns(s); const j = v => (typeof v === 'string' && v.startsWith('[') ? JSON.parse(v) : v)
    return { career_profile_id: cp.id, sub_dimension_code: s.code, is_unknown: false, importance_level: 'medium', ...Object.fromEntries(Object.entries(c).map(([k, v]) => [k, j(v)])) }
  })
  rows.find(r => r.sub_dimension_code === 'env_noise').is_unknown = true
  Object.assign(rows.find(r => r.sub_dimension_code === 'env_noise'), { preferred_max_value: null, acceptable_max_value: null, unknown_reason: 'prefer_not' })
  const ins = await user.c.from('career_profile_dimensions').insert(rows); if (ins.error) throw new Error('dims: ' + ins.error.message)

  // ── 1) Közös fejléc regresszió ──
  // A „/” kezdőoldal a helyi tesztsémában nem tölthető (a nem-Karrier places/categories táblák hiányoznak → 500),
  // ezért a fejlécet a Védett Család, a Védett Útvonal és a Védett Karrier kezdőoldalán mérjük (ugyanaz a közös komponens).
  const HEADER_PAGES = [['Védett Család', '/csalad'], ['Védett Útvonal', '/vedett-utvonal'], ['Védett Karrier', '/vedett-karrier']]
  if (!ONLY) for (const [who, u] of [['kijelentkezve', null], ['admin', adm]]) {
    for (const [vpName, vp, extra] of VIEWPORTS) {
      const { ctx, page } = await ctxFor(u, vp, extra)
      for (const [pname, path] of HEADER_PAGES) {
        const resp = await page.goto(`${app}${path}`, { waitUntil: 'networkidle' })
        if (!resp || resp.status() >= 400) { ok(false, `fejléc ${pname} ${vpName} ${who}: betölt`, resp?.status()); continue }
        const ov = await overflowOf(page, 'header, header *')
        const docOv = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        const desktop = vp.width >= 1024
        let detail = ''
        let allReachable = true
        if (desktop) {
          const expected = await page.evaluate(() => [...document.querySelectorAll('nav[aria-label="Fő navigáció"] a, nav[aria-label="Fő navigáció"] button')].map(e => (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ')))
          const { reached, offscreen } = await tabThroughHeader(page)
          const missing = expected.filter(x => !reached.some(r => r.label === x))
          allReachable = missing.length === 0 && offscreen.length === 0 && expected.length >= 4
          detail = `várt=${expected.length} hiányzó=${JSON.stringify(missing)} látható területen kívül=${JSON.stringify(offscreen)}`
          // a jobb szélső legördülő (Tudásbázis) billentyűzettel nyitva sem lóg ki
          const tb = page.getByRole('button', { name: /Tudásbázis/ })
          await tb.focus(); await page.keyboard.press('Enter')
          const ddOv = await overflowOf(page, '#tb-dropdown, #tb-dropdown *')
          const ddLinks = await page.locator('#tb-dropdown a').count()
          if (ddOv > 1 || ddLinks < 5) { allReachable = false; detail += ` legördülő túlcsordulás=${ddOv} linkek=${ddLinks}` }
          await page.keyboard.press('Escape')
        } else {
          const { reached } = await tabThroughHeader(page, 10)
          const hasBurger = reached.some(r => r.label === 'Menü megnyitása')
          await page.getByRole('button', { name: 'Menü megnyitása' }).focus(); await page.keyboard.press('Enter')
          for (const id of ['vh-mobile', 'tb-mobile']) { const b = page.locator(`nav[aria-label="Mobil navigáció"] button[aria-controls="${id}"]`); await b.focus(); await page.keyboard.press('Enter') }
          const expected = await page.evaluate(() => [...document.querySelectorAll('nav[aria-label="Mobil navigáció"] a, nav[aria-label="Mobil navigáció"] button')].map(e => (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ')))
          const { reached: r2, offscreen } = await tabThroughHeader(page, 120)
          const missing = expected.filter(x => !r2.some(r => r.label === x))
          const mobOv = await overflowOf(page, 'nav[aria-label="Mobil navigáció"], nav[aria-label="Mobil navigáció"] *')
          allReachable = hasBurger && missing.length === 0 && offscreen.length === 0 && expected.length >= 10 && mobOv <= 1
          detail = `hamburger=${hasBurger} várt=${expected.length} hiányzó=${JSON.stringify(missing)} kívül=${JSON.stringify(offscreen)} mobilmenü-túlcsordulás=${mobOv}`
        }
        ok(ov <= 1 && docOv <= 1, `fejléc ${pname} · ${vpName} · ${who}: nem lóg túl`, `fejléc=${Math.round(ov)} px, dokumentum=${docOv} px`)
        ok(allReachable, `fejléc ${pname} · ${vpName} · ${who}: minden menüpont billentyűzettel elérhető, látható területen`, detail)
      }
      await ctx.close()
    }
  }

  // ── 1b) Közös fejléc: anonim nézetben nincs color-contrast hiba (a „Belépés” gomb is) – desktop és nyitott mobilmenü ──
  if (!ONLY) for (const [who, u] of [['anonim', null], ['admin', adm]]) for (const [pname, path] of HEADER_PAGES) {
    for (const [vpName, vp] of [['1440', { width: 1440, height: 900 }], ['1024', { width: 1024, height: 800 }], ['375 nyitott mobilmenü', { width: 375, height: 800 }]]) {
      const { ctx, page } = await ctxFor(u, vp)
      await page.goto(`${app}${path}`, { waitUntil: 'networkidle' })
      if (vp.width < 1024) await page.getByRole('button', { name: 'Menü megnyitása' }).click()
      const v = await axe(page, 'header')
      const cc = v.filter(x => x.id === 'color-contrast')
      // anonim: a „Belépés” gomb; admin: a pilot-linkek (Védett Jelzés / Partner / Karrier) is a vizsgált fejlécben vannak
      const must = u ? 'Védett Karrier' : (vp.width < 1024 ? 'Belépés / Regisztráció' : 'Belépés')
      const present = await page.locator('header').getByRole('link', { name: must, exact: true }).count()
      ok(cc.length === 0 && serious(v).length === 0 && present === 1, `fejléc ${pname} · ${vpName} · ${who}: axe – nincs color-contrast (és más súlyos) hiba, „${must}” a vizsgált fejlécben`, JSON.stringify(v))
      await ctx.close()
    }
  }

  // ── 1c) közös .btn-primary: WCAG AA kontraszt (Védett Család anonim CTA, Karrier-oldalak) ──
  if (!ONLY) for (const [pname, path, u] of [['Védett Család (anonim CTA)', '/csalad', null]]) {
    const { ctx, page } = await ctxFor(u)
    await page.goto(`${app}${path}`, { waitUntil: 'networkidle' })
    const n = await page.locator('.btn-primary').count()
    const v = n ? await axe(page, '.btn-primary') : []
    const ratio = n ? await page.evaluate(() => {
      const lum = c => { const [r, g, b] = c.match(/\d+/g).slice(0, 3).map(Number).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      const e = document.querySelector('.btn-primary'), cs = getComputedStyle(e)
      const [a, b] = [lum(cs.color), lum(cs.backgroundColor)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05)
    }) : 0
    ok(n > 0 && v.filter(x => x.id === 'color-contrast').length === 0 && ratio >= 4.5, `.btn-primary · ${pname}: kontraszt ≥ 4.5:1, axe color-contrast nélkül`, `n=${n} arány=${ratio.toFixed?.(2)} ${JSON.stringify(v)}`)
    await ctx.close()
  }

  // ── 2) F11/F16 a C1 oldalain ──
  const C1_PAGES = [['Karrier kezdőoldal', '/vedett-karrier', null], ['Hozzájárulás', '/vedett-karrier/hozzajarulas', user], ['Munkaprofil', '/vedett-karrier/munkaprofil', user],
    ['Képességtérkép', '/vedett-karrier/kepessegek', user], ['Munkakörülményeim', '/vedett-karrier/preferencialap', user]]
  if (!ONLY) for (const [pname, path, u] of C1_PAGES) {
    for (const [vpName, vp, extra] of VIEWPORTS) {
      const { ctx, page } = await ctxFor(u, vp, extra)
      const resp = await page.goto(`${app}${path}`, { waitUntil: 'networkidle' })
      const ov = await overflowOf(page, 'main *, body > div *')
      ok(resp?.status() === 200 && ov <= 1, `${pname} · ${vpName}: betölt, nincs vízszintes túlcsordulás`, `status=${resp?.status()} túlcsordulás=${Math.round(ov)}`)
      if (vpName === '1440' || vpName === '375') {
        const v = await axe(page)
        ok(serious(v).length === 0, `${pname} · ${vpName}: axe – nincs súlyos/kritikus WCAG 2.1 AA hiba`, JSON.stringify(serious(v)))
      }
      await ctx.close()
    }
  }
  if (!ONLY) {
    const { ctx, page } = await ctxFor(user)
    await page.goto(`${app}/vedett-karrier/munkaprofil`, { waitUntil: 'networkidle' })
    const cur = await page.locator('nav[aria-label="Védett Karrier lépései"] [aria-current="step"]').innerText()
    ok(/Munkaprofil/.test(cur), 'F16 munkaprofil: „Hol tartok?” lépésjelző aria-current="step"', cur)
    const cards = await page.locator('fieldset:has(legend:text("Hogyan szeretnél válaszolni?"))').count()
    const unk = await page.getByRole('radio', { name: 'Nem tudom / még nincs tapasztalatom' }).count()
    const dep = await page.getByRole('radio', { name: 'Ez helyzettől függ' }).count()
    const pn = await page.getByRole('radio', { name: 'Nem szeretnék válaszolni' }).count()
    ok(cards > 0 && unk === cards && dep === cards && pn === cards, 'F11 munkaprofil: minden kérdésnél „Nem tudom / Helyzettől függ / Nem szeretnék válaszolni”', `${cards}/${unk}/${dep}/${pn}`)
    const impBefore = await page.locator('[name^="importance-"]').count()
    const simple = page.getByRole('radio', { name: 'Egyszerű nézet' }); const detailed = page.getByRole('radio', { name: /Részletes nézet/ })
    await detailed.focus(); await page.keyboard.press('Space')
    const impAfter = await page.locator('[name^="importance-"]').count()
    await page.reload({ waitUntil: 'networkidle' })
    // a nézet localStorage-ból, hidratálás után áll vissza: legfeljebb 5 mp-ig várunk rá (a követelmény változatlan)
    const persisted = await page.getByRole('radio', { name: /Részletes nézet/ }).waitFor({ state: 'visible', timeout: 5000 }).then(() => page.waitForFunction(() => [...document.querySelectorAll('input[type=radio]')].some(r => r.checked && /Részletes nézet/.test(r.closest('label')?.textContent ?? '')), null, { timeout: 5000 })).then(() => true, () => false)
    ok(impBefore === 0 && impAfter > 0 && persisted && await simple.count() === 1, 'F11 munkaprofil: egyszerű/részletes nézet billentyűzettel választható és megmarad', `${impBefore}→${impAfter}, megmaradt=${persisted}`)
    await page.getByRole('radio', { name: 'Egyszerű nézet' }).check()
    ok(await page.getByRole('heading', { name: 'Mi a következő lépés?' }).count() === 1 && await page.getByText('Ki láthatja az adataimat?').count() >= 1, 'F16 munkaprofil: „Mi a következő lépés?” és „Ki láthatja az adataimat?”')
    await page.goto(`${app}/vedett-karrier/kepessegek`, { waitUntil: 'networkidle' })
    // WCAG 2.5.3 (integráció): a név a látható „Hozzáadom” szöveggel kezdődik, utána „ – ” és a képesség neve (egyedi név)
    const firstAdd = page.getByRole('button', { name: /^Hozzáadom – .+/ }).first()
    const addName = (await firstAdd.textContent())?.trim()
    await firstAdd.focus(); await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Mentés' }).first().click()
    await page.waitForTimeout(800)
    const st = await page.locator('[role="status"]').first().innerText()
    ok(/^Mentve: /.test(st) && !!addName, 'F11/F16 képességek: egyedi gombcímke, billentyűzetes hozzáadás, mentési visszajelzés (role=status)', `${addName} / ${st}`)
    await ctx.close()
  }

  // ── 3) F19 Preferencialap 2.0 – desktop + mobil ──
  for (const [label, vp] of [['desktop 1280', { width: 1280, height: 900 }], ['mobil 375', { width: 375, height: 800 }]]) {
    const { ctx, page } = await ctxFor(user, vp)
    await page.goto(`${app}/vedett-karrier/preferencialap`, { waitUntil: 'networkidle' })
    const toggle = async loc => { await loc.focus(); await page.keyboard.press('Space') }   // billentyűzettel (a ragadós fejléc nem takarhatja)
    await toggle(page.getByRole('radio', { name: 'Részletes nézet' }))
    const checkedTopics = page.locator('input[id^="pl-topic-"][type="checkbox"]:checked')
    for (let guard = 0; guard < 12 && await checkedTopics.count() > 0; guard++) await toggle(checkedTopics.first())
    const title = `Szintetikus ŐŰ lap ${label}`
    await page.getByLabel('A lap címe').fill(title)
    await page.getByLabel(/^Bemutatkozás/).fill('Pontos, nyugodt munkát szeretek. Árvíztűrő tükörfúrógép.')
    for (const n of [/^Kommunikáció/, /^Érzékszervi környezet/, /^Változások előzetes jelzése/]) await toggle(page.getByRole('checkbox', { name: n }))
    ok(await page.locator('input[id^="pl-topic-"]:checked').count() === 3, `F19 ${label}: témák egyenként, billentyűzettel kiválaszthatók`)
    await page.getByLabel('Saját szöveg ehhez a témához').nth(1).fill('Fülhallgatót használok a diagnózisom miatt.')
    await page.getByRole('button', { name: 'Előnézet' }).click()
    const warn = await page.getByRole('note').count()
    const prev1 = await page.getByTestId('sheet-preview').innerText()
    ok(warn === 1 && /Fülhallgatót/.test(prev1), `F19 ${label}: az előnézet egészségügyi kifejezésre figyelmeztet`, `${warn}`)
    await page.getByRole('button', { name: 'Vissza a szerkesztéshez' }).click()
    await page.getByLabel('Saját szöveg ehhez a témához').nth(1).fill('Fülhallgatót szívesen használok.')
    await page.getByRole('button', { name: 'Előnézet' }).click()
    const prev = await page.getByTestId('sheet-preview').innerText()
    ok(await page.getByRole('note').count() === 0 && /Kommunikáció/.test(prev) && /Érzékszervi környezet/.test(prev) && /Változások előzetes jelzése/.test(prev)
      && /Fülhallgatót szívesen használok\./.test(prev) && !/Zajszint/.test(prev) && !/Betanulás/.test(prev),
      `F19 ${label}: teljes előnézet – csak a kiválasztott témák, saját szöveg, a „Nem szeretnék válaszolni” kimarad`, prev.slice(0, 300))
    const axPrev = await axe(page)
    ok(serious(axPrev).length === 0, `F19 ${label}: előnézet axe`, JSON.stringify(serious(axPrev)))
    if (env.VK_E2E_DEBUG) { page.on('console', m => console.log('   c', m.type(), m.text().slice(0, 300))); page.on('response', r => { if (r.request().method() === 'POST') console.log('   <', r.status(), r.url().slice(0, 100)) }) }
    await page.getByRole('button', { name: 'Mentés', exact: true }).click()
    await page.waitForURL(/mentve=/, { timeout: 30000, waitUntil: 'commit' }).catch(async e => { throw new Error(`mentés után nincs átirányítás; hibaüzenet: ${await page.locator('[role=alert]').allInnerTexts().catch(() => [])} url=${page.url()}`) }); await page.waitForLoadState('networkidle')
    const docId = new URL(page.url()).searchParams.get('mentve')
    const dbRow = (await db.query(`select title_hu, template_version, share_items, own_texts, is_shared, generated_text_hu from work_preference_documents where id=$1`, [docId])).rows[0]
    ok(!!dbRow && dbRow.title_hu === title && dbRow.template_version === 2 && dbRow.share_items.length === 3 && dbRow.is_shared === false && /Fülhallgatót szívesen/.test(dbRow.generated_text_hu)
      && await page.getByRole('status').filter({ hasText: 'Mentve.' }).count() === 1,
      `F19 ${label}: mentés – szerveroldali újraszámolás, 2.0 mezők, privát, visszajelzés`, JSON.stringify(dbRow)?.slice(0, 200))

    // PDF
    const pdf = await page.request.get(`${app}/vedett-karrier/preferencialap/pdf/${docId}`)
    const pdfBuf = Buffer.from(await pdf.body()); const h = pdf.headers()
    const ptext = pdftotext(pdfBuf)
    ok(pdf.status() === 200 && h['content-type'] === 'application/pdf' && /no-store/.test(h['cache-control']) && /noindex/.test(h['x-robots-tag'] ?? '')
      && /filename="munkakorulmenyeim\.pdf"/.test(h['content-disposition']) && ptext.includes(title) && ptext.includes('Árvíztűrő tükörfúrógép') && ptext.includes('Fülhallgatót szívesen használok.'),
      `F19 ${label}: PDF – no-store, noindex, általános fájlnév, magyar ékezetek a kinyert szövegben`, `${pdf.status()} ${JSON.stringify(h).slice(0, 200)} ${ptext.slice(0, 120)}`)
    ok(!/\/Author|\/CreationDate|\/ModDate|\/Metadata/.test(pdfBuf.toString('latin1')) && !pdfBuf.toString('latin1').includes(user.id), `F19 ${label}: PDF metaadat-minimalizálás (nincs szerző/dátum)`)

    // megosztás
    const card = page.locator(`#lap-${docId}`)
    await card.getByRole('button', { name: 'Megosztás…' }).click()
    const create = card.getByRole('button', { name: 'Link létrehozása' })
    ok(await create.isDisabled(), `F19 ${label}: hozzájárulás nélkül a link nem hozható létre`)
    await toggle(card.getByTestId('share-consent').getByRole('checkbox'))
    await create.click()
    await card.getByText('Megosztási link:').waitFor()
    const url1 = await card.locator('a[href*="/megosztas/"]').getAttribute('href')
    const { ctx: actx, page: apage } = await ctxFor(null, vp)
    const sresp = await apage.goto(url1, { waitUntil: 'networkidle' })
    const sh = sresp.headers()
    const robots = await apage.locator('meta[name="robots"]').getAttribute('content')
    const stext = await apage.locator('body').innerText()
    const axShare = await axe(apage)
    ok(sresp.status() === 200 && stext.includes(title) && stext.includes('Fülhallgatót szívesen használok.') && /noindex/.test(robots ?? '') && /noindex/.test(sh['x-robots-tag'] ?? '')
      && /no-store/.test(sh['cache-control'] ?? '') && serious(axShare).length === 0 && !(await apage.title()).includes(title),
      `F19 ${label}: megosztott oldal anonim – tartalom, noindex, no-store, általános fülcím, axe`, `${sresp.status()} ${robots} ${sh['cache-control']} ${JSON.stringify(serious(axShare))}`)
    const spdf = await apage.request.get(`${url1}/pdf`)
    ok(spdf.status() === 200 && pdftotext(Buffer.from(await spdf.body())).includes('Fülhallgatót'), `F19 ${label}: megosztott PDF letölthető`)

    // tokenrotáció
    await card.getByRole('button', { name: 'Új link (a régi megszűnik)' }).click()
    await toggle(card.getByTestId('share-consent').getByRole('checkbox'))
    await card.getByRole('button', { name: 'Új link létrehozása' }).click()
    await card.getByText('Új link készült').waitFor()
    const url2 = await card.locator('a[href*="/megosztas/"]').getAttribute('href')
    const old = await apage.goto(url1, { waitUntil: 'networkidle' })
    const oldText = await apage.locator('body').innerText()
    const oldPdf = await apage.request.get(`${url1}/pdf`)
    // W3/F34 (tulajdonosi döntésre vár: D-L5): valaha érvényes, de megszűnt link → 410 egy TOKENMENTES címen; ismeretlen → 404
    const oldUrlNoToken = !apage.url().includes(url1.split('/').pop())
    ok(url2 !== url1 && old.status() === 410 && oldUrlNoToken && /Ez a link már nem érvényes/.test(oldText) && oldPdf.status() === 410 && (await apage.goto(url2)).status() === 200,
      `F19 ${label}: tokenrotáció – a régi link (oldal és PDF) 410 tokenmentes címen, az új működik`, `${old.status()} ${oldPdf.status()} tokenmentes:${oldUrlNoToken}`)

    // más felhasználó / anon
    const { ctx: octx, page: opage } = await ctxFor(other, vp)
    const opdf = await opage.request.get(`${app}/vedett-karrier/preferencialap/pdf/${docId}`)
    const anpdf = await apage.request.get(`${app}/vedett-karrier/preferencialap/pdf/${docId}`)
    await opage.goto(`${app}/vedett-karrier/preferencialap`, { waitUntil: 'networkidle' })
    const otherSees = (await opage.locator('body').innerText()).includes(title)
    ok(opdf.status() === 404 && anpdf.status() === 401 && !otherSees, `F19 ${label}: más felhasználó (404) és anon (401) nem kapja meg a PDF-et, és nem látja a lapot`, `${opdf.status()} ${anpdf.status()} ${otherSees}`)
    await octx.close()

    // visszavonás
    await card.getByRole('button', { name: 'Megosztás visszavonása' }).click()
    await card.getByText('A megosztást visszavontad').waitFor()
    const rv = await apage.goto(url2)
    ok(rv.status() === 410 && !apage.url().includes(url2.split('/').pop()), `F19 ${label}: visszavont link 410 (tokenmentes cím)`, `${rv.status()} ${apage.url()}`)
    const unknown = await apage.goto(`${app}/vedett-karrier/preferencialap/megosztas/00000000-0000-4000-8000-000000000000`)
    ok(unknown.status() === 404, `F19 ${label}: ismeretlen token 404`, `${unknown.status()}`)
    await actx.close()

    // szerkesztés
    await card.getByRole('link', { name: 'Szerkesztés' }).focus(); await page.keyboard.press('Enter')
    await page.waitForURL(/szerkeszt=/, { waitUntil: 'commit' }); await page.waitForLoadState('networkidle'); await page.getByRole('heading', { name: 'Lap szerkesztése' }).waitFor()
    await page.getByLabel('A lap címe').fill(`${title} (módosítva)`)
    await page.getByRole('button', { name: 'Előnézet' }).click()
    await page.getByRole('button', { name: 'Módosítás mentése' }).click()
    await page.waitForURL(/mentve=/, { timeout: 30000, waitUntil: 'commit' }).catch(async e => { throw new Error(`mentés után nincs átirányítás; hibaüzenet: ${await page.locator('[role=alert]').allInnerTexts().catch(() => [])} url=${page.url()}`) })
    const t2 = (await db.query(`select title_hu, (select count(*) from work_preference_documents where user_id=$2)::int n from work_preference_documents where id=$1`, [docId, user.id])).rows[0]
    ok(t2.title_hu === `${title} (módosítva)`, `F19 ${label}: szerkesztés ugyanazt a lapot frissíti`, JSON.stringify(t2))
    const ovp = await overflowOf(page, 'main *, body > div *')
    ok(ovp <= 1, `F19 ${label}: nincs vízszintes túlcsordulás`, ovp)
    await ctx.close()
  }
  ok(consoleErrors.length === 0, 'nincs kezeletlen böngészőoldali kivétel (pageerror)', JSON.stringify(consoleErrors.slice(0, 3)))
} catch (e) {
  ok(false, 'futási hiba', e?.stack ?? String(e))
} finally {
  await browser.close().catch(() => {})
  for (const id of uids) await admin.auth.admin.deleteUser(id).catch(() => {})
  await db.end()
}
console.log(`INFO: PDF-szövegkinyerés: ${pdftotextAvailable() ? 'pdftotext' : 'saját ToUnicode-kinyerő (pdftotext nincs a gépen)'}`)
console.log(`\n${results.length - fail}/${results.length} PASS`)
if (out) writeFileSync(out, JSON.stringify({ tag, app, at: new Date().toISOString(), results }, null, 2))
process.exit(fail ? 1 : 0)
