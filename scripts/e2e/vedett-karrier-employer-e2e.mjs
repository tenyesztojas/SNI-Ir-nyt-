#!/usr/bin/env node
/**
 * Védett Karrier – munkáltatói folyamat böngészős E2E-tesztje (F1–F1.3)
 *
 * CSAK ELKÜLÖNÍTETT TESZTKÖRNYEZETBEN futtatható (lásd docs/vedett-karrier/F1_3_E2E_GUIDE.md).
 * Production-domainre a szkript nem indul el. Szintetikus adatokat hoz létre:
 * szervezet, telephely, munkakör, lehetőség „E2E-SZINTETIKUS” jelöléssel.
 *
 * Futtatás (példa):
 *   E2E_BASE_URL=https://<teszt-deploy> \
 *   E2E_EMPLOYER_EMAIL=… E2E_EMPLOYER_PASSWORD=… \
 *   E2E_EMPLOYER2_EMAIL=… E2E_EMPLOYER2_PASSWORD=… \
 *   E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… \
 *   E2E_VIEWPORT=desktop   # vagy mobile
 *   node scripts/e2e/vedett-karrier-employer-e2e.mjs
 *
 * Kimenet: e2e-results/<viewport>/results.json + lépésenkénti képernyőkép.
 * A szkript minden lépést külön PASS/FAIL/SKIP eredménnyel rögzít; egy hiba után a
 * tőle függő lépések SKIP állapotot kapnak (nem jelöli sikeresnek a nem futott lépést).
 */
import { evidence } from './_evidence.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loginVia, rateLimitWaits } from './_login.mjs'
import { watchCsp } from './_csp.mjs'


const env = process.env
const BASE = (env.E2E_BASE_URL ?? '').replace(/\/$/, '')
const VIEWPORT = env.E2E_VIEWPORT === 'mobile' ? 'mobile' : 'desktop'
const OUT = join(env.E2E_OUT ?? 'e2e-results', VIEWPORT)
const RUN_ID = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)
const ORG = `E2E-SZINTETIKUS Kft ${RUN_ID}`
const ROLE_TITLE = `E2E-SZINTETIKUS munkakör ${RUN_ID}`
const WORKPLACE = `E2E-SZINTETIKUS telephely ${RUN_ID}`

function need(name) {
  if (!env[name]) { console.error(`Hiányzó környezeti változó: ${name}`); process.exit(2) }
  return env[name]
}
if (!BASE) need('E2E_BASE_URL')
if (/vedettsarok\.hu|sni-iranytu(?!-test)/i.test(BASE) || !/^https?:\/\//.test(BASE)) {
  console.error('Production vagy érvénytelen cím: az E2E csak elkülönített tesztkörnyezetben futhat.')
  process.exit(2)
}
const ACC = {
  employer: { email: need('E2E_EMPLOYER_EMAIL'), password: need('E2E_EMPLOYER_PASSWORD') },
  employer2: { email: need('E2E_EMPLOYER2_EMAIL'), password: need('E2E_EMPLOYER2_PASSWORD') },
  admin: { email: need('E2E_ADMIN_EMAIL'), password: need('E2E_ADMIN_PASSWORD') },
}

const { chromium, devices } = await import('playwright')
mkdirSync(OUT, { recursive: true })
const results = []
const cspViolations = []   // a teljes folyamat CSP-sértései (minden kontextus)
// Windows `next dev`: az első útvonal-fordítás lassú – csak a várakozási időkorlát skálázható (E2E_TIMEOUT_SCALE, 1–5),
// az ellenőrzött feltételek nem változnak.
const SCALE = Math.min(5, Math.max(1, Number(env.E2E_TIMEOUT_SCALE) || 1)), T = ms => Math.round(ms * SCALE)
const DIAG = new WeakMap()   // oldal → { status, console, pageErrors, failed } (csak szintetikus helyi adat)
function watch(page) {
  const d = { status: null, console: [], pageErrors: [], failed: [] }; DIAG.set(page, d)
  const push = (a, v) => { a.push(String(v).slice(0, 300)); if (a.length > 8) a.shift() }
  page.on('console', m => { if (m.type() === 'error') push(d.console, m.text()) })
  page.on('pageerror', e => push(d.pageErrors, e?.message ?? e))
  page.on('response', r => { try {
    if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) d.status = r.status()
    if (r.status() >= 400 && r.url().startsWith(BASE)) push(d.failed, `${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`)
  } catch { /* zárt oldal */ } })
  page.on('requestfailed', q => { if (q.url().startsWith(BASE)) push(d.failed, `ERR ${q.method()} ${new URL(q.url()).pathname} ${q.failure()?.errorText ?? ''}`) })
  return page
}
const state = {}
let blocked = false

