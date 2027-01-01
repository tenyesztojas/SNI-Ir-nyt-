#!/usr/bin/env node
/**
 * F32 – UAT-előellenőrzés MENÜNAVIGÁCIÓVAL (nem közvetlen URL-ekkel).
 *
 * Miért: a korábbi uat-smoke.mjs sütit injektált és page.goto()-val közvetlenül nyitotta meg az oldalakat, ezért
 * PASS-t adott akkor is, amikor a tulajdonos a menüből NEM találta meg a funkciókat (F32 gyökérok-elemzés).
 * Ez a szkript úgy dolgozik, mint a tulajdonos: a /belepes űrlapon jelentkezik be, a kezdőoldalról ('/') indul, és
 * kizárólag látható linkekre KATTINTVA jut el az egyes funkciókhoz; az első lépés kötelezően a FEJLÉC menüjéből
 * (a lábléc nem menü). Ha egy funkcióhoz nincs menüút, az FAIL.
 *
 *   VK_TEST_TARGET=local VK_TEST_SUPABASE_URL=… E2E_BASE_URL=http://localhost:31xx \
 *     node scripts/vk-test-env/uat-nav-check.mjs [--accounts=.vk-test-env/uat-accounts.local.md] [--out=.vk-test-env/uat-nav-check]
 * Állapotok: PASS (menüből elérhető, hibátlanul betöltődik, a várt tartalom látszik), FAIL, NOT_TESTABLE (helyben
 * nem kipróbálható – indoklással; soha nem számít PASS-nak). Kilépés: 0 ha nincs FAIL, 1 ha van FAIL, 2 megtagadva.
 * Jelszót, tokent nem ír ki; a jelentés csak útvonalakat és állapotokat tartalmaz.
 */
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { assertKarrierTestTarget, need } from './_guard.mjs'
const require = createRequire(import.meta.url)
const env = process.env
let app = 'http://localhost', acc = {}, out = '.vk-test-env/uat-nav-check', mobile = false, only = null
const UUID = '[0-9a-f-]{36}'
const K = '/vedett-karrier'

