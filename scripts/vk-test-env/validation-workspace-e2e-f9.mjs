#!/usr/bin/env node
/**
 * F9 szakértői munkafelület – böngészős E2E (Playwright, valódi CSS), helyi `next start` + helyi Docker-Supabase. Csak helyi.
 *   VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3201 VK_CHROMIUM_PATH=… node scripts/vk-test-env/validation-workspace-e2e-f9.mjs [--out=<json>]
 * Teljes munkafolyamat desktop (1280) ÉS mobil (375) nézetben, külön szintetikus szakértővel:
 *   áttekintés → szűrés (család, aldimenzió, szöveg, forrás) → csoportosítás (család / aldimenzió / forrás) → lapozás →
 *   tétel-részletek → döntések (módosítás, elutasítás, elfogadás, ismeretlenként hagyás, további vizsgálat) → előzmény (verziók) →
 *   tömeges döntés ELŐNÉZETTEL (homogén: mentés; heterogén: blokkolva) → CSV-export a szűrt nézetből (CSV-injekció semlegesítve) →
 *   CSV-import ELŐNÉZET → alkalmazás → ismételt import elutasítva → hibás fájl: hibalista, nem alkalmazható, elvetés.
 *   Minden fő nézeten axe (WCAG 2.1 A/AA): serious/critical = 0; a fő tartalom nem lóg túl vízszintesen.
 * Saját szintetikus csomag és fiókok (@e2e.invalid); a végén csak a saját adatát törli. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
const require = createRequire(import.meta.url)
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.VK_APP_URL ?? 'http://127.0.0.1:3201').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)

const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const admin = createClient(api, svc, { auth: { persistSession: false } })
let fail = 0, n = 0; const results = []
const ok = (c, name, why = '') => { n++; results.push({ name, pass: !!c }); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + String(why).slice(0, 600)}`); if (!c) fail++ }
const tag = `vkf9e2e-${Date.now()}`, uids = []
async function mkUser(label) {
  const email = `${tag}-${label}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error
  uids.push(data.user.id)
  const si = await createClient(api, anonKey, { auth: { persistSession: false } }).auth.signInWithPassword({ email, password }); if (si.error) throw si.error
  return { id: data.user.id, session: si.data.session }
}
const cookieFor = s => ({ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(s)).toString('base64url'), url: app })
async function axe(page) {
  await page.addScriptTag({ path: (process.env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js')) })
  return page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }))
    .violations.map(x => ({ id: x.id, impact: x.impact, n: x.nodes.length, where: x.nodes.slice(0, 2).map(nd => nd.html.slice(0, 120)) })))
}
const serious = v => v.filter(x => x.impact === 'serious' || x.impact === 'critical')
// a saját görgethető tárolóban (overflow-x: auto, billentyűzettel fókuszálható) lévő táblázat nem számít túllógásnak
const overflowOf = page => page.evaluate(() => {
  const inScroller = e => { for (let p = e.parentElement; p && p.tagName !== 'MAIN'; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowX)) return true; return false }
  const w = document.documentElement.clientWidth
  const bad = [...document.querySelectorAll('main *')].filter(e => !inScroller(e)).map(e => ({ d: e.getBoundingClientRect().right - w, t: e.tagName + '.' + String(e.className).slice(0, 60) + ' ' + (e.textContent ?? '').slice(0, 40) })).filter(x => x.d > 1).sort((a, b) => b.d - a.d)
  return bad.length ? { max: bad[0].d, top: bad.slice(0, 3) } : { max: 0 }
})
const body = page => page.locator('main').first().innerText()
async function a11y(page, label) {
  const v = await axe(page), of = await overflowOf(page)
  ok(serious(v).length === 0 && of.max <= 1, `${label}: axe serious/critical 0, nincs vízszintes túllógás`, JSON.stringify({ overflow: of, v: serious(v) }))
}
async function submitAndWait(page, button, re = /[?&](ok|err|import)=/) {
  const resp = page.waitForResponse(r => r.url().includes('/szakertoi-validacio/muvelet'), { timeout: 30000 })
  await button.click()
  const r = await resp
  await page.waitForURL(u => re.test(String(u)), { timeout: 30000, waitUntil: 'domcontentloaded' }).catch(() => {})
  await page.waitForLoadState('networkidle')
  return r.status()
}
async function submitGet(page, button) { await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle' }), button.click()]) }

// ── szintetikus csomag: 3 család × 4 aldimenzió × 6 változat + 1 CSV-injekciós tétel = 73 tétel ──
const FAMS = ['szint-irodai', 'szint-raktar', 'szint-kert'], SUBS = ['env_noise', 'env_light', 'env_crowding', 'env_temperature']
const SRCS = ['onet', 'esco-szint', null], UNCS = ['low', 'medium', 'high', null]
const fixture = []
let k = 0
for (const fam of FAMS) for (const sub of SUBS) for (let v = 0; v < 6; v++) {
  const unknown = sub === 'env_temperature' && v === 5
  fixture.push({ fam, sub, src: SRCS[v % 3], unc: unknown ? null : UNCS[(v + k) % 4] === 'high' ? 'medium' : UNCS[(v + k) % 4], unknown,
    value: unknown ? null : sub === 'env_temperature' ? null : 3, key: (0xf9e00 + k).toString(16).padStart(12, '0'), sum: (0xc0ffee000 + k).toString(16).padStart(16, '0'),
    notes: `Szintetikus forrásmegjegyzés ${fam}/${sub}/${v}`, srcEl: `elem-${sub}` }); k++
}
fixture.push({ fam: 'szint-kert', sub: 'env_noise', src: 'onet', unc: 'low', unknown: false, value: 3, key: (0xf9eff).toString(16).padStart(12, '0'), sum: 'deadbeefdeadbeef',
  notes: '=HYPERLINK("http://tamado.invalid","katt")', srcEl: '@SUM(1+1)' })

const { chromium } = require('playwright')
const browser = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : { channel: env.E2E_BROWSER_CHANNEL || undefined })
let batchId
try {
  const tempOpt = (await db.query(`select categorical_options_json from vkmm_sub_dimensions where code='env_temperature'`)).rows[0].categorical_options_json[0]
  batchId = (await db.query(`insert into vk_validation_batches (code,title_hu,dataset_id,dataset_version,package_sha256) values ($1,'F9 munkafelület E2E (szintetikus)','vk-szint','0.6.0',$2) returning id`, [tag, 'e'.repeat(64)])).rows[0].id
  for (const f of fixture) {
    const val = f.unknown ? null : f.sub === 'env_temperature' ? JSON.stringify(tempOpt) : String(f.value)
    f.id = (await db.query(`insert into vk_validation_items (batch_id,item_key,item_type,job_family_slug,sub_dimension_code,proposed_value,data_status,provenance_kind,source_id,source_element,source_value,transformation,uncertainty,notes,row_checksum)
      values ($1,$2,'environment',$3,$4,$5,$6,'source_transformed',$7,$8,$9,'szint_band_v1',$10,$11,$12) returning id`,
      [batchId, f.key, f.fam, f.sub, val, f.unknown ? 'unknown' : 'value', f.src, f.srcEl, JSON.stringify({ mean: 3.4, n: 12 }), f.unc, f.notes, f.sum])).rows[0].id
  }
  const TOTAL = fixture.length
  const outsider = await mkUser('outsider')
  {
    const ctx = await browser.newContext(); await ctx.addCookies([cookieFor(outsider.session)]); const page = await ctx.newPage()
    await page.goto(`${app}/vedett-karrier/szakertoi-validacio?batch=${batchId}&status=all`, { waitUntil: 'networkidle' })
    const t = await body(page)
    ok(/csak kijelölt szakértőknek/.test(t) && !t.includes('Saját előrehaladás') && !t.includes('szint-raktar'), 'nem szakértő: a munkafelület és a tételek nem láthatók')
    const ex = await page.request.get(`${app}/vedett-karrier/szakertoi-validacio/export?batch=${batchId}&status=all`)
    ok(ex.status() === 403, `nem szakértő: CSV-export 403 (${ex.status()})`)
    await ctx.close()
  }

  for (const [vpName, vp] of [['desktop 1280', { width: 1280, height: 900 }], ['mobil 375', { width: 375, height: 812 }]]) {
    const expert = await mkUser(`expert-${vp.width}`)
    await db.query(`insert into vk_validation_experts (user_id, competences) values ($1,'{environment}')`, [expert.id])
    const ctx = await browser.newContext({ viewport: vp, acceptDownloads: true }); await ctx.addCookies([cookieFor(expert.session)]); const page = await ctx.newPage()
    const errs = []; page.on('pageerror', e => errs.push(e.message.slice(0, 120) + ' @ ' + page.url()))
    const L = s => `[${vpName}] ${s}`
    const base = `${app}/vedett-karrier/szakertoi-validacio?batch=${batchId}`

    // 1) áttekintés
    await page.goto(`${base}&status=all`, { waitUntil: 'networkidle' })
    let t = await body(page)
    ok(t.includes('Saját előrehaladás') && t.includes(`0 / ${TOTAL} eldöntve (0%)`) && t.includes(`Feldolgozatlan tételek (${TOTAL})`) && t.includes('Legutóbbi döntések'), L('áttekintés: előrehaladás, feldolgozatlan tételek, legutóbbi döntések'), t.slice(0, 400))
    ok(t.includes(`Tételek (${TOTAL})`) && t.includes(`1–50. tétel a(z) ${TOTAL} találatból`), L('lista: összes tétel, 50-es lapozás'))
    await a11y(page, L('áttekintés + lista'))

    // 2) szűrés űrlappal (URL-paraméteres, szerveroldali)
    await page.locator('main select[name=family]').selectOption('szint-raktar')
    await page.locator('main select[name=sub]').selectOption('env_noise')
    await submitGet(page, page.getByRole('button', { name: 'Szűrés', exact: true }))
    const expRaktarNoise = fixture.filter(f => f.fam === 'szint-raktar' && f.sub === 'env_noise').length
    ok(/family=szint-raktar/.test(page.url()) && /sub=env_noise/.test(page.url()) && (await body(page)).includes(`Tételek (${expRaktarNoise})`), L(`szűrés család + aldimenzió → ${expRaktarNoise} tétel, URL-ben tárolva`), page.url())
    await page.goto(`${base}&status=all&q=${encodeURIComponent('megvilagitas')}`, { waitUntil: 'networkidle' })
    ok((await body(page)).includes(`Tételek (${fixture.filter(f => f.sub === 'env_light').length})`), L('szabad szöveges keresés aldimenzió-névre, ékezet nélkül'))
    await page.goto(`${base}&status=all&source=__nincs&unc=low`, { waitUntil: 'networkidle' })
    ok((await body(page)).includes(`Tételek (${fixture.filter(f => f.src === null && f.unc === 'low').length})`), L('szűrés forrás (forrás nélkül) + bizonytalanság szerint'))
    // W4/F37: munkaszám (tételazonosító) a listában és munkaszámra keresés
    await page.goto(`${base}&status=all`, { waitUntil: 'networkidle' })
    const wn = await page.getByTestId('vk-val-workno').allInnerTexts()
    ok(wn.length > 0 && wn.every(x => /munkaszám: [0-9a-f]{6,}/.test(x)), L('W4: munkaszám minden listatételnél látható'), JSON.stringify(wn.slice(0, 2)))
    await page.goto(`${base}&status=all&q=${encodeURIComponent(fixture[0].key)}`, { waitUntil: 'networkidle' })
    ok((await body(page)).includes('Tételek (1)'), L('W4: keresés munkaszámra → pontosan 1 tétel'))

    // 3) csoportosítás
    for (const [g, heads] of [['family', FAMS.map(f => `Munkakörcsalád: ${f}`)], ['subdimension', ['Aldimenzió: Zajszint', 'Aldimenzió: Megvilágítás', 'Aldimenzió: Zsúfoltság', 'Aldimenzió: Hőmérséklet']], ['source', ['Forrás: onet', 'Forrás: esco-szint', 'Forrás: Forrás nélkül']]]) {
      await page.goto(`${base}&status=all`, { waitUntil: 'networkidle' })
      await page.locator('main select[name=group]').selectOption(g)
      await submitGet(page, page.getByRole('button', { name: 'Szűrés', exact: true }))
      const h3 = await page.locator('main h3').allInnerTexts()
      ok(heads.every(h => h3.some(x => x.startsWith(h))), L(`csoportosítás: ${g}`), JSON.stringify(h3))
    }
    await a11y(page, L('csoportosított lista (forrás)'))

    // 4) lapozás
    await page.goto(`${base}&status=all`, { waitUntil: 'networkidle' })
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle' }), page.getByRole('link', { name: 'Következő oldal →' }).click()])
    ok((await body(page)).includes(`51–${TOTAL}. tétel a(z) ${TOTAL} találatból`) && /[?&]p=1/.test(page.url()), L('lapozás: 2. oldal'))

    // 5) tétel-részletek + döntések + előzmény
    const it = fixture.filter(f => f.fam === 'szint-raktar' && f.sub === 'env_noise')
    const [i1, i2, i3] = [it[0], it[1], fixture.find(f => f.unknown)]
    const i4 = fixture.find(f => f.fam === 'szint-irodai' && f.sub === 'env_light')
    await page.goto(`${base}&status=all&family=szint-raktar&sub=env_noise`, { waitUntil: 'networkidle' })
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle' }), page.locator(`a[href*="item=${i1.id}"]`).first().click()])
    t = await body(page)
    ok(t.includes('Eredeti forrásérték') && t.includes('"mean":3.4') && t.includes('"n":12') && t.includes('Transzformált (javasolt) érték') && t.includes('3 – ') && t.includes('szint_band_v1') && t.includes(i1.notes),
      L('tétel-részletek: eredeti forrásérték, transzformáció, transzformált érték, indoklás/megjegyzés'), t.slice(t.indexOf('Tételazonosító'), t.indexOf('Tételazonosító') + 700).replace(/\n/g, ' | '))
    await a11y(page, L('tétel-részletek + döntési űrlap'))
    await page.getByRole('radio', { name: 'Módosítom' }).check()
    await page.locator('main select[name=proposedValue]').selectOption('2')
    await submitAndWait(page, page.getByRole('button', { name: 'Döntés mentése', exact: true }))
    ok(/indoklás/i.test(await page.locator('[role=alert]').first().innerText().catch(() => '')), L('módosítás indoklás nélkül → érthető hibaüzenet, nem mentődik'))
    // W4/F37: elutasítás indoklás nélkül sem menthető (és automatikus döntés nem keletkezik)
    await page.goto(`${base}&item=${i1.id}`, { waitUntil: 'networkidle' })
    await page.getByRole('radio', { name: 'Elutasítom' }).check()
    await submitAndWait(page, page.getByRole('button', { name: 'Döntés mentése', exact: true }))
    const rejNo = Number((await db.query('select count(*) from vk_validation_decisions where expert_user_id=$1', [expert.id])).rows[0].count)
    ok(/indoklás/i.test(await page.locator('main [role=alert]').first().innerText().catch(() => '')) && rejNo === 0, L('W4: elutasítás indoklás nélkül → hibaüzenet, semmi nem mentődik (0 döntés)'), String(rejNo))
    await page.goto(`${base}&item=${i1.id}`, { waitUntil: 'networkidle' })
    await page.getByRole('radio', { name: 'Módosítom' }).check()
    await page.locator('main select[name=proposedValue]').selectOption('2')
    await page.getByRole('textbox', { name: /Indoklás \(az elfogadás/ }).fill('E2E: a jellemző munkahely csendesebb.')
    await submitAndWait(page, page.getByRole('button', { name: 'Döntés mentése', exact: true }))
    ok((await body(page)).includes('Döntés mentve'), L('módosítás új értékkel és indoklással mentve'))
    await page.goto(`${base}&item=${i1.id}`, { waitUntil: 'networkidle' })
    await page.getByRole('radio', { name: 'Elutasítom' }).check()
    await page.getByRole('textbox', { name: /Indoklás \(az elfogadás/ }).fill('E2E: mégis elutasítom, a forrás nem igazolt.')
    await submitAndWait(page, page.getByRole('button', { name: 'Döntés mentése', exact: true }))
    await page.goto(`${base}&item=${i1.id}`, { waitUntil: 'networkidle' })
    await page.getByText(/Korábbi döntések – teljes/).click()
    t = await body(page)
    ok(t.includes('Saját · v2 · Elutasítom – E2E: mégis elutasítom') && t.includes('Saját · v1 · Módosítom – E2E: a jellemző munkahely csendesebb.') && /módosítás: 3 – .+ → 2 – /.test(t) && t.includes('Saját állapot: Elutasítva (v2)'),
      L('teljes döntési és módosítási előzmény: v2 elutasítás + v1 módosítás (régi → új érték)'), t.slice(t.indexOf('Korábbi'), t.indexOf('Korábbi') + 500))
    for (const [item, radio, why, src] of [[i2, 'Elfogadom', '', ''], [i3, 'Nem meghatározható', 'E2E: munkahelyfüggő, ismeretlen marad.', ''], [i4, 'További vizsgálatra jelölöm', 'E2E: további forrást kell keresni.', '']]) {
      await page.goto(`${base}&item=${item.id}`, { waitUntil: 'networkidle' })
      await page.getByRole('radio', { name: radio }).check()
      if (why) await page.getByRole('textbox', { name: /Indoklás \(az elfogadás/ }).fill(why)
      if (src) await page.getByLabel(/Forrásmegjegyzés/).fill(src)
      await submitAndWait(page, page.getByRole('button', { name: 'Döntés mentése', exact: true }))
      ok((await body(page)).includes('Döntés mentve'), L(`döntés: ${radio}`), (await body(page)).slice(0, 300))
    }
    const counts = {}
    for (const s of ['accepted', 'modified', 'rejected', 'unknown_kept', 'review']) counts[s] = await page.locator(`main tr[data-state="${s}"] td`).first().innerText()
    ok(counts.accepted === '1' && counts.modified === '0' && counts.rejected === '1' && counts.unknown_kept === '1' && counts.review === '1', L('áttekintés: darabszám állapotonként (elfogadva 1, módosítva 0, elutasítva 1, ismeretlenként 1, további vizsgálat 1)'), JSON.stringify(counts))
    await page.goto(`${base}&status=unknown_kept`, { waitUntil: 'networkidle' })
    ok((await body(page)).includes('Tételek (1)'), L('státuszszűrés: ismeretlenként hagyva → 1'))
    await page.goto(`${base}&status=review`, { waitUntil: 'networkidle' })
    ok((await body(page)).includes('Tételek (1)'), L('státuszszűrés: további vizsgálat → 1'))
    const rec = await page.getByTestId('vk-val-recent').innerText()
    ok(rec.split('\n').length >= 5 && rec.includes('Saját') && rec.includes('További vizsgálatra jelölöm'), L('legutóbbi döntések listája frissül'), rec)

    // 6) tömeges döntés előnézettel
    const crowd = fixture.filter(f => f.sub === 'env_crowding').slice(0, 3)
    await page.goto(`${base}&status=pending&sub=env_crowding&sort=family`, { waitUntil: 'networkidle' })
    for (const c of crowd) await page.locator(`input[name=itemIds][value="${c.id}"]`).check()
    await page.locator('main select[name=bdecision]').selectOption('ELUTASIT')
    await submitGet(page, page.getByRole('button', { name: 'Tömeges döntés előnézete' }))
    const pv = page.getByTestId('vk-val-bulk-preview')
    ok((await pv.getByTestId('vk-val-bulk-count').innerText()) === '3' && (await pv.locator('tr[data-bulk-item]').count()) === 3 && (await pv.innerText()).includes('homogén: igen'), L('tömeges előnézet: 3 érintett tétel listázva, homogén'))
    ok((await db.query('select count(*) from vk_validation_decisions where expert_user_id=$1 and via_bulk', [expert.id])).rows[0].count === '0', L('tömeges előnézet: megerősítés előtt semmi nem mentődött'))
    await a11y(page, L('tömeges döntés előnézete'))
    await pv.getByRole('textbox', { name: /Indoklás/ }).fill('E2E: azonos forráselem és transzformáció, egyenként átnézve.')
    await pv.getByRole('checkbox', { name: /Megerősítem/ }).check()
    await submitAndWait(page, pv.getByRole('button', { name: 'Tömeges döntés mentése' }))
    ok((await body(page)).includes('3 tétel döntése mentve') && (await db.query('select count(*) from vk_validation_decisions where expert_user_id=$1 and via_bulk and decision=$2', [expert.id, 'ELUTASIT'])).rows[0].count === '3', L('tömeges döntés megerősítés után: 3 döntés (via_bulk)'))
    const het = [fixture.find(f => f.sub === 'env_noise' && f.fam === 'szint-kert'), fixture.find(f => f.sub === 'env_light' && f.fam === 'szint-kert')]
    await page.goto(`${base}&status=pending&family=szint-kert&bulk=1&bdecision=ELUTASIT&itemIds=${het[0].id}&itemIds=${het[1].id}`, { waitUntil: 'networkidle' })
    const pv2 = await page.getByTestId('vk-val-bulk-preview').innerText()
    ok(/nem homogének/.test(pv2) && (await page.getByRole('button', { name: 'Tömeges döntés mentése' }).count()) === 0, L('heterogén kijelölés: az előnézet blokkol, nincs mentés gomb'))

    // 7) CSV-export a szűrt nézetből
    await page.goto(`${base}&status=all&family=szint-kert`, { waitUntil: 'networkidle' })
    const exHref = await page.getByRole('link', { name: /CSV-export a jelenlegi szűrt nézetből/ }).getAttribute('href')
    const dl = page.waitForEvent('download')
    await page.getByRole('link', { name: /CSV-export a jelenlegi szűrt nézetből/ }).click()
    const dpath = await (await dl).path()
    const csv = (await import('node:fs')).readFileSync(dpath, 'utf8')
    const { parseCsv } = await import('../../lib/vedett-karrier/validation/model.ts')
    const rows = parseCsv(csv)
    const kert = fixture.filter(f => f.fam === 'szint-kert')
    ok(/family=szint-kert/.test(exHref ?? '') && rows.length - 1 === kert.length && rows.slice(1).every(r => r[2] === 'szint-kert'), L(`CSV-export: csak a szűrt nézet (${kert.length} sor, letöltésként)`), `${exHref} · ${rows.length - 1}`)
    const flat = rows.flat()
    ok(flat.includes(`'=HYPERLINK("http://tamado.invalid","katt")`) && flat.includes("'@SUM(1+1)") && !flat.some(c => /^[=+@]/.test(c) || /^-[^0-9]/.test(c)), L('CSV-export: =, +, -, @ kezdetű cellák semlegesítve'))

    // 8) CSV-import előnézet → alkalmazás → ismételt import elutasítva
    const full = parseCsv((await (await page.request.get(`${app}/vedett-karrier/szakertoi-validacio/export?batch=${batchId}&status=all`)).body()).toString('utf8'))
    const head = full[0], ci = c => head.indexOf(c)
    const byKey = new Map(full.slice(1).map(r => [r[ci('sor_id')], r]))
    const a1 = fixture.find(f => f.fam === 'szint-irodai' && f.sub === 'env_noise' && f.unc === 'low'), a2 = fixture.find(f => f.fam === 'szint-kert' && f.sub === 'env_light' && f.unc !== 'high')
    const set = (f, o) => { const r = byKey.get(f.key); for (const [c, v] of Object.entries(o)) r[ci(c)] = v }
    set(a1, { dontes: 'JOVAHAGY' })
    set(a2, { dontes: 'MODOSIT', javasolt_ertek: '4', indoklas: 'E2E import: erősebb megvilágítás jellemző.' })
    set(crowd[0], { dontes: 'ELUTASIT', indoklas: 'E2E: azonos forráselem és transzformáció, egyenként átnézve.' })   // = a jelenlegi döntés → változatlan
    const encode = rs => '\uFEFF' + rs.map(r => r.map(c => /[";\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(';')).join('\r\n') + '\r\n'
    const good = Buffer.from(encode(full), 'utf8')
    const upload = async (buf, name) => {
      await page.goto(`${base}&status=all`, { waitUntil: 'networkidle' })
      await page.locator('input[type=file][name=csv]').setInputFiles({ name, mimeType: 'text/csv', buffer: buf })
      await submitAndWait(page, page.getByRole('button', { name: 'Előnézet készítése' }))
    }
    await upload(good, 'e2e-dontesek.csv')
    const ip = page.getByTestId('vk-val-import-preview')
    const cnt = async c => (await ip.locator(`[data-count="${c}"]`).innerText())
    ok(await cnt('valid') === '2' && await cnt('errors') === '0' && await cnt('unchanged') === '1' && await cnt('skipped') === String(TOTAL - 3) && (await ip.locator('tr[data-import-row]').count()) === 2,
      L('import előnézet: 2 menthető, 0 hibás, 1 változatlan (duplikáció), a többi döntés nélkül'), await ip.innerText().catch(e => e.message))
    const before = (await db.query('select count(*) from vk_validation_decisions where expert_user_id=$1', [expert.id])).rows[0].count
    ok((await ip.getByTestId('vk-val-import-status').innerText()).includes('még semmi nem mentődött'), L('import előnézet: még semmi nem mentődött'))
    await a11y(page, L('import előnézet'))
    await ip.getByRole('checkbox', { name: /Megerősítem/ }).check()
    await submitAndWait(page, ip.getByRole('button', { name: 'Import alkalmazása' }))
    const after = (await db.query('select count(*) from vk_validation_decisions where expert_user_id=$1', [expert.id])).rows[0].count
    const mod = (await db.query('select proposed_value from vk_validation_decisions where expert_user_id=$1 and item_id=$2 and decision=$3', [expert.id, a2.id, 'MODOSIT'])).rows[0]
    ok((await body(page)).includes('Import alkalmazva: 2 döntés mentve') && Number(after) - Number(before) === 2 && mod?.proposed_value === 4, L('import megerősítés után alkalmazva: pontosan 2 új döntés, a módosított érték helyes'), `${before}→${after}`)
    await upload(good, 'e2e-dontesek-ujra.csv')
    ok(/már betöltötted/.test(await page.locator('[role=alert]').first().innerText().catch(() => '')), L('ismételt import (azonos fájl) elutasítva'))
    const bad = full.map(r => [...r]); const badRow = bad.findIndex(r => r[ci('sor_id')] === a2.key)
    bad[badRow][ci('sor_ellenorzo')] = '0000000000000000'
    bad[bad.findIndex(r => r[ci('sor_id')] === a1.key)][ci('dontes')] = 'ELUTASIT'                           // indoklás nélkül → hibás
    await upload(Buffer.from(encode(bad), 'utf8'), 'e2e-hibas.csv')
    const ip2 = page.getByTestId('vk-val-import-preview')
    ok(await ip2.locator('[data-count="errors"]').innerText() === '2' && (await ip2.locator('tr[data-import-error]').count()) === 2 && (await ip2.getByRole('button', { name: 'Import alkalmazása' }).count()) === 0,
      L('hibás fájl: mindkét hibás sor listázva, az alkalmazás nem érhető el'), await ip2.innerText().catch(e => e.message))
    await submitAndWait(page, ip2.getByRole('button', { name: 'Előnézet elvetése' }))
    ok((await body(page)).includes('Az importelőnézet elvetve'), L('hibás import előnézete elvetve, semmi nem mentődött'))
    ok(Number((await db.query('select count(*) from vk_validation_decisions where expert_user_id=$1', [expert.id])).rows[0].count) === Number(after), L('a hibás és az ismételt import után a döntések száma változatlan'))
    ok(errs.length === 0, L('nincs böngészőoldali JavaScript-hiba'), JSON.stringify(errs.slice(0, 3)))
    await ctx.close()
  }
} catch (e) { ok(false, 'váratlan hiba', e.stack ?? e.message) }
finally {
  await browser.close()
  try {
    await db.query('begin')
    for (const t of ['vk_validation_decisions:trg_vk_validation_decisions_append_only', 'vk_validation_events:trg_vk_validation_events_append_only', 'vk_validation_imports:trg_vk_validation_import_guard']) { const [tb, tr] = t.split(':'); await db.query(`alter table ${tb} disable trigger ${tr}`) }
    if (batchId) {
      await db.query('delete from vk_validation_imports where batch_id=$1', [batchId])
      await db.query('delete from vk_validation_events where batch_id=$1', [batchId])
      await db.query('delete from vk_validation_decisions where item_id in (select id from vk_validation_items where batch_id=$1)', [batchId])
      await db.query('delete from vk_validation_items where batch_id=$1', [batchId]); await db.query('delete from vk_validation_batches where id=$1', [batchId])
    }
    for (const t of ['vk_validation_decisions:trg_vk_validation_decisions_append_only', 'vk_validation_events:trg_vk_validation_events_append_only', 'vk_validation_imports:trg_vk_validation_import_guard']) { const [tb, tr] = t.split(':'); await db.query(`alter table ${tb} enable trigger ${tr}`) }
    await db.query('delete from vk_validation_experts where user_id = any($1::uuid[])', [uids])
    await db.query('commit')
  } catch (e) { await db.query('rollback').catch(() => {}); console.error('takarítás:', e.message) }
  for (const id of uids) await admin.auth.admin.deleteUser(id).catch(() => {})
  await db.end()
}
if (out) writeFileSync(out, JSON.stringify({ suite: 'F9 munkafelület E2E', app, at: new Date().toISOString(), pass: n - fail, total: n, results }, null, 2))
console.log(`\nF9 SZAKÉRTŐI MUNKAFELÜLET E2E (desktop + mobil, axe): ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})`)
process.exit(fail ? 1 : 0)
