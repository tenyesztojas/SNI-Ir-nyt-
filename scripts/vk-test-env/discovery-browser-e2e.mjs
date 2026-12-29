#!/usr/bin/env node
/**
 * F17/F18 – böngészős E2E valódi CSS-sel (helyi `next start` + helyi Docker-Supabase; csak helyi), desktop 1280 és
 * mobil 375 px, axe (WCAG 2.1 A/AA) a teljes oldalon. Szintetikus fiókok (@e2e.invalid), a végén törlődnek.
 *   VK_TEST_TARGET=local VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… VK_TEST_SERVICE_ROLE_KEY=… VK_TEST_DB_URL=… \
 *     VK_APP_URL=http://127.0.0.1:3204 VK_CHROMIUM_PATH=… node scripts/vk-test-env/discovery-browser-e2e.mjs [--out=<json>]
 * Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { makeFixtures } from './discovery-fixtures.mjs'
const require = createRequire(import.meta.url)
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.VK_APP_URL ?? 'http://127.0.0.1:3204').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)
const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const tag = `c2e2e-${Date.now()}`
const fx = makeFixtures({ api, anonKey, svc, db, tag, createClient })
const results = []; let fail = 0
const ok = (c, name, why = '') => { results.push({ name, pass: !!c }); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const cookieFor = s => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const findings = new Set()
/** Teljes oldal axe; a közös fejléc (C1 munkafolyamat, nem Karrier-komponens) hibái külön, nem elnyelve, megállapításként. */
async function axe(page) {
  await page.addScriptTag({ path: (process.env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js')) })
  const v = await page.evaluate(async tags => (await window.axe.run(document, { runOnly: tags })).violations
    .filter(x => x.impact === 'serious' || x.impact === 'critical').map(x => ({ id: x.id, nodes: x.nodes.map(n => ({ html: n.html.slice(0, 120), target: n.target.join(' ') })) })), AXE_TAGS)
  const inHeader = await page.evaluate(sels => sels.map(s => { try { return !!document.querySelector(s)?.closest('body > div header, header') } catch { return false } }), v.flatMap(x => x.nodes.map(n => n.target)))
  let k = 0; const own = []
  for (const x of v) { const mine = x.nodes.filter(() => !inHeader[k++]); if (mine.length < x.nodes.length) findings.add(`közös fejléc: ${x.id} – ${x.nodes[0].html}`); if (mine.length) own.push({ id: x.id, n: mine.length, where: mine.slice(0, 2).map(n => n.html) }) }
  return own
}
const overflow = page => page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('main *')].map(e => e.getBoundingClientRect().right - document.documentElement.clientWidth)))
const text = page => page.locator('main').textContent()   // textContent: a CSS uppercase nem torzítja
const VIEWPORTS = [['desktop 1280', { width: 1280, height: 900 }], ['mobil 375', { width: 375, height: 812 }]]
const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** gombnév: „Címke” + sr-only „: cím” (az akadálymentes névben a kettőspont elé szóköz kerülhet) */
const nm = (label, title) => new RegExp(`^${esc(label)}\\s*:\\s*${esc(title)}`)
const count = async (sql, p) => Number((await db.query(sql, p)).rows[0].n)