/** Útvonalak: minden lépés egy LÁTHATÓ link href-mintája az aktuális oldalon; a kiindulás mindig a kezdőoldal ('/'). */
export const JOURNEYS = [
  // munkakereső (kitöltött profillal)
  { role: 'uat-kitoltott', id: 'S1', label: 'Fejléc: Védett Karrier menüpont', steps: [`^${K}$`], expect: /Védett Karrier/ },
  { role: 'uat-kitoltott', id: 'S2', label: 'Munkaprofil', steps: [`^${K}$`, `^${K}/munkaprofil$`], expect: /Munkaprofil/ },
  { role: 'uat-kitoltott', id: 'S3', label: 'Képességek és érdeklődés', steps: [`^${K}$`, `^${K}/kepessegek$`], expect: /Képess/ },
  { role: 'uat-kitoltott', id: 'S4', label: 'Karrieriránytű', steps: [`^${K}$`, `^${K}/karrieriranytu$`], expect: /Karrieriránytű/ },
  { role: 'uat-kitoltott', id: 'S5', label: 'Munkakörtípusok', steps: [`^${K}$`, `^${K}/karrieriranytu$`, `^${K}/munkakorcsaladok$`], expect: /Munka/ },
  { role: 'uat-kitoltott', id: 'S6', label: 'Munkakörtípus leírása (környezeti preferenciák)', steps: [`^${K}$`, `^${K}/karrieriranytu$`, `^${K}/munkakorcsaladok$`, `^${K}/munkakorcsaladok/[a-z-]+$`], expect: /Munka/ },
  { role: 'uat-kitoltott', id: 'S7', label: 'Lehetőségek listája', steps: [`^${K}$`, `^${K}/lehetosegek$`], expect: /lehetőség/i },
  { role: 'uat-kitoltott', id: 'S8', label: 'Lehetőség részletei', steps: [`^${K}$`, `^${K}/lehetosegek$`, `^${K}/lehetosegek/${UUID}$`], expect: /Munkakörnyezet/ },
  { role: 'uat-kitoltott', id: 'S9', label: 'Kompatibilitási térkép és magyarázat', steps: [`^${K}$`, `^${K}/lehetosegek$`, `^${K}/lehetosegek/${UUID}$`, `^${K}/kompatibilitas/${UUID}$`], expect: /Kompatibilit/ },
  { role: 'uat-kitoltott', id: 'S10', label: 'Mentett lehetőségeim', steps: [`^${K}$`, `^${K}/karrieriranytu$`, `^${K}/karrieriranytu/mentett-lehetosegek$`], expect: /UAT .*szintetikus/ },
  { role: 'uat-kitoltott', id: 'S11', label: 'Fejlődési terv', steps: [`^${K}$`, `^${K}/karrieriranytu$`, `^${K}/karrieriranytu/fejlodesi-terv$`], expect: /terv/i },
  { role: 'uat-kitoltott', id: 'S12', label: 'Preferencialap (Munkakörülményeim: összeállítás, PDF, megosztás)', steps: [`^${K}$`, `^${K}/karrieriranytu$`, `^${K}/preferencialap$`], expect: /Munkakörülményeim/ },
  { role: 'uat-kitoltott', id: 'S13', label: 'Adataim: hozzájárulás visszavonása, adattörlés', steps: [`^${K}$`, `^${K}/karrieriranytu$`, `^${K}/hozzajarulas#adataim$`], expect: /törl/i },
  // friss munkakereső
  { role: 'uat-uj-felhasznalo', id: 'N1', label: 'Bevezetés és hozzájárulás (új fiók)', steps: [`^${K}$`, `^${K}/hozzajarulas`], expect: /mielőtt elkezded/ },   // F32.1: új fióknál a belépési lépés látszik; a korábbi /hozzájárul/ a süti-ablak szövegére is illett (hamis PASS)
  // munkáltató (jóváhagyott)
  { role: 'uat-munkaltato', id: 'E1', label: 'Munkáltatói felület', steps: [`^${K}$`, `^${K}/munkaltato$`], expect: /MUNKÁLTATÓI FELÜLET|Munkáltatói felület/i },
  { role: 'uat-munkaltato', id: 'E2', label: 'Szervezeti adatok szerkesztése', steps: [`^${K}$`, `^${K}/munkaltato$`, `^${K}/munkaltato/profil$`], expect: /Szervezet/ },
  { role: 'uat-munkaltato', id: 'E3', label: 'Új munkakör felvétele (varázsló)', steps: [`^${K}$`, `^${K}/munkaltato$`, `^${K}/munkaltato/munkakorok/new$`], expect: /munkakör/i },
  { role: 'uat-munkaltato', id: 'E4', label: 'Munkakör kezelése és térképe', steps: [`^${K}$`, `^${K}/munkaltato$`, `^${K}/munkaltato/munkakorok/${UUID}$`], expect: /munkakör/i },
  { role: 'uat-munkaltato', id: 'E5', label: 'Munkakör szerkesztése', steps: [`^${K}$`, `^${K}/munkaltato$`, `^${K}/munkaltato/munkakorok/${UUID}/szerkesztes$`], expect: /munkakör/i },
  { role: 'uat-munkaltato', id: 'E6', label: 'Lehetőség kezelése (közzététel, moderációs visszajelzés)', steps: [`^${K}$`, `^${K}/munkaltato$`, `^${K}/munkaltato/lehetosegek/${UUID}$`], expect: /lehetőség/i },
  // munkáltató (jóváhagyásra vár)
  { role: 'uat-munkaltato-fuggo', id: 'E7', label: 'Jóváhagyásra váró munkáltató állapota', steps: [`^${K}$`, `^${K}/munkaltato$`], expect: /Jóváhagyásra vár/ },
  // admin
  { role: 'uat-admin', id: 'A1', label: 'Fejléc: Admin menüpont', steps: ['^/admin$'], expect: /Admin|Védett Karrier/ },
  ...[['A2', 'munkaltatok', 'Munkáltatók jóváhagyása', /UAT Várakozó/], ['A3', 'munkakorok', 'Munkakörök minőségellenőrzése', /Munkakör/],
    ['A4', 'lehetosegek', 'Lehetőségek moderálása', /Lehetőség/], ['A5', 'szakertok', 'Szakértői szerepkörök', /Szakért/],
    ['A6', 'referenciaadatok', 'Referenciaadatok', /Referencia/], ['A7', 'pilotok', 'Pilotok', /Pilot/], ['A8', 'naplo', 'Auditnapló', /napló/i]]
    .map(([id, p, label, expect]) => ({ role: 'uat-admin', id, label: `Admin: ${label}`, steps: ['^/admin$', '^/admin/vedett-karrier/munkaltatok$', `^/admin/vedett-karrier/${p}$`], expect })),
  { role: 'uat-admin', id: 'A9', label: 'Admin: áttekintés', steps: ['^/admin$', '^/admin/vedett-karrier/munkaltatok$', '^/admin/vedett-karrier$'], expect: /Védett Karrier/ },
  { role: 'uat-admin', id: 'A10', label: 'Admin: szakértői validáció (olvasás)', steps: ['^/admin$', '^/admin/vedett-karrier/munkaltatok$', '^/admin/vedett-karrier$', `^${K}/szakertoi-validacio$`], expect: /Szakértői validáció/ },
  // szakértő
  { role: 'uat-szakerto', id: 'X1', label: 'Szakértői validációs felület', steps: [`^${K}$`, `^${K}/szakertoi-validacio$`], expect: /Szakértői validáció/ },
  // Védett Útvonal (csak elérhetőség; az üzleti logika érintetlen)
  { role: 'uat-kitoltott', id: 'R1', label: 'Fejléc: Védett Útvonal menüpont', steps: ['^/vedett-utvonal$'], expect: /Útvonal|útvonal/ },
]
export const NOT_TESTABLE = [
  { id: 'R2', label: 'Védett Útvonal: tényleges útvonaltervezés', reason: 'a helyi UAT-környezetben nincs útvonaltervező háttérszolgáltatás (MOTIS/BKK) – productionben a tulajdonos 2026-12-21-én igazolta; helyben nem szimuláljuk' },
  { id: 'X2', label: 'Szakértői döntés rögzítése valódi szakértői adattal', reason: 'csak szintetikus tételek vannak (D3); valódi szakmai validáció nem végezhető helyben' },
]