async function step(no, name, page, fn, { dependsOnPrevious = true } = {}) {
  if (blocked && dependsOnPrevious) {
    results.push({ no, name, status: 'SKIP', reason: 'egy korábbi lépés hibája miatt nem futott' })
    console.log(`SKIP ${no}. ${name}`)
    return
  }
  try {
    await fn()
    results.push({ no, name, status: 'PASS' })
    console.log(`PASS ${no}. ${name}`)
  } catch (e) {
    const d = page ? DIAG.get(page) : null
    results.push({ no, name, status: 'FAIL', error: String(e?.message ?? e).slice(0, 500),
      url: page ? page.url().replace(BASE, '') : null, http_status: d?.status ?? null, console_errors: d?.console ?? [],
      page_errors: d?.pageErrors ?? [], failed_requests: d?.failed ?? [], screenshot: page ? `${String(no).padStart(2, '0')}.png` : null })
    console.log(`FAIL ${no}. ${name}: ${e?.message ?? e}`)
    blocked = true
  } finally {
    if (page) await page.screenshot({ path: join(OUT, `${String(no).padStart(2, '0')}.png`), fullPage: true }).catch(() => {})
  }
}

function expect(cond, msg) { if (!cond) throw new Error(msg) }

// E2E_BROWSER_CHANNEL=msedge: rendszer-Edge (Windows); üres: Playwright Chromium
// VK_CHROMIUM_PATH (a helyi tesztek meglévő kapcsolója): meglévő Chromium-bináris (pl. Linux CI-konténer); üres: a Playwright saját böngészője
const browser = await chromium.launch(env.E2E_BROWSER_CHANNEL ? { channel: env.E2E_BROWSER_CHANNEL } : env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : {})
const ctxOptions = VIEWPORT === 'mobile' ? { ...devices['Pixel 7'], locale: 'hu-HU' } : { viewport: { width: 1366, height: 900 }, locale: 'hu-HU' }
// A mobilos telepítési ajánló késleltetve jelenik meg és takarja az űrlapot: a tesztben előre
// „elutasítottnak” jelöljük (ugyanaz a kulcs, amit a „Most nem” gomb ír; csak a teszt böngészőjében).
const newCtx = async () => {
  const ctx = await browser.newContext(ctxOptions)
  ctx.setDefaultTimeout(T(30000)); ctx.setDefaultNavigationTimeout(T(30000))
  await ctx.addInitScript(() => { try { localStorage.setItem('pwa-banner-dismissed', String(Date.now())) } catch {} })
  await watchCsp(ctx, cspViolations)
  return ctx
}

async function login(page, acc, next) {
  await loginVia(page, { base: BASE, next, email: acc.email, password: acc.password, T, urlTimeout: 20000 })
  await dismissCookies(page)
}

/**
 * Takaró rétegek bezárása: sütisáv (a legkevesebb adatot gyűjtő „Csak szükséges sütik”) és a mobilos
 * „Tedd ki a VédettSarkot a telefonodra” ajánló („Most nem”), hogy ne takarják az űrlapot.
 */
async function dismissCookies(page) {
  for (const name of [/Csak szükséges sütik/, /^Most nem$/]) {
    const btn = page.getByRole('button', { name })
    if (await btn.isVisible().catch(() => false)) await btn.click()
  }
}

