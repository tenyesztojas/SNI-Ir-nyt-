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
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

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
    results.push({ no, name, status: 'FAIL', error: String(e?.message ?? e).slice(0, 500) })
    console.log(`FAIL ${no}. ${name}: ${e?.message ?? e}`)
    blocked = true
  } finally {
    if (page) await page.screenshot({ path: join(OUT, `${String(no).padStart(2, '0')}.png`), fullPage: true }).catch(() => {})
  }
}

function expect(cond, msg) { if (!cond) throw new Error(msg) }

const browser = await chromium.launch()
const ctxOptions = VIEWPORT === 'mobile' ? { ...devices['Pixel 7'], locale: 'hu-HU' } : { viewport: { width: 1366, height: 900 }, locale: 'hu-HU' }
const newCtx = () => browser.newContext(ctxOptions)

async function login(page, acc, next) {
  await page.goto(`${BASE}/belepes?next=${encodeURIComponent(next)}`)
  const emailMode = page.getByRole('button', { name: /Belépés e-maillel/ })
  if (await emailMode.isVisible().catch(() => false)) await emailMode.click()
  const form = page.locator('form').filter({ has: page.locator('input[name="password"]') }).first()
  await form.locator('input[name="email"]').fill(acc.email)
  await form.locator('input[name="password"]').fill(acc.password)
  await form.getByRole('button', { name: /^Belépés$/ }).click()
  await page.waitForURL(u => !u.pathname.startsWith('/belepes'), { timeout: 20000 })
}

const anon = await (await newCtx()).newPage()
const emp = await (await newCtx()).newPage()
const emp2 = await (await newCtx()).newPage()
const adm = await (await newCtx()).newPage()

async function adminDecide(action, reason) {
  await adm.goto(`${BASE}/admin/vedett-karrier/munkaltatok`)
  const card = adm.locator('li').filter({ hasText: ORG }).first()
  await card.waitFor({ timeout: 15000 })
  await card.getByRole('button', { name: action }).click()
  if (reason) {
    await card.locator('textarea').fill(reason)
    await card.getByRole('button', { name: /megerősítése/ }).click()
  }
  await adm.waitForTimeout(1500)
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
  await emp.getByRole('button', { name: /Regisztráció beküldése/ }).click()
  await emp.waitForURL(/\/vedett-karrier\/munkaltato$/, { timeout: 20000 })
})

await step(2, 'Jóváhagyásra váró állapot', emp, async () => {
  await emp.getByText('Jóváhagyásra vár').first().waitFor({ timeout: 10000 })
  expect(!(await emp.locator('#vk-workplace-name').isVisible().catch(() => false)), 'függő állapotban telephely-űrlap látszik')
})

await step(3, 'Jogosulatlan munkakör-létrehozás elutasítása (függő munkáltató)', emp, async () => {
  await emp.goto(`${BASE}/vedett-karrier/munkaltato/munkakorok/new`)
  expect(!(await emp.locator('#title').isVisible().catch(() => false)), 'függő munkáltató munkakör-űrlapot kapott')
})

await step(4, 'Adminisztrátori jóváhagyás', adm, async () => {
  await adminDecide('Jóváhagyás')
  await adm.locator('li').filter({ hasText: ORG }).getByText('Jóváhagyott').waitFor({ timeout: 10000 })
})

await step(5, 'Munkahely (telephely) létrehozása', emp, async () => {
  await emp.goto(`${BASE}/vedett-karrier/munkaltato`)
  await emp.locator('#vk-workplace-name').fill(WORKPLACE)
  await emp.getByRole('button', { name: /Telephely hozzáadása/ }).click()
  await emp.getByText(`Telephely mentve: ${WORKPLACE}`).waitFor({ timeout: 15000 })
})

await step(6, 'Munkakör létrehozása (alapadatok)', emp, async () => {
  await emp.goto(`${BASE}/vedett-karrier/munkaltato/munkakorok/new`)
  await emp.locator('#title').fill(ROLE_TITLE)
  await emp.getByRole('button', { name: /Munkakör létrehozása/ }).click()
  await emp.waitForURL(/\/munkakorok\/([0-9a-f-]{36})\/szerkesztes/, { timeout: 20000 })
  state.roleId = emp.url().match(/munkakorok\/([0-9a-f-]{36})/)[1]
  await emp.locator('#workplace').selectOption({ label: WORKPLACE })
  const family = emp.locator('select').nth(1)
  const opts = await family.locator('option').evaluateAll(os => os.map(o => o.value).filter(Boolean))
  await family.selectOption(opts[0])
  await emp.locator('textarea').first().fill('E2E-SZINTETIKUS összefoglaló.')
  const task = emp.locator('input[type="text"]').last()
  await task.fill('E2E-SZINTETIKUS feladat')
  await emp.getByRole('button', { name: /^Mentés$/ }).first().click()
  await emp.getByText(/Mentve/).first().waitFor({ timeout: 15000 })
})