/** Összesítés: csak a PASS számít sikernek; a NOT_TESTABLE soha; bármely FAIL → 1-es kilépési kód. */
export function summarize(results) {
  const fail = results.filter((r) => r.status === 'FAIL').length, pass = results.filter((r) => r.status === 'PASS').length
  return { pass, fail, not_testable: results.filter((r) => r.status === 'NOT_TESTABLE').length, exitCode: fail ? 1 : 0 }
}
/**
 * F32.1 – felfedező UAT: egyetlen (legfeljebb két) elszigetelt, nem biztonsági jellegű funkcióhiba nem akadályozza a többi funkció
 * személyes kipróbálását; a hibás funkció jelölt marad, és ez NEM elfogadás. Nem folytatható, ha egy szerepkör bejelentkezése
 * sikertelen, vagy egy oldal a belépésre irányít (jogosultsági / munkamenet-jellegű – biztonsági besorolású) hiba.
 */
export function exploreMayContinue(results) {
  const fails = results.filter((r) => r.status === 'FAIL')
  if (!fails.length || fails.length > 2) return false
  return !fails.some((r) => /bejelentkezés|belépésre irányított|\/belepes/i.test(r.detail ?? ''))
}
/** Az első lépés kizárólag a fejléc menüjéből választható (a lábléc-link nem menü). */
export const stepSelector = (si) => (si === 0 ? 'header a[href]:visible' : 'a[href]:visible')

