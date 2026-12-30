#!/usr/bin/env node
/**
 * W4 / F35 + F36 – munkáltatói folyamat böngészős E2E (csak helyi Docker-Supabase + saját `next start`).
 *   VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3404 VK_CHROMIUM_PATH=… VK_AXE_PATH=… \
 *     node --import ./scripts/vk-test-env/_watchdog.mjs scripts/vk-test-env/w4-employer-e2e.mjs [--out=<json>]
 *
 * A meglévő scripts/e2e/vedett-karrier-employer-scenarios-e2e.mjs lefedi: regisztráció, függő fiók, admin jóváhagyás,
 * profil, telephely, munkakör-varázsló, előnézet (munkakör), aktiválás, lehetőség létrehozás/publikálás/módosítás,
 * szüneteltetés, másik munkáltató URL-en, archiválás. Ez a csomag a HIÁNYZÓ forgatókönyveket futtatja:
 *  S1  lehetőség létrehozása böngészőben → „Piszkozat” állapot + munkáltatói előnézet (nem nyilvános; anon 404)
 *  S2  validációs hibák (szerveroldal, HTML5-ellenőrzés kikapcsolva): üres leírás, hiányzó e-mail, rossz URL – adatok megmaradnak
 *  S3  közzététel → „Közzétéve” a lehetőség oldalán és a kezdőlap „Lehetőségeim” listájában, nyilvános oldal 200
 *  S4  admin visszaküldés → „Visszaküldve javításra” + indoklás; nincs közzététel gomb; PostgREST-aktiválás blokkolva
 *  S5  újraküldés moderációra (űrlap) → „Moderációra vár”; ismételt kérés idempotens; admin „Moderációra vár” szűrő
 *  S6  ismételt visszaküldés új indoklással → előzmények (zárolás, újraküldés, visszaküldés) időrendben, admin neve nélkül
 *  S7  feloldás → „Szüneteltetve” (korábban már közzétett), újra közzétehető
 *  S8  archiválás piszkozatból → „Archivált”; szerkesztés oldal: nem módosítható
 *  S9  jogosulatlan hozzáférés: idegen munkáltató – oldal/előnézet/szerkesztés 404, RPC not_owner, PostgREST üres, anon → belépés
 *  S10 megszakított varázsló folytatása: a mentett lépésnél (4.) nyílik
 *  S11 F36: kérdéssúgó (magyarázat + példa) minden kártyán; „Nem tudjuk” ismeretlenként tárolva (nincs értéksor, nem nulla)
 *  S12 munkakör oldal: magyar megnevezések (nem slug / enum), munkakör-visszaküldés + újraküldés
 *  S13 mobil 375 px és 320 px: munkáltatói oldalak – nincs túlcsordulás, axe 0 súlyos, érintési célpont ≥ 24 px
 *  S14 függő (nem jóváhagyott) munkáltató: nincs közzététel/újraküldés
 * Szintetikus adatok (w4emp-*), a végén törlődnek. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { createRequire } from 'node:module'
import { caseStart, onWatchdog, ResultLog, withTimeout } from './_watchdog.mjs'
import { setup, connect, axeSerious, overflowOf, smallTargets } from './_w4-common.mjs'
const require = createRequire(import.meta.url)
const cfg = setup()
const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const out = arg('out') ?? 'e2e-results/w4/employer-e2e.json'
const log = new ResultLog(out, { suite: 'W4 F35/F36 munkáltatói folyamat', app: cfg.app })
const W = await connect(cfg, 'w4emp')
let fail = 0
const ok = (c, name, why = '', extra = {}) => { log.add(name, c, why, extra); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + String(why).slice(0, 600)}`); if (!c) fail++ }
const { chromium } = require('playwright')
const browser = await chromium.launch(cfg.env.VK_CHROMIUM_PATH ? { executablePath: cfg.env.VK_CHROMIUM_PATH } : {})
onWatchdog(async () => { await browser.close().catch(() => {}); await W.cleanup() })
const A = cfg.app
const OPP = id => `${A}/vedett-karrier/munkaltato/lehetosegek/${id}`
async function ctxFor(user, viewport = { width: 1280, height: 900 }) {
  const c = await browser.newContext({ viewport, ...(viewport.width < 500 ? { isMobile: true, hasTouch: true } : {}) })
  if (user) await c.addCookies([W.cookieFor(user.session)])
  const p = await c.newPage(); p.on('dialog', d => d.accept().catch(() => {}))
  p.__errs = []; p.on('pageerror', e => p.__errs.push(e.message.slice(0, 160)))
  return { c, p }
}
const go = (p, url) => withTimeout(p.goto(url, { waitUntil: 'networkidle', timeout: 60000 }), 70000, url)
const stateOf = async p => (await p.getByTestId('vk-opp-lifecycle').getAttribute('data-state').catch(() => null))
async function scenario(name, fn) { caseStart(name); try { await fn() } catch (e) { ok(false, name, e.stack ?? e.message) } }

try {
  const adm = await W.mkAdmin('admin')
  const emp = await W.mkEmployer(adm, 'fo', { activeRole: true })
  const other = await W.mkEmployer(adm, 'idegen', { activeRole: true })
  const pending = await W.mkEmployer(adm, 'fuggo', { approve: false })
  const { c: ec, p } = await ctxFor(emp)
  let oppId = null

  await scenario('S1 lehetőség létrehozása → Piszkozat + előnézet (nem nyilvános)', async () => {
    await go(p, `${A}/vedett-karrier/munkaltato/lehetosegek/new?jobRoleId=${emp.roleId}`)
    await p.fill('#title_override_hu', `W4 szintetikus lehetőség ${W.tag}`)
    await p.fill('#description_hu', 'Szintetikus E2E leírás: csomagok átvétele és rögzítése, nyugodt, kiszámítható tempóban.')
    await p.selectOption('#application_method', 'EMAIL')
    await p.fill('#application_email', emp.email)
    await Promise.all([p.waitForURL(/\/lehetosegek\/[0-9a-f-]{36}$/, { timeout: 30000 }), p.getByRole('button', { name: /Lehetőség mentése/ }).click()])
    oppId = p.url().split('/').pop()
    const st = await stateOf(p)
    const badge = await p.getByTestId('vk-opp-state').innerText().catch(() => '')
    const actions = await p.getByTestId('vk-opp-actions').innerText()
    await go(p, `${OPP(oppId)}/elonezet`)
    const note = await p.getByTestId('vk-opp-preview-note').innerText().catch(() => '')
    const prev = await p.getByTestId('vk-opp-preview').innerText().catch(() => '')
    const { c: anon, p: ap } = await ctxFor(null)
    const pub = await ap.goto(`${A}/vedett-karrier/lehetosegek/${oppId}`, { waitUntil: 'domcontentloaded' })
    await anon.close()
    ok(st === 'draft' && /Piszkozat/.test(badge) && /Előnézet/.test(actions) && /Aktiválás/.test(actions)
      && /NEM nyilvános/.test(note) && prev.includes(`W4 szintetikus lehetőség ${W.tag}`) && prev.includes(emp.email) && pub.status() === 404,
      'S1 lehetőség létrehozása → „Piszkozat” állapot, előnézet tartalommal, nyilvánosan 404', JSON.stringify({ st, badge, note: note.slice(0, 80), pub: pub.status() }))
  })

  await scenario('S2 validációs hibák', async () => {
    const before = Number((await W.db.query(`select count(*) from vk_opportunities where vk_employer_id=$1`, [emp.empId])).rows[0].count)
    const tryCase = async (fill) => {
      await go(p, `${A}/vedett-karrier/munkaltato/lehetosegek/new?jobRoleId=${emp.roleId}`)
      await p.evaluate(() => document.querySelectorAll('form').forEach(f => { f.noValidate = true }))
      await fill()
      await p.getByRole('button', { name: /Lehetőség mentése/ }).click()
      const al = p.locator('main [role="alert"]').first()   // (a Next útvonal-bejelentője is role=alert, ezért a <main>-re szűkítve)
      await al.waitFor({ timeout: 20000 })
      return { alert: await al.innerText(), url: p.url(), desc: await p.inputValue('#description_hu') }
    }
    const r1 = await tryCase(async () => { await p.fill('#description_hu', '   '); await p.selectOption('#application_method', 'EMAIL'); await p.fill('#application_email', emp.email) })
    const r2 = await tryCase(async () => { await p.fill('#description_hu', 'Szintetikus leírás W4 validáció.'); await p.selectOption('#application_method', 'EMAIL') })
    const r3 = await tryCase(async () => { await p.fill('#description_hu', 'Szintetikus leírás W4 validáció URL.'); await p.selectOption('#application_method', 'EXTERNAL_URL'); await p.fill('#application_url', 'nem-url') })
    const after = Number((await W.db.query(`select count(*) from vk_opportunities where vk_employer_id=$1`, [emp.empId])).rows[0].count)
    const english = [r1, r2, r3].some(r => /Too small|Invalid|expected|Required/i.test(r.alert))
    ok(!english && /leírás legalább 10/.test(r1.alert) && /e-mail/i.test(r2.alert) && /webcím|http/.test(r3.alert)
      && r2.desc.includes('W4 validáció') && /\/new/.test(r3.url) && after === before,
      'S2 validációs hibák: üres leírás, hiányzó e-mail, érvénytelen URL – érthető hiba, a beírt adat megmarad, nem jön létre rekord',
      JSON.stringify({ english, r1: r1.alert.slice(0, 120), r2: r2.alert.slice(0, 120), r3: r3.alert.slice(0, 120), desc2: r2.desc, url3: r3.url, before, after }))
  })

  await scenario('S3 közzététel', async () => {
    await go(p, OPP(oppId))
    await Promise.all([p.waitForURL(/ok=aktiv/, { timeout: 30000 }), p.getByRole('button', { name: /Aktiválás \(nyilvánosra\)/ }).click()])
    const st = await stateOf(p)
    await go(p, `${A}/vedett-karrier/munkaltato`)
    const row = await p.getByTestId(`vk-employer-opp-${oppId}`).innerText().catch(() => '')
    const { c: anon, p: ap } = await ctxFor(null)
    const pub = await ap.goto(`${A}/vedett-karrier/lehetosegek/${oppId}`, { waitUntil: 'domcontentloaded' })
    await anon.close()
    const fp = (await W.db.query(`select first_published_at from vk_opportunities where id=$1`, [oppId])).rows[0].first_published_at
    ok(st === 'published' && /Közzétéve/.test(row) && pub.status() === 200 && !!fp, 'S3 közzététel → „Közzétéve” a lehetőségnél és a kezdőlapon, nyilvános oldal 200, első közzététel rögzítve', JSON.stringify({ st, row, pub: pub.status(), fp }))
  })

  await scenario('S4 admin visszaküldés', async () => {
    const h = await adm.c.rpc('vk_admin_moderation_hold', { p_kind: 'opportunity', p_target: oppId, p_reason: 'W4: a leírásból hiányzik a munkaidő. Kérjük, egészítsd ki.' })
    await go(p, OPP(oppId))
    const st = await stateOf(p), reason = await p.getByTestId('vk-opp-moderation-reason').innerText().catch(() => '')
    const hasPublish = await p.getByRole('button', { name: /Aktiválás/ }).count()
    const hasReview = await p.getByRole('button', { name: /Újraküldés moderációra/ }).count()
    const upd = await emp.c.from('vk_opportunities').update({ status: 'active' }).eq('id', oppId).select('id')
    const dbStatus = (await W.db.query(`select status from vk_opportunities where id=$1`, [oppId])).rows[0].status
    ok(!h.error && st === 'rejected' && /hiányzik a munkaidő/.test(reason) && hasPublish === 0 && hasReview === 1 && dbStatus !== 'active',
      'S4 admin visszaküldés → „Visszaküldve javításra” + indoklás; nincs közzététel gomb; közvetlen aktiválás blokkolva',
      JSON.stringify({ err: h.error?.message, st, reason: reason.slice(0, 80), hasPublish, upd: upd.error?.message ?? 'nincs hiba', dbStatus }))
  })

  await scenario('S5 újraküldés moderációra', async () => {
    await p.fill('#vk-review-note', 'Kiegészítettük a munkaidővel (W4).')
    await Promise.all([p.waitForURL(/ok=ujrakuldve/, { timeout: 30000 }), p.getByRole('button', { name: /Újraküldés moderációra/ }).click()])
    const st = await stateOf(p)
    const again = await emp.c.rpc('vk_employer_request_moderation_review', { p_kind: 'opportunity', p_target: oppId, p_note: null })
    const reqs = Number((await W.db.query(`select count(*) from vk_moderation_review_requests where target_id=$1`, [oppId])).rows[0].count)
    const { c: ac, p: ap } = await ctxFor(adm)
    await go(ap, `${A}/admin/vedett-karrier/lehetosegek?szuro=varakozo`)
    const row = await ap.getByTestId(`vk-opp-${oppId}`).innerText().catch(() => '')
    await ac.close()
    ok(st === 'pending_review' && !again.error && again.data === false && reqs === 1 && /Moderációra vár/.test(row) && /Kiegészítettük/.test(row),
      'S5 újraküldés → „Moderációra vár”; ismételt kérés idempotens; az admin „Moderációra vár” szűrőjében megjelenik a megjegyzéssel',
      JSON.stringify({ st, again: again.error?.message ?? again.data, reqs, row: row.slice(0, 160) }))
  })

  await scenario('S6 ismételt visszaküldés + előzmények', async () => {
    const r = await adm.c.rpc('vk_admin_moderation_return', { p_kind: 'opportunity', p_target: oppId, p_reason: 'W4: a munkaidő megvan, de a kapcsolatfelvétel módja nem egyértelmű.' })
    await go(p, OPP(oppId))
    const st = await stateOf(p), reason = await p.getByTestId('vk-opp-moderation-reason').innerText().catch(() => '')
    const hist = await p.getByTestId('vk-opp-moderation-history').evaluate(el => { if (el.tagName === 'DETAILS') el.open = true; return el.innerText }).catch(() => '')
    const ev = (await W.db.query(`select event from vk_moderation_events where target_id=$1 order by id`, [oppId])).rows.map(x => x.event)
    ok(!r.error && st === 'rejected' && /kapcsolatfelvétel módja/.test(reason) && ev.join(',') === 'hold,review_requested,returned'
      && !hist.includes(adm.email) && hist.split('\n').length >= 3,
      'S6 ismételt visszaküldés új indoklással; előzmények: zárolás → újraküldés → visszaküldés (admin személye nélkül)', JSON.stringify({ err: r.error?.message, st, ev, hist: hist.slice(0, 300) }))
  })

  await scenario('S7 feloldás → újra közzétehető', async () => {
    const r = await adm.c.rpc('vk_admin_moderation_release', { p_kind: 'opportunity', p_target: oppId })
    await go(p, OPP(oppId))
    const st = await stateOf(p)
    const canPublish = await p.getByRole('button', { name: /Aktiválás \(nyilvánosra\)/ }).count()
    await Promise.all([p.waitForURL(/ok=aktiv/, { timeout: 30000 }), p.getByRole('button', { name: /Aktiválás \(nyilvánosra\)/ }).click()])
    const st2 = await stateOf(p)
    const ev = (await W.db.query(`select event from vk_moderation_events where target_id=$1 order by id`, [oppId])).rows.map(x => x.event)
    ok(!r.error && st === 'paused' && canPublish === 1 && st2 === 'published' && ev.at(-1) === 'released',
      'S7 feloldás → „Szüneteltetve” (már volt közzétéve), újra közzétehető; előzmény: feloldva', JSON.stringify({ err: r.error?.message, st, st2, ev }))
  })

  await scenario('S8 archiválás piszkozatból', async () => {
    const id = (await W.db.query(`insert into vk_opportunities (vk_employer_id, job_role_id, status, title_override_hu, description_hu, application_method, application_email) values ($1,$2,'draft',$3,'W4 szintetikus piszkozat archiváláshoz.','EMAIL',$4) returning id`,
      [emp.empId, emp.roleId, `W4 archiválandó ${W.tag}`, emp.email])).rows[0].id
    await go(p, OPP(id))
    const st0 = await stateOf(p)
    await Promise.all([p.waitForURL(/ok=lezar/, { timeout: 30000 }), p.getByRole('button', { name: /Lehetőség lezárása/ }).click()])
    const st = await stateOf(p)
    const acts = await p.getByTestId('vk-opp-actions').innerText().catch(() => '')
    await go(p, `${OPP(id)}/szerkesztes`)
    const edit = await p.locator('main').innerText()
    ok(st0 === 'draft' && st === 'archived' && !/Aktiválás|Módosítás/.test(acts) && /nem módosítható/.test(edit),
      'S8 archiválás piszkozatból → „Archivált”; nincs további művelet; a szerkesztés nem érhető el', JSON.stringify({ st0, st, acts: acts.slice(0, 120) }))
  })

  await scenario('S9 jogosulatlan hozzáférés más munkáltató adataihoz', async () => {
    const { c: oc, p: op } = await ctxFor(other)
    const codes = []
    for (const u of [OPP(oppId), `${OPP(oppId)}/elonezet`, `${OPP(oppId)}/szerkesztes`, `${A}/vedett-karrier/munkaltato/munkakorok/${emp.roleId}/szerkesztes`]) {
      const r = await op.goto(u, { waitUntil: 'domcontentloaded' }); const t = await op.locator('body').innerText()
      codes.push({ s: r.status(), leak: t.includes(`W4 szintetikus lehetőség ${W.tag}`) || t.includes(emp.email) })
    }
    await oc.close()
    await adm.c.rpc('vk_admin_moderation_hold', { p_kind: 'opportunity', p_target: oppId, p_reason: 'W4: jogosultsági teszthez zárolva.' })
    const rq = await other.c.rpc('vk_employer_request_moderation_review', { p_kind: 'opportunity', p_target: oppId, p_note: null })
    const sel = await other.c.from('vk_moderation_events').select('id').eq('target_id', oppId)
    const sel2 = await other.c.from('vk_moderation_review_requests').select('target_id').eq('target_id', oppId)
    const { c: anon, p: ap } = await ctxFor(null)
    await ap.goto(`${OPP(oppId)}/elonezet`, { waitUntil: 'domcontentloaded' }); const anonUrl = ap.url()
    await anon.close()
    await adm.c.rpc('vk_admin_moderation_release', { p_kind: 'opportunity', p_target: oppId })
    ok(codes.every(x => x.s === 404 && !x.leak) && /not_owner/.test(rq.error?.message ?? '') && (sel.data ?? []).length === 0 && (sel2.data ?? []).length === 0 && /belepes|login/.test(anonUrl),
      'S9 idegen munkáltató: oldal/előnézet/szerkesztés 404 adatszivárgás nélkül; RPC not_owner; moderációs adatok PostgREST-en üresek; anon → belépés',
      JSON.stringify({ codes, rq: rq.error?.message ?? rq.data, sel: sel.data?.length, sel2: sel2.data?.length, anonUrl }))
  })

  // munkakör a varázslóhoz (piszkozat, telephellyel, családdal, részmunkaidő)
  const fam = (await W.db.query(`select slug, name_hu from job_families where is_active order by display_order limit 1`)).rows[0]
  const wpId = (await W.db.query(`insert into vk_workplaces (vk_employer_id, name_hu, city) values ($1,'W4 szintetikus telephely','Budapest') returning id`, [emp.empId]).catch(() => ({ rows: [{}] }))).rows[0].id ?? null
  const draftRole = (await W.db.query(`insert into vk_job_roles (vk_employer_id, workplace_id, title_hu, job_family_slug, employment_type, summary_hu, status, last_saved_step) values ($1,$2,$3,$4,'part_time','W4 szintetikus összefoglaló.','draft',4) returning id`,
    [emp.empId, wpId, `W4 varázsló ${W.tag}`, fam?.slug ?? null])).rows[0].id

  await scenario('S10 megszakított varázsló folytatása', async () => {
    await go(p, `${A}/vedett-karrier/munkaltato/munkakorok/${draftRole}/szerkesztes`)
    const cur = await p.locator('[aria-current="step"]').first().innerText().catch(() => '')
    ok(/^\s*4\./.test(cur), 'S10 megszakított varázsló: a mentett (4.) lépésnél folytatódik', cur)
  })

  await scenario('S11 F36 súgó + „Nem tudjuk” ismeretlenként', async () => {
    await p.locator('[aria-current="step"]').first().waitFor()
    await p.getByRole('button', { name: /^\s*2\./ }).first().click()
    await p.getByTestId('vk-question-help').first().waitFor({ timeout: 20000 })
    const cards = await p.getByTestId('vk-question-help').count()
    const explains = await p.getByTestId('vk-question-help-explain').allInnerTexts()
    const examples = await p.getByTestId('vk-question-help-example').count()
    const all = (await p.locator('main').innerText())
    const banned = /VédettMunka|alkalmas(ság)?i pont|pontszám/i.test(all)
    const dkBtns = await p.locator('[data-unknown-option="dont_know"]').count(), varBtns = await p.locator('[data-unknown-option="varies"]').count()
    const tips = await p.getByTestId('vk-question-varies-tip').count()   // 2. lépés: env_temperature, env_space_type – beépített „ingadozó/váltakozó” válasz
    const dk = p.getByRole('button', { name: 'Nem tudjuk' }).first()
    await dk.click()
    await p.waitForFunction(() => document.querySelector('[aria-pressed="true"][data-unknown-option="dont_know"]'), null, { timeout: 20000 })
    await p.waitForTimeout(800)
    const unk = (await W.db.query(`select sub_dimension_code, reason from vk_job_role_env_unknowns where job_role_id=$1`, [draftRole])).rows
    const vals = unk.length ? (await W.db.query(`select count(*) from job_role_env_values where job_role_id=$1 and sub_dimension_code=$2`, [draftRole, unk[0].sub_dimension_code])).rows[0].count : '?'
    ok(cards >= 3 && explains.every(t => t.trim().length > 15) && examples === cards && !banned && dkBtns === cards && varBtns === cards && tips >= 1 && unk.length === 1 && unk[0].reason === 'dont_know' && Number(vals) === 0,
      'S11 F36: minden kérdéskártyán magyarázat + példa + „Nem tudjuk”/„Helyzettől függ” (tipp, ahol van beépített változó válasz); „Nem tudjuk” ismeretlenként tárolva (nincs értéksor, nem nulla); nincs tiltott kifejezés',
      JSON.stringify({ cards, examples, banned, dkBtns, varBtns, tips, unk, vals }))
  })

  await scenario('S12 munkakör oldal: magyar megnevezések + munkakör-visszaküldés', async () => {
    await W.db.query(`update vk_job_roles set job_family_slug=$2, employment_type='part_time' where id=$1`, [emp.roleId, fam?.slug ?? null])
    await adm.c.rpc('vk_admin_moderation_hold', { p_kind: 'job_role', p_target: emp.roleId, p_reason: 'W4: a munkakör leírása túl általános, kérjük pontosítsd.' })
    await go(p, `${A}/vedett-karrier/munkaltato/munkakorok/${emp.roleId}`)
    const txt = await p.locator('main').innerText()
    const raw = /part_time|full_time/.test(txt) || (fam && txt.includes(`Munkakörcsalád: ${fam.slug}`))
    const st = await p.getByTestId('vk-role-moderation').getAttribute('data-state').catch(() => null)
    await Promise.all([p.waitForURL(/ok=ujrakuldve/, { timeout: 30000 }), p.getByRole('button', { name: /Újraküldés moderációra/ }).click()])
    const st2 = await p.getByTestId('vk-role-moderation').getAttribute('data-state').catch(() => null)
    await adm.c.rpc('vk_admin_moderation_release', { p_kind: 'job_role', p_target: emp.roleId })
    ok(!raw && /Részmunkaidő/.test(txt) && (!fam || txt.includes(fam.name_hu)) && st === 'rejected' && st2 === 'pending_review',
      'S12 munkakör: „Részmunkaidő” és a család neve (nem enum/slug); visszaküldés indoklással → újraküldés → „Moderációra vár”', JSON.stringify({ raw, st, st2, fam: fam?.name_hu }))
  })

  await scenario('S13 mobil 375/320 px', async () => {
    const res = []
    for (const width of [375, 320]) {
      const { c: mc, p: mp } = await ctxFor(emp, { width, height: 800 })
      for (const path of ['/vedett-karrier/munkaltato', `/vedett-karrier/munkaltato/munkakorok/${emp.roleId}`, `/vedett-karrier/munkaltato/lehetosegek/${oppId}`,
        `/vedett-karrier/munkaltato/lehetosegek/${oppId}/elonezet`, `/vedett-karrier/munkaltato/lehetosegek/new?jobRoleId=${emp.roleId}`, `/vedett-karrier/munkaltato/munkakorok/${draftRole}/szerkesztes`]) {
        await go(mp, `${A}${path}`)
        const ax = width === 375 ? await axeSerious(mp) : { own: [] }
        const of = await overflowOf(mp), small = await smallTargets(mp)
        res.push({ width, path, axe: ax.own.slice(0, 3), of: of.doc, el: of.elements, small: small.slice(0, 4), errs: mp.__errs.slice(0, 2) })
      }
      await mc.close()
    }
    const bad = res.filter(r => r.axe.length || r.of > 1 || r.el.length || r.small.length || r.errs.length)
    ok(bad.length === 0, `S13 mobil: ${res.length} oldalnézet (375 px + 320 px) – nincs túlcsordulás, axe 0 súlyos, érintési célpont ≥ 24 px, nincs JS-hiba`, JSON.stringify(bad))
  })

  await scenario('S14 függő munkáltató', async () => {
    const { c: pc, p: pp } = await ctxFor(pending)
    await go(pp, `${A}/vedett-karrier/munkaltato`)
    const t = await pp.locator('main').innerText()
    const opps = await pp.getByTestId('vk-employer-opps').count()
    const rq = await pending.c.rpc('vk_employer_request_moderation_review', { p_kind: 'opportunity', p_target: oppId, p_note: null })
    await pc.close()
    ok(opps === 0 && !/Aktiválás/.test(t) && /not_owner/.test(rq.error?.message ?? ''), 'S14 függő (nem jóváhagyott) munkáltató: nincs lehetőségkezelés, közzététel, újraküldés', JSON.stringify({ opps, rq: rq.error?.message }))
  })
  await ec.close()
} catch (e) { ok(false, 'váratlan hiba', e.stack ?? e.message) }
finally {
  await browser.close().catch(() => {})
  await W.cleanup()
}
log.flush(fail ? 'FAIL' : 'PASS')
console.log(`\nW4 F35/F36 MUNKÁLTATÓI E2E: ${fail ? 'FAIL' : 'PASS'} (${log.results.length - fail}/${log.results.length}) · eredmény: ${out}`)
process.exit(fail ? 1 : 0)