await step(7, 'Munkakörnyezeti értékek rögzítése és aktiválás', emp, async () => {
  for (let s = 2; s <= 6; s++) {
    await emp.getByRole('button', { name: /Következő/ }).last().click()
    await emp.waitForTimeout(800)
    const cards = emp.locator('div.rounded-xl.border.bg-white.p-5.mb-4')
    const n = await cards.count()
    for (let i = 0; i < n; i++) {
      const card = cards.nth(i)
      const radio = card.locator('input[type="radio"]').first()
      if (await radio.count()) await radio.check({ force: true })
      else await card.locator('button').filter({ hasNotText: /Mentés/ }).first().click()
      await card.getByRole('button', { name: /Mentés/ }).click()
      await card.getByText(/Mentve/).waitFor({ timeout: 15000 })
    }
  }
  await emp.getByRole('button', { name: /Következő/ }).last().click()
  await emp.getByRole('button', { name: /Munkakör aktiválása/ }).click()
  await emp.waitForTimeout(2000)
  await emp.goto(`${BASE}/vedett-karrier/munkaltato`)
  await emp.locator('a, div').filter({ hasText: ROLE_TITLE }).first().waitFor({ timeout: 10000 })
})

await step(8, 'Álláslehetőség létrehozása és aktiválása', emp, async () => {
  await emp.goto(`${BASE}/vedett-karrier/munkaltato/lehetosegek/new?jobRoleId=${state.roleId}`)
  await emp.locator('textarea[name="description_hu"]').fill('E2E-SZINTETIKUS lehetőség leírása.')
  await emp.locator('select[name="application_method"]').selectOption('EMAIL')
  await emp.locator('input[name="application_email"]').fill(ACC.employer.email)
  await emp.locator('button[type="submit"]').click()
  await emp.waitForURL(/\/lehetosegek\/([0-9a-f-]{36})/, { timeout: 20000 })
  state.oppId = emp.url().match(/lehetosegek\/([0-9a-f-]{36})/)[1]
  await emp.getByRole('button', { name: /Aktiv/ }).first().click()
  await emp.waitForTimeout(2000)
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
  await adm.locator('li').filter({ hasText: ORG }).getByText('Felfüggesztett').waitFor({ timeout: 10000 })
})

await step(12, 'Publikus láthatóság megszűnése', anon, async () => {
  const r = await anon.goto(`${BASE}/vedett-karrier/lehetosegek/${state.oppId}`)
  expect(!(await anon.content()).includes('E2E-SZINTETIKUS lehetőség leírása') || (r && r.status() === 404), 'felfüggesztés után is látszik a lehetőség')
})

await step(13, 'Jogosulatlan módosítások elutasítása (felfüggesztett munkáltató)', emp, async () => {
  await emp.goto(`${BASE}/vedett-karrier/munkaltato`)
  await emp.getByText('Felfüggesztett').first().waitFor({ timeout: 10000 })
  await emp.goto(`${BASE}/vedett-karrier/munkaltato/munkakorok/${state.roleId}/szerkesztes`)
  expect(!(await emp.locator('#workplace').isVisible().catch(() => false)), 'felfüggesztve is szerkeszthető a munkakör')
  await emp.goto(`${BASE}/vedett-karrier/munkaltato/munkakorok/new`)
  expect(!(await emp.locator('#title').isVisible().catch(() => false)), 'felfüggesztve is létrehozható munkakör')
})

await step(14, 'Adminisztrátori visszaállítás', adm, async () => {
  await adminDecide('Visszaállítás')
  await adm.locator('li').filter({ hasText: ORG }).getByText('Jóváhagyott').waitFor({ timeout: 10000 })
})

await step(15, 'A szolgáltatás ismételt működése', anon, async () => {
  await anon.goto(`${BASE}/vedett-karrier/lehetosegek/${state.oppId}`)
  expect((await anon.content()).includes('E2E-SZINTETIKUS lehetőség leírása'), 'visszaállítás után sem látszik a lehetőség')
})

await browser.close()
const summary = {
  viewport: VIEWPORT, base: BASE, run: RUN_ID,
  pass: results.filter(r => r.status === 'PASS').length,
  fail: results.filter(r => r.status === 'FAIL').length,
  skip: results.filter(r => r.status === 'SKIP').length,
  results, created: { organization: ORG, workplace: WORKPLACE, role: ROLE_TITLE, roleId: state.roleId ?? null, opportunityId: state.oppId ?? null },
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify(summary, null, 2))
console.log(`\n${VIEWPORT}: ${summary.pass} PASS, ${summary.fail} FAIL, ${summary.skip} SKIP → ${join(OUT, 'results.json')}`)
process.exit(summary.fail || summary.skip ? 1 : 0)