const anon = watch(await (await newCtx()).newPage())
const emp = watch(await (await newCtx()).newPage())
const emp2 = watch(await (await newCtx()).newPage())
const adm = watch(await (await newCtx()).newPage())

/** Kattintás, amely szerveroldali műveletet (POST) indít: a válaszig vár, és hibás válasz esetén elbukik (nincs fix várakozás). */
async function postDone(page, click) {
  const [r] = await Promise.all([page.waitForResponse(x => x.request().method() === 'POST' && x.url().startsWith(BASE), { timeout: T(30000) }), click()])
  expect(r.status() < 400, `a művelet HTTP ${r.status()} választ adott`)
}

async function adminDecide(action, reason) {
  await adm.goto(`${BASE}/admin/vedett-karrier/munkaltatok`)
  const card = adm.locator('li').filter({ hasText: ORG }).first()
  await card.waitFor({ timeout: T(15000) })
  if (reason) {
    await card.getByRole('button', { name: action }).click()
    await card.locator('textarea').fill(reason)
    await postDone(adm, () => card.getByRole('button', { name: /megerősítése/ }).click())
  } else {
    // F20: minden admindöntés megerősítést kér
    await card.getByRole('button', { name: action }).click()
    await postDone(adm, () => card.getByRole('button', { name: /megerősítése/ }).click())
  }
  await adm.reload()
}

await step(0, 'Bejelentkezés: munkáltató, második munkáltató, admin', null, async () => {
  await login(emp, ACC.employer, '/vedett-karrier/munkaltato')
  await login(emp2, ACC.employer2, '/vedett-karrier/munkaltato')
  await login(adm, ACC.admin, '/admin/vedett-karrier/munkaltatok')
})

await step(1, 'Munkáltatói regisztráció', emp, async () => {
  await emp.goto(`${BASE}/vedett-karrier/munkaltato/regisztracio`)
  await emp.locator('#vk-org-name').fill(ORG)
  await emp.locator('#vk-contact-email').fill(ACC.employer.email)
  await emp.locator('input[name="terms_accepted"]').check()   // F5: feltételek kifejezett elfogadása (nincs előre bejelölve)
  await emp.getByRole('button', { name: /Regisztráció beküldése/ }).click()
  await emp.waitForURL(/\/vedett-karrier\/munkaltato$/, { timeout: T(20000) })
})

await step(2, 'Jóváhagyásra váró állapot', emp, async () => {
  await emp.getByText('Jóváhagyásra vár').first().waitFor({ timeout: T(10000) })
  expect(!(await emp.locator('#vk-workplace-name').isVisible().catch(() => false)), 'függő állapotban telephely-űrlap látszik')
})

await step(3, 'Jogosulatlan munkakör-létrehozás elutasítása (függő munkáltató)', emp, async () => {
  await emp.goto(`${BASE}/vedett-karrier/munkaltato/munkakorok/new`)
  expect(!(await emp.locator('#title').isVisible().catch(() => false)), 'függő munkáltató munkakör-űrlapot kapott')
})

await step(4, 'Adminisztrátori jóváhagyás', adm, async () => {
  await adminDecide('Jóváhagyás')
  await adm.locator('li').filter({ hasText: ORG }).first().getByText('Jóváhagyott').first().waitFor({ timeout: T(10000) })
})

await step(5, 'Munkahely (telephely) létrehozása', emp, async () => {
  await emp.goto(`${BASE}/vedett-karrier/munkaltato`)
  await emp.locator('#vk-workplace-name').fill(WORKPLACE)
  await emp.getByRole('button', { name: /Telephely hozzáadása/ }).click()
  await emp.getByText(`Telephely mentve: ${WORKPLACE}`).waitFor({ timeout: T(15000) })
})

