// Közös E2E-belépés (helyi szerver). A /belepes útvonalnak IP-alapú limitje van (middleware: 20 kérés/perc) – production
// builddel a tesztcsoportok gyorsan egymás után futnak, és ugyanarról az IP-ről túlléphetik. Ez szándékos védelem: a limitet
// nem lazítjuk; 429-es válasznál a szerver által küldött Retry-After időt kivárjuk és újrapróbálunk (legfeljebb 2-szer),
// a várakozást naplózzuk. Az elvárás változatlan: a belépés után az oldal elhagyja a /belepes útvonalat.
export const rateLimitWaits = []

async function wait429(page, res, where) {
  const s = Math.min(70, Math.max(1, Number(res.headers()['retry-after']) || 60))
  rateLimitWaits.push({ where, seconds: s })
  console.log(`  rate limit (429, ${where}) – a szerver Retry-After ideje: ${s} mp, várakozás után újra`)
  await page.waitForTimeout(s * 1000 + 500)   // a szerver által előírt várakozás (nem tetszőleges fix idő)
}

export async function loginVia(page, { base, next, email, password, T = ms => ms, urlTimeout = 30000 }) {
  for (let attempt = 0; ; attempt++) {
    const res = await page.goto(`${base}/belepes?next=${encodeURIComponent(next)}`)
    if (res?.status() === 429 && attempt < 2) { await wait429(page, res, 'GET /belepes'); continue }
    const pw = page.locator('input[name="password"]').first()
    await page.waitForLoadState('networkidle').catch(() => {})
    // A „Belépés e-maillel” gomb lenyitó kapcsoló: csak akkor kattintunk, ha az űrlap még rejtett (kattintás bezárná).
    if (!(await pw.isVisible().catch(() => false))) {
      await page.getByRole('button', { name: /Belépés e-maillel/ }).click()
      await pw.waitFor({ state: 'visible' })
    }
    const form = page.locator('form').filter({ has: pw }).first()
    await form.locator('input[name="email"]').fill(email)
    await form.locator('input[name="password"]').fill(password)
    const [post] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && r.url().startsWith(`${base}/belepes`), { timeout: T(30000) }).catch(() => null),
      form.getByRole('button', { name: /^Belépés$/ }).click(),
    ])
    if (post?.status() === 429 && attempt < 2) { await wait429(page, post, 'POST /belepes'); continue }
    await page.waitForURL(u => !u.pathname.startsWith('/belepes'), { timeout: T(urlTimeout) })
    return
  }
}
