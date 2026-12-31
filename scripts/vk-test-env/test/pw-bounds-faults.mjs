#!/usr/bin/env node
/**
 * F28 – böngésző- és eseményhurok-szintű hibainjektálás valódi böngészővel (Linux: VK_CHROMIUM_PATH; Windows CI: msedge).
 * Rövidített korlátokkal bizonyítja, hogy a _watchdog.mjs előtöltés + _pwbounds.mjs ténylegesen kikényszeríti:
 *   1. a soha nem teljesülő page.evaluate-et, 2. a renderert blokkoló végtelen ciklust (evaluate), 3. a page.pdf korlátot,
 *   4. a networkidle-várakozás korlátját, 5. a böngészőzárás korlátozását, 6. a blokkolt fő szál kemény határidejét,
 *   7. a megszakított futás atomi részeredményét (ResultLog az első FAIL-lal).
 * Futtatás: node scripts/vk-test-env/test/pw-bounds-faults.mjs   (kilépési kód 0 = minden PASS)
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..', '..', '..')
const wd = resolve(root, 'scripts/vk-test-env/_watchdog.mjs')
const tmp = mkdtempSync(join(tmpdir(), 'vk-pwb-'))
let pass = 0, fail = 0
const ok = (name, cond, info = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? ` – ${info}` : ''}`) }

function child(name, code, env = {}, timeoutMs = 90000) {
  const f = join(tmp, `${name}.mjs`); writeFileSync(f, code)
  const t0 = Date.now()
  const r = spawnSync(process.execPath, ['--import', `file:///${wd.replace(/\\/g, '/').replace(/^\//, '')}`, f], { cwd: root, encoding: 'utf8', timeout: timeoutMs, env: { ...process.env, ...env } })
  return { code: r.status, signal: r.signal, out: `${r.stdout}${r.stderr}`, sec: (Date.now() - t0) / 1000 }
}

const launch = `
  import { createRequire } from 'node:module'
  const { chromium } = createRequire(process.cwd() + '/x.cjs')('playwright')
  const opt = process.env.VK_CHROMIUM_PATH ? { executablePath: process.env.VK_CHROMIUM_PATH } : process.env.E2E_BROWSER_CHANNEL ? { channel: process.env.E2E_BROWSER_CHANNEL } : {}
  const browser = await chromium.launch({ ...opt, args: ['--no-sandbox'] })
  const page = await browser.newPage()
  const t = async (label, fn) => { const s = Date.now(); try { await fn(); console.log('RES ' + label + ' resolved ' + (Date.now() - s)) } catch (e) { console.log('RES ' + label + ' ' + (e.code || e.name) + ' ' + (Date.now() - s)) } }
`

// 1–5: egy böngésző, rövid korlátok
{
  const r = child('browser', `${launch}
    await page.setContent('<html><body><h1>x</h1></body></html>')
    await t('evalnever', () => page.evaluate(() => new Promise(() => {})))
    await t('evalloop', () => page.evaluate(() => { for (;;) {} }))
    await t('pdf', () => page.pdf())
    const p2 = await browser.newPage(); p2.setDefaultTimeout(2000)
    await p2.route('http://vk.test/hang*', () => {})   // soha nem válaszol
    await p2.route('http://vk.test/', r => r.fulfill({ contentType: 'text/html', body: '<script>let i = 0; setInterval(() => fetch("/hang?" + (i++)).catch(() => {}), 200)</script>' }))
    await p2.goto('http://vk.test/', { waitUntil: 'load' })
    await t('networkidle', () => p2.waitForLoadState('networkidle'))
    console.log('BOUNDED ' + [browser.close.__vkBounded, page.pdf.__vkBounded, page.evaluate.__vkBounded].join(','))
    await t('close', () => browser.close())
    process.exit(0)
  `, { VK_PW_EVAL_MS: '2000', VK_PW_PDF_MS: '1', VK_PW_CLOSE_MS: '20000', VK_E2E_MAX_SEC: '120' }, 120000)
  const res = (l) => (r.out.match(new RegExp(`RES ${l} (\\S+) (\\d+)`)) ?? []).slice(1)
  const [e1, m1] = res('evalnever'); ok('page.evaluate soha nem teljesül → időkorlát', e1 === 'VK_TIMEOUT' && +m1 < 6000, `${e1} ${m1} ms`)
  const [e2, m2] = res('evalloop'); ok('page.evaluate végtelen ciklus a rendererben → időkorlát', e2 === 'VK_TIMEOUT' && +m2 < 6000, `${e2} ${m2} ms`)
  const [e3] = res('pdf'); ok('page.pdf korlát kikényszerítve (1 ms korláttal)', e3 === 'VK_TIMEOUT', e3)
  const [e4, m4] = res('networkidle'); ok('networkidle soha → Playwright-időkorlát', e4 === 'TimeoutError' && +m4 < 8000, `${e4} ${m4} ms`)
  ok('browser.close / page.pdf / page.evaluate korlátozva (prototípus)', /BOUNDED true,true,true/.test(r.out))
  const [e5, m5] = res('close'); ok('browser.close korlátos és lefut', e5 === 'resolved' && +m5 < 20000, `${e5} ${m5} ms`)
  if (fail) console.log(r.out.slice(-3000))
}

// 6: blokkolt fő szál – a setTimeout-alapú watchdog nem fut le, a külön szálas kemény határidő igen
{
  const r = child('hard', `console.log('START blokk'); for (;;) {}`, { VK_E2E_MAX_SEC: '2', VK_E2E_HARD_GRACE_SEC: '2', VK_PW_BOUNDS: '0' }, 30000)
  ok('blokkolt eseményhurok: kemény határidő leállítja (≤ 10 s)', r.sec < 10 && /WATCHDOG: kemény határidő/.test(r.out) && r.code !== 0, `${r.sec.toFixed(1)} s, kód ${r.code ?? r.signal}`)
}

// 7: megszakított futás – az atomi részeredmény az első FAIL-lal megmarad
{
  const out = join(tmp, 'partial.json')
  const r = child('partial', `
    import { ResultLog, caseStart } from 'file:///${wd.replace(/\\/g, '/').replace(/^\//, '')}'
    const log = new ResultLog(${JSON.stringify(out)}, { suite: 'f28' })
    caseStart('a'); log.add('a', true); caseStart('b'); log.add('b', false, 'szándékos'); caseStart('c'); await new Promise(() => setInterval(() => {}, 1000))
  `, { VK_E2E_MAX_SEC: '2', VK_E2E_HARD_GRACE_SEC: '2', VK_PW_BOUNDS: '0' }, 30000)
  let j = null; try { j = JSON.parse(readFileSync(out, 'utf8')) } catch {}
  ok('megszakítás: atomi részeredmény megmarad (2 eset, első FAIL = b, utolsó megkezdett = c)', j && j.total === 2 && j.first_failure?.name === 'b' && j.last_started?.name === 'c' && r.code === 124 && /WATCHDOG:/.test(r.out), `kód ${r.code}, ${j ? `${j.total} eset` : 'nincs fájl'}`)
}

console.log(`PW-BOUNDS-HIBAINJEKTÁLÁS: ${pass} PASS, ${fail} FAIL`)
process.exit(fail ? 1 : 0)