await step(6, 'Munkakör létrehozása (alapadatok)', emp, async () => {
  await emp.goto(`${BASE}/vedett-karrier/munkaltato/munkakorok/new`)
  await emp.locator('#title').fill(ROLE_TITLE)
  await emp.getByRole('button', { name: /Munkakör létrehozása/ }).click()
  await emp.waitForURL(/\/munkakorok\/([0-9a-f-]{36})\/szerkesztes/, { timeout: T(20000) })
  state.roleId = emp.url().match(/munkakorok\/([0-9a-f-]{36})/)[1]
  // Step1Basics: #workplace, #family, #summary, „1. feladat” (aria-label)
  await emp.locator('#workplace').selectOption({ label: WORKPLACE })
  const familyValues = await emp.locator('#family option').evaluateAll(os => os.map(o => o.value).filter(Boolean))
  expect(familyValues.length > 0, 'nincs választható munkakörcsalád (a sprint3 seed hiányzik?)')
  await emp.locator('#family').selectOption(familyValues[0])
  await emp.locator('#summary').fill('E2E-SZINTETIKUS tényszerű összefoglaló.')
  await emp.getByLabel('1. feladat').fill('E2E-SZINTETIKUS feladat')
  // „Mentés és tovább →” ment, és a 2. lépésre visz (a varázsló 1. lépésén nincs „Következő” gomb)
  await emp.getByRole('button', { name: /Mentés és tovább/ }).click()
  await emp.getByText(/^2\. /).first().waitFor({ timeout: T(15000) })
})

await step(7, 'Munkakörnyezeti értékek: automatikus mentés, perzisztencia, adatminőség, aktiválás', emp, async () => {
  // F12 (8238ef7): a DimensionQuestionCard a választást AZONNAL menti (nincs külön „Mentés” gomb; „Újrapróbálás” csak hibánál).
  // Stabil lokátorok: data-testid + szerep; a mentés a szerveroldali POST válaszáig vár (postDone), hibás válasz = FAIL.
  const pct = async () => Number(((await emp.getByText(/\d+% kitöltve/).first().textContent()) ?? '').match(/(\d+)%/)?.[1] ?? NaN)
  const radioCards = () => emp.getByTestId('vk-dimension-card').filter({ has: emp.locator('input[type="radio"]') })
  const pctBefore = await pct()
  expect(Number.isFinite(pctBefore), 'a kitöltöttség-jelző nem olvasható')
  const saved = {}
  for (let s = 2; s <= 6; s++) {
    const cards = radioCards()
    await cards.first().waitFor({ timeout: T(15000) })
    await dismissCookies(emp)
    const n = await cards.count()
    expect(n > 0, `a(z) ${s}. lépésen nincs kitölthető kérdés`)
    saved[s] = []
    for (let i = 0; i < n; i++) {
      const card = cards.nth(i)
      const radio = card.locator('input[type="radio"]').first()
      await postDone(emp, () => card.locator('label:has(input[type="radio"])').first().click())
      // a folyamatjelző a mentés végén elhagyja a „Mentés…” állapotot; hibaüzenet (role=alert) nem lehet
      await card.getByRole('status').filter({ hasNotText: 'Mentés…' }).waitFor({ timeout: T(15000) })
      expect((await card.getByRole('alert').count()) === 0, `a(z) ${s}. lépés ${i + 1}. kérdésénél mentési hiba`)
      expect(await radio.isChecked(), `a(z) ${s}. lépés ${i + 1}. kérdésénél a választás nem maradt kijelölve`)
      saved[s].push(await card.getAttribute('data-subdimension'))
    }
    await emp.getByRole('button', { name: /Következő/ }).last().click()
    await emp.getByText(new RegExp(`^${s + 1}\\. `)).first().waitFor({ timeout: T(15000) })
  }
  // adatbázis-perzisztencia: teljes oldal-újratöltés után a szerver visszaolvasott értékei
  await emp.reload()
  for (let s = 2; s <= 6; s++) {
    await emp.getByRole('button', { name: new RegExp(`^${s}\\.(\\s|$)`) }).click()
    for (const code of saved[s]) {
      const card = emp.locator(`[data-testid="vk-dimension-card"][data-subdimension="${code}"]`)
      await card.waitFor({ timeout: T(15000) })
      expect((await card.locator('input[type="radio"]:checked').count()) === 1, `újratöltés után a(z) ${code} értéke nem olvasható vissza`)
    }
  }
  const pctAfter = await pct()
  expect(pctAfter > pctBefore, `az adatminőség (kitöltöttség) nem nőtt: ${pctBefore}% → ${pctAfter}%`)
  state.quality = { before: pctBefore, after: pctAfter, saved: Object.values(saved).flat().length }
  await emp.getByRole('button', { name: /^7\.(\s|$)/ }).click()
  // F28: a postDone bármely POST-válaszra (pl. egy még futó automatikus mentésre) továbblépne, a navigáció pedig megszakítaná
  // az aktiválást (b8b2197 Windows: ERR_ABORTED). Ezért az aktiválás TÉNYLEGES visszaigazolására várunk, hibaüzenet nélkül.
  await emp.getByRole('button', { name: /Munkakör aktiválása/ }).click()
  // siker VAGY a komponens hibaüzenete (p.text-red-600[role=alert]) – a Next route-announcer role=alertje nem számít
  const okMsg = emp.getByText('A munkakör sikeresen aktiválva.'), errMsg = emp.locator('p.text-red-600[role="alert"]')
  await okMsg.or(errMsg).first().waitFor({ timeout: T(30000) })
  expect((await errMsg.count()) === 0, `az aktiválás hibát adott: ${(await errMsg.allTextContents()).join(' ')}`)
  await emp.goto(`${BASE}/vedett-karrier/munkaltato`)
  await emp.getByText(ROLE_TITLE).first().waitFor({ timeout: T(10000) })
})

