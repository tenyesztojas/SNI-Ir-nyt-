#!/usr/bin/env node
/**
 * W3 – böngészős E2E (F32 böngészés + bejelentés, F34 megosztás) a SAJÁT helyi `next start` szerveren és a helyi
 * Docker-Supabase-en (csak helyi). Keresés, szűrés, lapozás, vissza gomb (URL-állapot), mentés, összehasonlítás,
 * hirdetés bejelentése → admin moderációs lista, megosztás létrehozás → megnyitás → visszavonás → 410; axe (WCAG 2.1 A/AA,
 * serious/critical = 0) 375 és 1440 px-en. Szintetikus fiókok és lehetőségek (@e2e.invalid, `w3-` előtag), a végén törlődnek.
 *
 *   VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3403 VK_CHROMIUM_PATH=… VK_AXE_PATH=… \
 *     node --import ./scripts/vk-test-env/_watchdog.mjs scripts/vk-test-env/w3-browse-share-e2e.mjs [--out=<json>]
 * Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { createRequire } from 'node:module'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { withTimeout, caseStart, ResultLog } from './_watchdog.mjs'
import { makeFixtures } from './discovery-fixtures.mjs'
const require = createRequire(import.meta.url)
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.VK_APP_URL ?? 'http://127.0.0.1:3403').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)
const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const tag = `w3-e2e-${Date.now()}`
const fx = makeFixtures({ api, anonKey, svc, db, tag, createClient })
const log = new ResultLog(out, { suite: 'w3-browse-share-e2e', tag })
let fail = 0
const ok = (c, name, why = '') => { const pass = !!c; if (!pass) fail++; log.add(name, pass, pass ? '' : String(why)); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : ' – ' + why}`) }
async function step(name, fn) { caseStart(name); try { await withTimeout(Promise.resolve().then(fn), 90000, name) } catch (e) { ok(false, name, e?.message ?? e) } }
const cookieFor = s => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
async function axe(page) {
  await page.addScriptTag({ path: env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js') })
  return page.evaluate(async tags => (await window.axe.run(document, { runOnly: tags })).violations
    .filter(x => x.impact === 'serious' || x.impact === 'critical').map(x => ({ id: x.id, n: x.nodes.length, html: x.nodes[0]?.html.slice(0, 140) })), AXE_TAGS)
}
const overflow = page => page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('main *')].map(e => e.getBoundingClientRect().right - document.documentElement.clientWidth)))
async function a11y(page, label) {
  const v = await axe(page), o = await overflow(page)
  ok(v.length === 0 && o <= 1, `${label}: axe serious/critical 0, nincs vízszintes túllógás`, JSON.stringify({ v, o }))
}
const text = page => page.locator('main').textContent()
const VIEWPORTS = [['mobil 375', { width: 375, height: 812 }], ['desktop 1440', { width: 1440, height: 900 }]]
const LIST = `${app}/vedett-karrier/lehetosegek`

const { chromium } = require('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : { channel: env.E2E_BROWSER_CHANNEL || undefined })
try {
  caseStart('fixture')
  const adm = await fx.adminUser()
  const { emp, employerId, opps } = await fx.employerWithOpportunities(adm)
  // +20 aktív lehetőség (összesen 23 a címkével): 12 távmunkás (A munkakör), 8 helyszíni (B munkakör) → 2 lap, szűrhető
  for (let i = 0; i < 20; i++) {
    const role = i < 12 ? opps.A.roleId : opps.B.roleId
    const o = await emp.c.from('vk_opportunities').insert({ vk_employer_id: employerId, job_role_id: role, title_override_hu: `${tag} Lehetőség ${String(i + 1).padStart(2, '0')}`,
      description_hu: `Szintetikus lehetőség ${tag}.`, application_method: 'EXTERNAL_URL', application_url: 'https://example.invalid/jelentkezes', status: 'draft' }).select('id').single()
    if (o.error) throw new Error(`opp: ${o.error.message}`)
    const a = await emp.c.from('vk_opportunities').update({ status: 'active' }).eq('id', o.data.id); if (a.error) throw new Error(`opp act: ${a.error.message}`)
  }
  const TOTAL = 23
  const seekers = { 'mobil 375': await fx.seeker('s375'), 'desktop 1440': await fx.seeker('s1440') }
  for (const s of Object.values(seekers)) {
    const d = await s.c.from('work_preference_documents').insert({ user_id: s.id, career_profile_id: s.profileId, title_hu: `W3 E2E lap ${tag}`,
      generated_text_hu: `W3 E2E lap ${tag}\n\nKommunikáció\n• Írásos kommunikáció: szívesen.`, selected_dimension_codes: ['comm_written'] })
    if (d.error) throw new Error(`doc: ${d.error.message}`)
  }
  console.log(`INFO: fixture kész (${tag}, ${TOTAL} lehetőség)`)

  for (const [vp, viewport] of VIEWPORTS) {
    const seeker = seekers[vp]
    const ctx = await browser.newContext({ viewport }); await ctx.addCookies([cookieFor(seeker.session)]); const page = await ctx.newPage()
    page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(30000)
    const errors = []; page.on('pageerror', e => errors.push(e.message.slice(0, 200)))
    const cardTitles = () => page.locator('[data-testid^="vk-opp-list"] li h3').allTextContents()

    // ── F32 keresés → lapozás → vissza gomb ──
    await step(`[${vp}] keresés, lapozás, vissza gomb`, async () => {
      await page.goto(LIST, { waitUntil: 'networkidle' })
      await page.locator('#vk-q').fill(tag)
      await Promise.all([page.waitForURL(/[?&]q=/), page.getByRole('button', { name: 'Szűrés' }).click()])
      const u1 = new URL(page.url())
      const p1 = await cardTitles()
      const t1 = await text(page)
      ok(u1.searchParams.get('q') === tag && p1.length === 20 && p1.every(t => t.includes(tag)) && /Ezen az oldalon: 1–20\. \(1\. oldal \/ 2\)/.test(t1),
        `[${vp}] keresés: a kifejezés az URL-ben, 1. oldal 20 találattal, állapotsor`, `${page.url()} · ${p1.length} · ${t1.match(/Ezen az oldalon[^)]*\)/)?.[0]}`)
      await a11y(page, `[${vp}] lista (keresés)`)
      await Promise.all([page.waitForURL(/oldal=2/), page.getByRole('link', { name: /Következő oldal/ }).click()])
      const p2 = await cardTitles()
      ok(p2.length === TOTAL - 20 && p2.every(t => !p1.includes(t)) && new URL(page.url()).searchParams.get('q') === tag,
        `[${vp}] 2. oldal: a maradék ${TOTAL - 20} találat, nincs átfedés, a szűrő megmarad`, `${p2.length}`)
      ok(await page.getByRole('link', { name: /Következő oldal/ }).count() === 0 && await page.locator('a[rel="prev"]').count() === 1, `[${vp}] utolsó oldalon nincs „Következő”, van „Előző”`)
      await page.goBack({ waitUntil: 'networkidle' })
      const back = await cardTitles()
      ok(!/oldal=2/.test(page.url()) && JSON.stringify(back) === JSON.stringify(p1) && (await page.locator('#vk-q').inputValue()) === tag,
        `[${vp}] vissza gomb: ugyanaz az 1. oldal, ugyanabban a sorrendben, a keresőmező kitöltve`, page.url())
      await page.goForward({ waitUntil: 'networkidle' })
      ok(/oldal=2/.test(page.url()) && JSON.stringify(await cardTitles()) === JSON.stringify(p2), `[${vp}] előre gomb: a 2. oldal stabilan ugyanaz`)
      // megosztható URL: új, üres környezetben ugyanazt adja
      const anonCtx = await browser.newContext({ viewport }); const ap = await anonCtx.newPage()
      await ap.goto(page.url(), { waitUntil: 'networkidle' })
      ok(JSON.stringify(await ap.locator('[data-testid^="vk-opp-list"] li h3').allTextContents()) === JSON.stringify(p2), `[${vp}] megosztott URL bejelentkezés nélkül ugyanazt a lapot mutatja`)
      await anonCtx.close()
    })

    // ── F32 szűrés + nulla találat ──
    await step(`[${vp}] szűrés és nulla találat`, async () => {
      await page.goto(`${LIST}?q=${encodeURIComponent(tag)}`, { waitUntil: 'networkidle' })
      const remote = page.locator('input[name="hely"][value="remote"]')
      await remote.check()
      await Promise.all([page.waitForURL(/hely=remote/), page.getByRole('button', { name: 'Szűrés' }).click()])
      const list = await page.locator('[data-testid="vk-opp-list"] li h3').allTextContents()
      // A munkakör (távmunka): az eredeti A + 12 új; a többi helyszíni vagy hibrid
      ok(list.length === 13 && new URL(page.url()).searchParams.getAll('hely').join() === 'remote' && await page.locator('[data-testid="vk-opp-pager"]').count() === 0,
        `[${vp}] szűrés (távmunka): 13 egyező találat, egy lap, a szűrő az URL-ben`, `${list.length} ${page.url()}`)
      await page.goto(`${LIST}?q=${encodeURIComponent(tag + '-nincs-ilyen')}`, { waitUntil: 'networkidle' })
      const nr = page.locator('[data-testid="vk-opp-noresult"]')
      ok(await nr.count() === 1 && /szűrők törlése|Szűrők törlése/i.test(await nr.textContent()), `[${vp}] nulla találat: külön üzenet és szűrőtörlés`)
      await a11y(page, `[${vp}] lista (nulla találat)`)
      await page.goto(`${LIST}?q=${encodeURIComponent(tag)}&oldal=999`, { waitUntil: 'networkidle' })
      ok(/\(2\. oldal \/ 2\)/.test(await text(page)), `[${vp}] túl nagy oldalszám → utolsó oldal`)
    })

    // ── F32 mentés + összehasonlítás ──
    await step(`[${vp}] mentés és összehasonlítás`, async () => {
      await page.goto(`${LIST}?q=${encodeURIComponent(tag)}&oldal=2`, { waitUntil: 'networkidle' })
      const titles = await cardTitles()
      const first = titles[0].trim()
      await Promise.all([page.waitForLoadState('networkidle'), page.getByRole('button', { name: new RegExp(`Mentés\\s*:\\s*${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).click()])
      await page.waitForSelector(`button:has-text("★ Mentve")`)
      ok(/oldal=2/.test(page.url()) && await page.getByRole('button', { name: /Mentve – eltávolítás/ }).count() === 1, `[${vp}] mentés: a lapon marad (oldal=2), a gomb „Mentve” állapotra vált`, page.url())
      const n = Number((await db.query(`select count(*)::int n from vk_saved_opportunities where user_id=$1`, [seeker.id])).rows[0].n)
      ok(n === 1, `[${vp}] mentés az adatbázisban (1 sor)`, String(n))
      const boxes = page.locator('input[name="id"][form="vk-opp-compare"]')
      await boxes.nth(0).check(); await boxes.nth(1).check()
      await Promise.all([page.waitForURL(/osszehasonlitas/), page.getByRole('button', { name: 'Összehasonlítás', exact: true }).click()])
      await page.waitForLoadState('networkidle')
      const t = await text(page)
      ok(new URL(page.url()).searchParams.getAll('id').length === 2 && t.includes(titles[0].trim()) && t.includes(titles[1].trim()) && !/pontszám|\d+\s*%/i.test(t),
        `[${vp}] összehasonlítás: a két kiválasztott lehetőség egymás mellett, pontszám nélkül`, page.url())
      await a11y(page, `[${vp}] összehasonlítás`)
    })

    // ── F32 bejelentés → admin lista ──
    await step(`[${vp}] hirdetés bejelentése`, async () => {
      const target = vp === 'mobil 375' ? opps.B : opps.C
      await page.goto(`${app}/vedett-karrier/lehetosegek/${target.oppId}`, { waitUntil: 'networkidle' })
      await page.locator('#bejelentes summary').click()
      await page.locator('input[name="reason"][value="misleading"]').check()
      await page.locator('#vk-report-details').fill('W3 E2E szintetikus bejelentés: a leírás nem egyezik a munkakörrel.')
      await a11y(page, `[${vp}] részletek (bejelentő űrlap nyitva)`)
      await Promise.all([page.waitForURL(/bejelentes=kuldve/), page.getByRole('button', { name: 'Bejelentés elküldése' }).click()])
      const fb = await page.locator('[data-testid="vk-report-feedback"]').textContent()
      ok(/köszön/i.test(fb ?? ''), `[${vp}] bejelentés: visszaigazolás a lapon`, fb)
      ok(await page.locator('#bejelentes form').count() === 0, `[${vp}] sikeres bejelentés után az űrlap nem jelenik meg újra (nincs véletlen ismétlés)`)
      // ismételt bejelentés a lap friss megnyitásával (pl. másik lapfülről): a DB-szintű duplikáció-védelem jelez
      await page.goto(`${app}/vedett-karrier/lehetosegek/${target.oppId}`, { waitUntil: 'networkidle' })
      await page.locator('#bejelentes summary').click()
      await page.locator('input[name="reason"][value="scam"]').check()
      await Promise.all([page.waitForURL(/bejelentes=mar-jelezted/), page.getByRole('button', { name: 'Bejelentés elküldése' }).click()])
      ok(true, `[${vp}] ismételt bejelentés: „már jelezted” (duplikáció-védelem)`)
      const n = Number((await db.query(`select count(*)::int n from vk_opportunity_reports where opportunity_id=$1 and status='open'`, [target.oppId])).rows[0].n)
      ok(n === 1, `[${vp}] egyetlen nyitott bejelentés az adatbázisban`, String(n))
    })

    // ── F34 megosztás: létrehozás → megnyitás → visszavonás → 410 ──
    await step(`[${vp}] megosztás életciklusa`, async () => {
      await page.goto(`${app}/vedett-karrier/preferencialap`, { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: /^Megosztás…/ }).click()
      const days = page.locator('[data-testid="share-days"]')
      ok(JSON.stringify(await days.locator('option').evaluateAll(o => o.map(x => x.value))) === '["1","3","7"]' && (await days.inputValue()) === '7', `[${vp}] lejárat: 1/3/7 nap, alapértelmezés 7`)
      await page.locator('[data-testid="share-consent"] input[type="checkbox"]').check()
      await a11y(page, `[${vp}] preferencialap (megosztás előnézet)`)
      await page.getByRole('button', { name: 'Link létrehozása' }).click()
      const a = page.locator('a[referrerpolicy="no-referrer"][href*="/preferencialap/megosztas/"]')
      await a.waitFor()
      const href = await a.getAttribute('href')
      const tok = href.split('/').pop()
      ok(/^[0-9a-f-]{36}$/.test(tok) && (await a.getAttribute('rel'))?.includes('noreferrer'), `[${vp}] link létrehozva (UUID-token, noreferrer)`, href)
      const stored = (await db.query(`select count(*)::int n from work_preference_documents where user_id=$1 and share_token is not null`, [seeker.id])).rows[0].n
      ok(stored === 0, `[${vp}] a nyers token nincs a lapon tárolva`, String(stored))
      // címzett: üres böngésző-környezet
      const rctx = await browser.newContext({ viewport }); const rp = await rctx.newPage()
      const reqs = []; rp.on('request', r => { if (!r.url().startsWith(app)) reqs.push(r.url()) })
      const r1 = await rp.goto(new URL(href, app).toString(), { waitUntil: 'networkidle' })
      ok(r1.status() === 200 && (await rp.locator('main').textContent()).includes(`W3 E2E lap ${tag}`) && r1.headers()['referrer-policy'] === 'no-referrer' && /no-store/.test(r1.headers()['cache-control'] ?? ''),
        `[${vp}] címzett: a link megnyílik (200, no-referrer, no-store)`, `${r1.status()}`)
      ok(reqs.length === 0, `[${vp}] a megosztási oldal nem küld kérést harmadik félnek`, reqs.join(', '))
      await a11y(rp, `[${vp}] megosztott lap`)
      // újratöltés után a tulajdonos nem látja a nyers tokent
      await page.reload({ waitUntil: 'networkidle' })
      ok(await page.locator('[data-testid="share-active-no-link"]').count() === 1 && !(await page.content()).includes(tok), `[${vp}] újratöltés után a token nem jelenik meg, csak az aktív állapot`)
      await page.getByRole('button', { name: 'Megosztás visszavonása' }).click()
      await page.getByRole('button', { name: /^Megosztás…/ }).waitFor()
      const r2 = await rp.goto(new URL(href, app).toString(), { waitUntil: 'networkidle' })
      const t2 = await rp.locator('body').textContent()
      ok(r2.status() === 410 && rp.url().endsWith('/vedett-karrier/preferencialap/megosztas/megszunt') && !rp.url().includes(tok) && !t2.includes(tag) && /nem érvényes/.test(t2),
        `[${vp}] visszavonás után: 410 a tokenmentes megszűnt-oldalon, a tartalom és az ok nem szivárog`, `${r2.status()} ${rp.url()}`)
      await a11y(rp, `[${vp}] megszűnt link (410)`)
      await rctx.close()
    })

    ok(errors.length === 0, `[${vp}] nincs kliensoldali JavaScript-hiba`, errors.join(' | '))
    await ctx.close()
  }

  // ── admin moderációs lista ──
  for (const [vp, viewport] of VIEWPORTS) {
    await step(`[${vp}] admin: bejelentések a moderációs listában`, async () => {
      const ctx = await browser.newContext({ viewport }); await ctx.addCookies([cookieFor(adm.session)]); const page = await ctx.newPage()
      const r = await page.goto(`${app}/admin/vedett-karrier/lehetosegek`, { waitUntil: 'networkidle' })
      const sec = page.locator('[data-testid="vk-admin-reports"]')
      const t = (await sec.textContent()) ?? ''
      ok(r.status() === 200 && t.includes(opps.B.title) && t.includes(opps.C.title) && !t.includes('@e2e.invalid') && !t.includes(seekers['mobil 375'].id),
        `[${vp}] admin: mindkét bejelentés látszik, bejelentő azonosítása nélkül`, `${r.status()}`)
      await a11y(page, `[${vp}] admin lehetőségek + bejelentések`)
      await ctx.close()
    })
  }
  await step('admin: bejelentés lezárása a felületen', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }); await ctx.addCookies([cookieFor(adm.session)]); const page = await ctx.newPage()
    await page.goto(`${app}/admin/vedett-karrier/lehetosegek`, { waitUntil: 'networkidle' })
    const id = (await db.query(`select id from vk_opportunity_reports where opportunity_id=$1 and status='open'`, [opps.B.oppId])).rows[0].id
    const li = page.locator(`[data-testid="vk-report-${id}"]`)
    await li.getByRole('button', { name: /Elutasítás/ }).click()
    await li.getByRole('button', { name: /Elutasítás.*– megerősítés/ }).click()
    let st = 'open'
    for (let i = 0; i < 20 && st === 'open'; i++) { await page.waitForTimeout(500); st = (await db.query(`select status from vk_opportunity_reports where id=$1`, [id])).rows[0].status }
    const au = Number((await db.query(`select count(*)::int n from vk_admin_audit_events where action='report.resolved' and target_id=$1`, [opps.B.oppId])).rows[0].n)
    ok(st === 'dismissed' && au === 1, 'admin: elutasítás után a bejelentés lezárt, a művelet naplózva', `${st} ${au}`)
    await ctx.close()
  })
} catch (e) {
  ok(false, 'futási hiba', e?.message ?? String(e))
} finally {
  caseStart('takarítás')
  await browser.close().catch(() => {})
  await withTimeout(fx.cleanup(), 60000, 'takarítás').catch(e => console.log(`takarítási hiba: ${e.message}`))
  const left = (await db.query(`select (select count(*) from auth.users where email like $1)::int u, (select count(*) from vk_opportunities where title_override_hu like $2)::int o`, [`${tag}-%`, `${tag}%`])).rows[0]
  console.log(`INFO: takarítás után maradt: ${left.u} fiók, ${left.o} lehetőség`)
  await db.end()
}
const total = log.results.length
console.log(`\nW3 BÖNGÉSZÉS + MEGOSZTÁS E2E (375 + 1440 px, axe): ${fail ? 'FAIL' : 'PASS'} (${total - fail}/${total})`)
log.flush(fail ? 'FAIL' : 'PASS')
process.exit(fail ? 1 : 0)