let devices = {}
/** Mobilnézet: a fejléc hamburger-menüjének megnyitása, majd a lenyíló csoportok kibontása (valódi kattintással). */
async function openMobileMenu(page) {
  const btn = page.locator('header button[aria-label="Menü megnyitása"]:visible').first()
  if (await btn.count()) { await btn.click(); await page.waitForTimeout(300) }
  const groups = page.locator('header nav[aria-label="Mobil navigáció"] button[aria-expanded="false"]:visible')
  for (let i = 0, n = await groups.count(); i < n; i++) { await groups.nth(0).click().catch(() => {}); await page.waitForTimeout(150) }
}

/** Az oldal látható szövege a süti-hozzájárulási ablak NÉLKÜL (F32.1: annak szövege hamis tartalomegyezést adott). */
export const COOKIE_DIALOG = '[role="dialog"][aria-label="Süti beállítások"]'
async function visibleText(page) {
  return page.evaluate((sel) => { const d = document.querySelector(sel); const t = document.body.innerText; return d ? t.replace(d.innerText, ' ') : t }, COOKIE_DIALOG)
}

function pathOf(href) { try { const u = new URL(href, app); return u.origin === new URL(app).origin ? u.pathname + u.search + u.hash : null } catch { return null } }

async function run() {
  const { chromium, devices: dv } = require('playwright'); devices = dv
  const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : { channel: env.E2E_BROWSER_CHANNEL || undefined })
  const results = [], notes = []
  try {
    for (const role of [...new Set(JOURNEYS.map((j) => j.role))]) {
      const mine = JOURNEYS.filter((j) => j.role === role && (!only || only.includes(j.id)))
      if (!mine.length) continue   // --only: a szűrésen kívüli szerepkör nem jelentkezik be
      if (!acc[role]) { for (const j of mine) results.push({ ...j, status: 'FAIL', detail: 'a fiók nincs a UAT-fióklistában' }); continue }
      const ctx = await browser.newContext(mobile ? { ...devices['Pixel 7'] } : { viewport: { width: 1280, height: 900 } })
      ctx.setDefaultTimeout(30000)
      const page = await ctx.newPage(), errs = []
      // F32.1: a hiba mellé az oldal útvonala is kerüljön (melyik oldalon keletkezett – a menüút több oldalon halad át)
      // Mobilon két platformszintű, bezárható alsó ablak takarhatja a menüt/linkeket, késleltetve (PWA: 2,5 mp) és bármikor
      // megjelenhet. A valódi felhasználó bezárja őket: süti → semleges „Csak szükséges sütik” (analitika nem indul),
      // PWA-telepítési ajánló → „Most nem”. A Playwright locator-handler csak akkor kattint, ha az ablak ténylegesen útban van.
      if (mobile) {
        await page.addLocatorHandler(page.locator('[role="dialog"][aria-label="Süti beállítások"]'), async (d) => { await d.locator('button:has-text("Csak szükséges sütik")').click() })
        await page.addLocatorHandler(page.locator('button[aria-label="Most nem"]'), async (b) => { await b.click() })
      }
      page.on('pageerror', (e) => errs.push(`${pathOf(page.url()) ?? page.url()}: ${String(e.message).slice(0, 160)}`))
      try {
        // a /belepes a middleware dokumentált korlátja alatt van (20 kérés/perc/IP) – NEM lazítjuk: 429 esetén kivárjuk az
        // ablakot (egyszer), és ezt a jelentésben rögzítjük; második 429 már FAIL
        let lr = await page.goto(app + '/belepes')
        if (lr?.status() === 429) {
          notes.push(`${role}: a /belepes 429-et adott (dokumentált 20/perc korlát) – 65 mp várakozás után egy újabb kísérlet`)
          console.log(`INFO  ${role}: /belepes 429 (20/perc korlát) – 65 mp várakozás`); await page.waitForTimeout(65000)
          lr = await page.goto(app + '/belepes'); if (lr?.status() === 429) throw new Error('a /belepes ismét 429-et adott')
        }
        await page.fill('input[type=email]', `${role}@uat.invalid`); await page.fill('input[type=password]', acc[role])
        await Promise.all([page.waitForURL((u) => !/\/belepes/.test(String(u)), { timeout: 30000 }), page.click('button[type=submit]')])
      } catch (e) {
        const d = `bejelentkezés az űrlapon sikertelen: ${String(e.message).split('\n')[0].slice(0, 160)}`
        for (const j of mine) { results.push({ role: j.role, id: j.id, label: j.label, status: 'FAIL', detail: d }); console.log(`FAIL  ${j.id.padEnd(4)} ${j.role.padEnd(22)} ${j.label} – ${d}`) }
        await ctx.close(); continue
      }
      for (const j of mine) {
        errs.length = 0
        const trail = ['/']; let detail = null
        try {
          const r0 = await page.goto(app + '/', { waitUntil: 'domcontentloaded' }); if (!r0 || r0.status() >= 400) throw new Error(`kezdőoldal HTTP ${r0?.status()}`)
          for (const [si, pat] of j.steps.entries()) {
            const re = new RegExp(pat)
            // az ELSŐ lépés kötelezően a fejléc menüjéből indul (a lábléc-link nem menü – F32: a modulok csak ott látszottak)
            const sel = stepSelector(si)
            let target = null   // streamelt (Suspense) listák: a link megjelenésére korlátos ideig (15 mp) várunk
            if (si === 0 && mobile) await openMobileMenu(page)
            for (let t = 0; t < 30 && !target; t++) {
              const hrefs = await page.locator(sel).evaluateAll((as) => as.map((a) => a.getAttribute('href')))
              target = hrefs.map((h) => [h, pathOf(h)]).find(([, p]) => p && re.test(p)) ?? null
              if (!target) await page.waitForTimeout(500)
            }
            if (!target) { detail = `nincs látható ${si === 0 ? 'FEJLÉC-menüpont' : 'link'} ide: ${pat} (oldal: ${trail.at(-1)})`; break }
            // a Next.js Link kliensoldali (soft) navigáció: nincs dokumentumkérés – a cél útvonal dokumentum- ÉS RSC-válaszait figyeljük
            const tpath = target[1].split(/[?#]/)[0], bad = []
            const onResp = (r) => { try { if (new URL(r.url()).pathname === tpath && r.status() >= 400) bad.push(r.status()) } catch {} }
            page.on('response', onResp)
            try {
                await page.locator(si === 0 ? `header a[href="${target[0]}"]:visible` : `a[href="${target[0]}"]:visible`).first().click()
              await page.waitForURL((u) => re.test(pathOf(String(u)) ?? ''), { timeout: 30000 })
              await page.waitForLoadState('load')
              await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})   // korlátos; a tartalomellenőrzés dönt
            } finally { page.off('response', onResp) }
            if (bad.length) { detail = `HTTP ${bad[0]} itt: ${target[1]}`; break }
            trail.push(target[1])
          }
          if (!detail) {
            // a streamelt (Suspense) tartalomra korlátos ideig várunk – a várt szöveg megjelenése dönt, nem az időzítés
            let body = ''
            for (let t = 0; t < 30; t++) { body = await visibleText(page); if (!j.expect || j.expect.test(body) || /Application error|server-side exception/i.test(body)) break; await page.waitForTimeout(500) }
            if (/Application error|server-side exception|Hiba történt|Váratlan hiba/i.test(body)) detail = 'hibaoldal jelent meg'
            else if (/\/belepes/.test(page.url())) detail = 'a belépésre irányított'
            else if (j.expect && !j.expect.test(body)) detail = `a várt tartalom nem látszik (${j.expect}) · URL: ${pathOf(page.url())} · látható szöveg eleje: ${body.replace(/\s+/g, ' ').trim().slice(0, 140)}`
            else if (errs.length) detail = `oldalhiba: ${errs[0]}`
          }
        } catch (e) { detail = String(e.message).split('\n')[0].slice(0, 200) }
        results.push({ role: j.role, id: j.id, label: j.label, status: detail ? 'FAIL' : 'PASS', path: trail.join(' → '), detail })
        console.log(`${detail ? 'FAIL' : 'PASS'}  ${j.id.padEnd(4)} ${j.role.padEnd(22)} ${j.label}${detail ? ` – ${detail}` : ''}`)
      }
      await ctx.close()
    }
  } finally { await browser.close() }
  for (const n of NOT_TESTABLE) { results.push({ ...n, role: '-', status: 'NOT_TESTABLE', detail: n.reason }); console.log(`NOT_TESTABLE  ${n.id.padEnd(4)} ${n.label} – ${n.reason}`) }
  const { pass, fail, exitCode } = summarize(results), mayContinue = exploreMayContinue(results)
  const summary = { generated_at: new Date().toISOString(), app, method: 'bejelentkezés a /belepes űrlapon; a kezdőoldalról az első lépés a fejléc menüjéből, utána kizárólag látható linkekre kattintva', viewport: mobile ? 'Pixel 7 (mobil, hamburger-menü)' : '1280x900 (asztali)', explore_may_continue: mayContinue, failed_functions: results.filter((r) => r.status === 'FAIL').map((r) => `${r.id} ${r.label}`), notes, pass, fail, not_testable: NOT_TESTABLE.length, results }
  mkdirSync(dirname(out + '.json'), { recursive: true })
  writeFileSync(out + '.json', JSON.stringify(summary, null, 2))
  writeFileSync(out + '.md', ['# UAT-előellenőrzés – menünavigáció (helyi, szintetikus)', '', `Időpont: ${summary.generated_at} · Módszer: ${summary.method} · Nézet: ${summary.viewport}`, '',
    `Eredmény: ${pass} PASS · ${fail} FAIL · ${NOT_TESTABLE.length} NOT_TESTABLE (a NOT_TESTABLE nem PASS)`, '',
    ...(fail ? [`Felfedező UAT folytatható: ${mayContinue ? 'IGEN – elszigetelt, nem biztonsági funkcióhiba; a hibás funkció jelölt, ez NEM elfogadás' : 'NEM'}`, ''] : []), ...notes.map((n) => `- Megjegyzés: ${n}`), ...(notes.length ? [''] : []), '| # | Szerepkör | Funkció | Állapot | Menüút / megjegyzés |', '|---|---|---|---|---|',
    ...results.map((r) => `| ${r.id} | ${r.role} | ${r.label} | ${r.status} | ${(r.detail ?? r.path ?? '').replace(/\|/g, '/')} |`), ''].join('\n'))
  console.log(`Összesen: ${pass} PASS, ${fail} FAIL, ${NOT_TESTABLE.length} NOT_TESTABLE → ${out}.md`)
  return exitCode
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  if (env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
  const api = need(env, 'VK_TEST_SUPABASE_URL'); app = need(env, 'E2E_BASE_URL').replace(/\/$/, '')
  try { assertKarrierTestTarget({ env, urls: [api] }) } catch (e) { console.error(`MEGTAGADVA: ${e.message}`); process.exit(2) }
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
  const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3)
  out = arg('out') ?? out; mobile = arg('viewport') === 'mobile'; only = arg('only')?.split(',') ?? null
  acc = Object.fromEntries(readFileSync(arg('accounts') ?? '.vk-test-env/uat-accounts.local.md', 'utf8').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((c) => /@uat\.invalid$/.test(c[2] ?? '')).map((c) => [c[2].split('@')[0], c[3]]))
  process.exitCode = await run()
}