await step(8, 'Álláslehetőség létrehozása és aktiválása', emp, async () => {
  await emp.goto(`${BASE}/vedett-karrier/munkaltato/lehetosegek/new?jobRoleId=${state.roleId}`)
  await emp.locator('textarea[name="description_hu"]').fill('E2E-SZINTETIKUS lehetőség leírása.')
  await emp.locator('select[name="application_method"]').selectOption('EMAIL')
  await emp.locator('input[name="application_email"]').fill(ACC.employer.email)
  await emp.locator('form').filter({ has: emp.locator('textarea[name="description_hu"]') }).locator('button[type="submit"]').click()
  await emp.waitForURL(/\/lehetosegek\/([0-9a-f-]{36})/, { timeout: T(20000) })
  state.oppId = emp.url().match(/lehetosegek\/([0-9a-f-]{36})/)[1]
  await postDone(emp, () => emp.getByRole('button', { name: /Aktiválás \(nyilvánosra\)/ }).click())
  // az aktivált állapot ténylegesen megjelenik (a lezáró gomb csak aktív lehetőségnél van)
  await emp.getByRole('button', { name: /Lehetőség lezárása/ }).waitFor({ timeout: T(20000) })
})

await step(9, 'Publikus megjelenés (bejelentkezés nélkül)', anon, async () => {
  await anon.goto(`${BASE}/vedett-karrier/lehetosegek/${state.oppId}`)
  expect((await anon.content()).includes('E2E-SZINTETIKUS lehetőség leírása'), 'a lehetőség nem látszik publikusan')
  const r = await anon.goto(`${BASE}/vedett-karrier/munkaltato/munkakorok/${state.roleId}`)
  expect(r && r.status() < 400, 'az aktív munkakör nem látszik publikusan')
})

await step(10, 'Másik munkáltató jogosulatlan hozzáférésének elutasítása', emp2, async () => {
  await emp2.goto(`${BASE}/vedett-karrier/munkaltato/munkakorok/${state.roleId}/szerkesztes`)
  expect(!(await emp2.locator('#workplace').isVisible().catch(() => false)), 'idegen munkakör szerkesztője megnyílt')
  await emp2.goto(`${BASE}/vedett-karrier/munkaltato/lehetosegek/${state.oppId}`)
  expect(!(await emp2.getByRole('button', { name: /Lezár|Aktiv/ }).first().isVisible().catch(() => false)), 'idegen lehetőség kezelhető')
})