const { chromium } = require('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : {})
async function check(page, label, path) {
  const v = await axe(page), o = await overflow(page), mains = await page.locator('main').count()
  ok(v.length === 0 && o <= 1 && mains === 1, `${label}: axe serious/critical 0, nincs vízszintes túllógás a fő tartalomban, egy main (${path})`, JSON.stringify({ v, o, mains }))
}
try {
  const adm = await fx.adminUser()
  const { opps } = await fx.employerWithOpportunities(adm)
  const seeker = await fx.seeker('seeker')

  for (const [vp, viewport] of VIEWPORTS) {
    const ctx = await browser.newContext({ viewport }); await ctx.addCookies([cookieFor(seeker.session)]); const page = await ctx.newPage()
    const errors = []; page.on('pageerror', e => errors.push(e.message.slice(0, 200)))

    // ── F17 Karrieriránytű ──
    let r = await page.goto(`${app}/vedett-karrier/karrieriranytu`, { waitUntil: 'networkidle' })
    let t = await text(page)
    ok(r.status() === 200 && /Karrieriránytű/.test(t), `[${vp}] F17 Karrieriránytű betölt`, String(r.status()))
    ok(['Dokumentált adat', 'Előzetes adat', 'A te válaszod', 'Bizonytalan következtetés'].every(x => t.includes(x)), `[${vp}] F17 adateredet-jelmagyarázat: dokumentált / előzetes / saját válasz / bizonytalan következtetés`)
    ok(/Amit eddig megadtál/.test(t) && /Zajszint/.test(t) && /helyzettől függ/.test(t), `[${vp}] F17 munkakörnyezeti preferenciák (saját válasz) megjelennek, a bizonytalan válasz semlegesen`)
    ok(/Erősségeid ehhez/.test(t) && /Fejleszthető képességek/.test(t) && /nem jelenti, hogy nem lennél alkalmas/.test(t), `[${vp}] F17 erősségek és fejleszthető képességek; a képességhiány nem alkalmatlanság`)
    ok(!/\d+\s*%|pontszám|legjobb találat|alkalmatlan vagy/i.test(t), `[${vp}] F17 nincs százalék, pontszám, „legjobb találat”`)
    await page.locator('details summary').first().click()
    t = await text(page)
    ok(/Bizonytalan információk/.test(t) && /Tisztázandó kérdések/.test(t) && /Alternatív munkakörök/.test(t) && /Lehetséges következő lépések/.test(t), `[${vp}] F17 részletek: bizonytalanságok, kérdések, alternatívák, következő lépések`)
    await check(page, `[${vp}] F17 Karrieriránytű`, '/karrieriranytu')
    await page.goto(`${app}/vedett-karrier/karrieriranytu?nezet=erdeklodes`, { waitUntil: 'networkidle' })
    ok((await page.locator('a[aria-current="page"]').innerText()).includes('Érdeklődésed alapján'), `[${vp}] F17 érdeklődés-alapú felfedezési nézet`)
    await page.goto(`${app}/vedett-karrier/karrieriranytu`, { waitUntil: 'networkidle' })

    // összehasonlítás (2 munkatípus)
    const boxes = page.locator('input[name="csaladok"]')
    const n = await boxes.count()
    await boxes.nth(0).check(); await boxes.nth(1).check()
    await Promise.all([page.waitForURL(/osszehasonlitas/), page.getByRole('button', { name: 'Összehasonlítás' }).click()])
    await page.waitForLoadState('networkidle')
    t = await text(page)
    const cmpVisible = vp.startsWith('desktop') ? await page.locator('table th[scope="col"]').count() : await page.locator('main section h2').count()
    ok(n >= 3 && /Munkatípusok egymás mellett/.test(t) && cmpVisible >= (vp.startsWith('desktop') ? 3 : 2) && /Fejleszthető képességek/.test(t), `[${vp}] F17 2 munkatípus összehasonlítása egymás mellett`, `boxes ${n}, cols ${cmpVisible}`)
    await check(page, `[${vp}] F17 összehasonlítás`, '/osszehasonlitas')
    r = await page.goto(`${app}/vedett-karrier/karrieriranytu/osszehasonlitas?csaladok=admin-strukturalt`, { waitUntil: 'networkidle' })
    ok(/hiba=osszehasonlitas/.test(page.url()) && /legalább 2/.test(await text(page)), `[${vp}] F17 egy munkatípussal az összehasonlítás nem indul (érthető üzenet)`)

    // fejlődési terv
    await page.goto(`${app}/vedett-karrier/karrieriranytu/fejlodesi-terv?csalad=admin-strukturalt`, { waitUntil: 'networkidle' })
    t = await text(page)
    ok(/Nem kötelező/.test(t) && /nem ígér állást/.test(t), `[${vp}] F17 terv: nem kötelező, nem minősít, nem ígér állást`)
    await check(page, `[${vp}] F17 fejlődési terv (üres)`, '/fejlodesi-terv')
    await Promise.all([page.waitForURL(/ok=hozzaadva/), page.getByRole('button', { name: /^Hozzáadom/ }).first().click()])
    await page.getByLabel('Mi legyen a lépés?').fill(`Saját lépés ${vp}`)
    await page.getByLabel('Megjegyzés (nem kötelező)').fill('Csak egy rövid próba.')
    await page.getByRole('button', { name: 'Lépés mentése' }).click()
    await page.getByRole('heading', { name: `Saját lépés ${vp}` }).waitFor({ timeout: 30000 })
    await Promise.all([page.waitForURL(/ok=allapot/), page.getByRole('button', { name: nm('Szünetel', `Saját lépés ${vp}`) }).click()])
    await page.waitForLoadState('networkidle')
    await page.reload({ waitUntil: 'networkidle' })
    t = await text(page)
    const rows = (await db.query(`select title_hu, status, note_hu from vk_development_steps where user_id=$1 order by position`, [seeker.id])).rows
    ok(t.includes(`Saját lépés ${vp}`) && /Állapot: Szünetel/.test(t) && rows.some(x => x.title_hu === `Saját lépés ${vp}` && x.status === 'paused' && x.note_hu === 'Csak egy rövid próba.'), `[${vp}] F17 terv: lépés mentése, szüneteltetés, újratöltés után megmarad (DB)`, JSON.stringify(rows))
    await check(page, `[${vp}] F17 fejlődési terv (lépésekkel)`, '/fejlodesi-terv')
    await Promise.all([page.waitForURL(/ok=torolve/), page.getByRole('button', { name: nm('Törlés', `Saját lépés ${vp}`) }).click()])
    ok((await count(`select count(*) n from vk_development_steps where user_id=$1 and title_hu=$2`, [seeker.id, `Saját lépés ${vp}`])) === 0, `[${vp}] F17 terv: lépés törölhető`)

    // ── F18 lehetőségek ──
    await page.goto(`${app}/vedett-karrier/lehetosegek?q=${encodeURIComponent(tag)}&kornyezet=csendes`, { waitUntil: 'networkidle' })
    const match = await page.locator('section[aria-labelledby="vk-opp-match"]').innerText()
    const unk = await page.locator('section[aria-labelledby="vk-opp-unknown"]').innerText().catch(() => '')
    ok(match.includes(opps.A.title) && !match.includes(opps.B.title) && unk.includes(opps.C.title) && /Nincs adat erről: Többnyire csendes munkahely/.test(unk), `[${vp}] F18 szűrés: a megfelelő látszik, az eltérő kiesik, a hiányzó adatú külön csoportban marad (ismeretlen ≠ nem felel meg)`)
    ok((await page.getByLabel('Többnyire csendes munkahely').isChecked()), `[${vp}] F18 a szűrő állapota megmarad`)
    await check(page, `[${vp}] F18 lehetőségek (szűrve)`, '/lehetosegek?…')
    await page.goto(`${app}/vedett-karrier/lehetosegek?q=${encodeURIComponent(tag)}&tavmunka=1&reszmunkaido=1&munkarend=flex`, { waitUntil: 'networkidle' })
    ok((await page.locator('section[aria-labelledby="vk-opp-match"]').innerText()).includes(opps.A.title), `[${vp}] F18 összetett szűrés (távmunka + részmunkaidő + munkarend)`)
    // mentés
    await page.goto(`${app}/vedett-karrier/lehetosegek?q=${encodeURIComponent(tag)}`, { waitUntil: 'networkidle' })
    await Promise.all([page.waitForURL(/ok=mentve/), page.getByRole('button', { name: nm('☆ Mentés', opps.A.title) }).click()])
    await page.getByText('Elmentettük a lehetőséget. Csak te látod.').waitFor({ timeout: 30000 })
    ok((await count(`select count(*) n from vk_saved_opportunities where user_id=$1 and opportunity_id=$2`, [seeker.id, opps.A.oppId])) === 1 && (await page.getByRole('button', { name: nm('★ Mentve – eltávolítás', opps.A.title) }).count()) === 1, `[${vp}] F18 mentés: DB-be kerül, a gomb állapota frissül`)
    await page.goto(`${app}/vedett-karrier/karrieriranytu/mentett-lehetosegek`, { waitUntil: 'networkidle' })
    t = await text(page)
    ok(t.includes(opps.A.title) && /Csak te látod|csak te látod/i.test(t), `[${vp}] F18 mentett lehetőségek oldal`)
    await check(page, `[${vp}] F18 mentett lehetőségek`, '/mentett-lehetosegek')
    // részletek
    await page.goto(`${app}/vedett-karrier/lehetosegek/${opps.A.oppId}`, { waitUntil: 'networkidle' })
    t = await text(page); const html = await page.content()
    ok(/Munkakörnyezet/.test(t) && /Teljes távmunka/.test(t) && /Utolsó frissítés/.test(t) && /Hiányzó információ/.test(t) && /Tisztázandó kérdések/.test(t) && /helyzettől függ/.test(t), `[${vp}] F18 részletes munkakörnyezet, aktualitás, hiányzó információ, tisztázandó kérdések`)
    ok(!html.includes('BELSO-MEGJEGYZES-E2E') && !html.includes('Titkosváros-E2E'), `[${vp}] F18 a belső munkáltatói megjegyzés és a telephely címe nem jelenik meg`)
    ok(/Tovább a jelentkezési oldalra/.test(t) && /nem kezeli a jelentkezési folyamatot/.test(t), `[${vp}] F18 jelentkezés a munkáltató külső csatornáján (nincs ATS)`)
    await check(page, `[${vp}] F18 lehetőség részletei`, '/lehetosegek/[id]')
    // összehasonlítás
    await page.goto(`${app}/vedett-karrier/lehetosegek/osszehasonlitas?id=${opps.A.oppId}&id=${opps.B.oppId}`, { waitUntil: 'networkidle' })
    t = await text(page)
    ok(t.includes(opps.A.title) && t.includes(opps.B.title) && /Nincs adat/.test(t) && /Utolsó frissítés/.test(t), `[${vp}] F18 2 lehetőség összehasonlítása (hiányzó adat semlegesen)`)
    await check(page, `[${vp}] F18 lehetőség-összehasonlítás`, '/lehetosegek/osszehasonlitas')
    // eltávolítás a mentettek közül
    await page.goto(`${app}/vedett-karrier/karrieriranytu/mentett-lehetosegek`, { waitUntil: 'networkidle' })
    await Promise.all([page.waitForURL(/ok=eltavolitva/), page.getByRole('button', { name: nm('Eltávolítás', opps.A.title) }).click()])
    ok((await count(`select count(*) n from vk_saved_opportunities where user_id=$1`, [seeker.id])) === 0, `[${vp}] F18 mentés eltávolítható`)
    ok(errors.length === 0, `[${vp}] nincs kliensoldali JavaScript-hiba`, JSON.stringify(errors.slice(0, 3)))
    await ctx.close()
  }

  // ── anonim és hozzájárulás nélküli látogató ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); const page = await ctx.newPage()
    let r = await page.goto(`${app}/vedett-karrier/lehetosegek?q=${encodeURIComponent(tag)}`, { waitUntil: 'networkidle' })
    ok(r.status() === 200 && /Jelentkezz be a mentéshez/.test(await text(page)), 'anon: a lehetőségek nyilvánosak, mentéshez bejelentkezés kell')
    await check(page, 'anon lehetőségek', '/lehetosegek')
    for (const p of ['/vedett-karrier/karrieriranytu', '/vedett-karrier/karrieriranytu/fejlodesi-terv', '/vedett-karrier/karrieriranytu/mentett-lehetosegek', '/vedett-karrier/karrieriranytu/osszehasonlitas?csaladok=a&csaladok=b']) {
      await page.goto(app + p, { waitUntil: 'domcontentloaded' })
      ok(/\/belepes\?next=/.test(page.url()), `anon: ${p} → bejelentkezés`, page.url())
    }
    const raw = await fetch(`${app}/vedett-karrier/karrieriranytu/fejlodesi-terv`, { redirect: 'manual' })
    ok(raw.status >= 300 && raw.status < 400 && /private, no-store/.test(raw.headers.get('cache-control') ?? '') && /noindex/.test(raw.headers.get('x-robots-tag') ?? ''), 'a személyes oldalak nem gyorsítótárazhatók és nem indexelhetők', `${raw.status} ${raw.headers.get('cache-control')}`)
    await ctx.close()
    const nc = await fx.mkUser('nocons')
    for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed']) await nc.c.rpc('vk_record_legal_event', { p_event_type: e })
    const c2 = await browser.newContext(); await c2.addCookies([cookieFor(nc.session)]); const p2 = await c2.newPage()
    await p2.goto(`${app}/vedett-karrier/karrieriranytu/fejlodesi-terv`, { waitUntil: 'domcontentloaded' })
    ok(/\/vedett-karrier\/hozzajarulas\?next=/.test(p2.url()), 'hozzájárulás nélkül: a fejlődési terv a hozzájárulási oldalra irányít', p2.url())
    await p2.goto(`${app}/vedett-karrier/lehetosegek?q=${encodeURIComponent(tag)}`, { waitUntil: 'networkidle' })
    ok(/Mentéshez hozzájárulás szükséges/.test(await p2.locator('main').textContent()), 'hozzájárulás nélkül: mentés helyett tájékoztatás')
    await c2.close()
  }
} catch (e) {
  ok(false, 'futás', e.stack ?? String(e))
} finally {
  await browser.close(); await fx.cleanup(); await db.end()
}
const passed = results.filter(r => r.pass).length
for (const f of findings) console.log(`MEGÁLLAPÍTÁS (nem Karrier-komponens, nem módosítva): ${f}`)
console.log(`\n${passed}/${results.length} PASS`)
if (out) writeFileSync(out, JSON.stringify({ kind: 'LINUX-LOCAL browser E2E', app, tag, passed, total: results.length, results, findings: [...findings] }, null, 2))
process.exit(fail ? 1 : 0)