await step(11, 'Adminisztrátori felfüggesztés (indoklással)', adm, async () => {
  await adminDecide('Felfüggesztés', 'E2E-SZINTETIKUS felfüggesztési teszt.')
  await adm.locator('li').filter({ hasText: ORG }).first().getByText('Felfüggesztett').first().waitFor({ timeout: T(10000) })
})

await step(12, 'Publikus láthatóság megszűnése', anon, async () => {
  const r = await anon.goto(`${BASE}/vedett-karrier/lehetosegek/${state.oppId}`)
  expect(!(await anon.content()).includes('E2E-SZINTETIKUS lehetőség leírása') || (r && r.status() === 404), 'felfüggesztés után is látszik a lehetőség')
})

await step(13, 'Jogosulatlan módosítások elutasítása (felfüggesztett munkáltató)', emp, async () => {
  await emp.goto(`${BASE}/vedett-karrier/munkaltato`)
  await emp.getByText('Felfüggesztett').first().waitFor({ timeout: T(10000) })
  await emp.goto(`${BASE}/vedett-karrier/munkaltato/munkakorok/${state.roleId}/szerkesztes`)
  expect(!(await emp.locator('#workplace').isVisible().catch(() => false)), 'felfüggesztve is szerkeszthető a munkakör')
  await emp.goto(`${BASE}/vedett-karrier/munkaltato/munkakorok/new`)
  expect(!(await emp.locator('#title').isVisible().catch(() => false)), 'felfüggesztve is létrehozható munkakör')
})

await step(14, 'Adminisztrátori visszaállítás', adm, async () => {
  await adminDecide('Újraaktiválás')
  await adm.locator('li').filter({ hasText: ORG }).first().getByText('Jóváhagyott').first().waitFor({ timeout: T(10000) })
})

await step(15, 'A szolgáltatás ismételt működése', anon, async () => {
  await anon.goto(`${BASE}/vedett-karrier/lehetosegek/${state.oppId}`)
  expect((await anon.content()).includes('E2E-SZINTETIKUS lehetőség leírása'), 'visszaállítás után sem látszik a lehetőség')
})

// független ellenőrzés: a teljes folyamat alatt nem lehet CSP-sértés (a nem futott lépések ettől még SKIP-ek maradnak)
{ const st = cspViolations.length ? 'FAIL' : 'PASS'
  results.push({ no: 16, name: 'Nincs CSP-sértés a teljes folyamatban', status: st, ...(st === 'FAIL' ? { error: cspViolations.slice(0, 5).join(' ¦ ') } : {}) })
  console.log(`${st} 16. Nincs CSP-sértés a teljes folyamatban${st === 'FAIL' ? ' – ' + cspViolations.slice(0, 3).join(' ¦ ') : ''}`) }
await browser.close()
const summary = {
  viewport: VIEWPORT, base: BASE, run: RUN_ID, generated_at: new Date().toISOString(), evidence: evidence(), timeout_scale: SCALE, browser: env.E2E_BROWSER_CHANNEL || 'chromium',
  pass: results.filter(r => r.status === 'PASS').length,
  fail: results.filter(r => r.status === 'FAIL').length,
  skip: results.filter(r => r.status === 'SKIP').length,
  results, created: { organization: ORG, workplace: WORKPLACE, role: ROLE_TITLE, roleId: state.roleId ?? null, opportunityId: state.oppId ?? null },
}
summary.rate_limit_waits = rateLimitWaits   // átlátható: a szerver által előírt 429-várakozások
writeFileSync(join(OUT, 'results.json'), JSON.stringify(summary, null, 2))
console.log(`\n${VIEWPORT}: ${summary.pass} PASS, ${summary.fail} FAIL, ${summary.skip} SKIP → ${join(OUT, 'results.json')}`)
process.exit(summary.fail || summary.skip ? 1 : 0)
