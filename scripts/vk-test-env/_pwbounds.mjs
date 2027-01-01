/**
 * F28 – böngészőszintű, kikényszerített időkorlátok MINDEN Node-tesztcsoportra (a _watchdog.mjs előtöltés hívja).
 *
 * A Playwright alapértelmezett időkorlátja (30 s) a navigációra, a várakozásokra (networkidle is) és a lokátorokra vonatkozik,
 * de NEM a `page.evaluate`-re (pl. axe.run), a `page.pdf`-re és a `browser.close`-ra – ezek korlátlanul várhattak.
 * Itt ezek a prototípus szintjén korlátos várakozást kapnak: túllépéskor `TimeoutError` (látható hiba, nem csendes).
 * Leállítás: a Node nem lő le semmilyen folyamatot pid alapján – a függő böngészőt a Windows Job Object (_vkproc.ps1) /
 * a futtató folyamatcsoportja állítja le a csoport végén, csak a saját folyamatfát.
 *
 *   VK_PW_EVAL_MS (alap 90000) · VK_PW_PDF_MS (alap 120000) · VK_PW_CLOSE_MS (alap 30000)
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'

class PwTimeoutError extends Error { constructor(what, ms) { super(`IDŐKORLÁT (${Math.round(ms / 1000)} s): ${what}`); this.name = 'TimeoutError'; this.code = 'VK_TIMEOUT' } }
export function bounded(p, ms, what) {
  let t
  return Promise.race([Promise.resolve(p).finally(() => clearTimeout(t)), new Promise((_, rej) => { t = setTimeout(() => rej(new PwTimeoutError(what, ms)), ms) })])
}
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d }
export const LIMITS = { evalMs: num(process.env.VK_PW_EVAL_MS, 90000), pdfMs: num(process.env.VK_PW_PDF_MS, 120000), closeMs: num(process.env.VK_PW_CLOSE_MS, 30000) }

/** F31: lezárási (cleanup) időtúllépés – KÜLÖN státusz. A már lefutott ellenőrzések eredményét nem írja felül: nem dob kivételt,
 *  hanem `VK_CLEANUP_FAIL` sort ír (a csoportrekord `cleanup: 'FAIL'`), a szkript pedig folytatódik, és a SAJÁT ellenőrzési
 *  eredményével lép ki (minden böngészős szkript explicit process.exit-tel zár). Kényszerített kilépés NINCS: egy még futó
 *  szkript idő előtti 0-s kódja hamis PASS lenne. A függő böngészőt a futtató saját folyamatfa-leállítása zárja le.
 *  Az ellenőrzések (evaluate/pdf) továbbra is dobnak. */
export function boundedCleanup(p, ms, what, { log = m => process.stderr.write(m + '\n') } = {}) {
  return bounded(p, ms, what).catch(e => {
    if (e?.code !== 'VK_TIMEOUT') throw e
    log(`VK_CLEANUP_FAIL ${what}: ${e.message} – az üzleti eredmény megőrizve, a folyamatfát a futtató zárja le`)
    return undefined
  })
}
const CLEANUP = new Set(['page.close', 'context.close', 'browser.close'])
function wrap(proto, name, ms, what) {
  const orig = proto?.[name]
  if (typeof orig !== 'function' || orig.__vkBounded) return false
  const f = CLEANUP.has(what) ? function (...a) { return boundedCleanup(orig.apply(this, a), ms, what) } : function (...a) { return bounded(orig.apply(this, a), ms, what) }
  f.__vkBounded = true; proto[name] = f; return true
}

/** A Page/Browser/BrowserContext prototípusok korlátozása (idempotens). Visszaadja a korlátozott metódusok listáját. */
export function boundPrototypes({ Page, Browser, BrowserContext, Frame }) {
  const done = []
  if (wrap(Page, 'evaluate', LIMITS.evalMs, 'page.evaluate')) done.push('page.evaluate')
  if (wrap(Page, 'evaluateHandle', LIMITS.evalMs, 'page.evaluateHandle')) done.push('page.evaluateHandle')
  if (wrap(Frame, 'evaluate', LIMITS.evalMs, 'frame.evaluate')) done.push('frame.evaluate')
  if (wrap(Page, 'pdf', LIMITS.pdfMs, 'page.pdf')) done.push('page.pdf')
  if (wrap(Page, 'close', LIMITS.closeMs, 'page.close')) done.push('page.close')
  if (wrap(BrowserContext, 'close', LIMITS.closeMs, 'context.close')) done.push('context.close')
  if (wrap(Browser, 'close', LIMITS.closeMs, 'browser.close')) done.push('browser.close')
  return done
}

/** A futó csoport saját playwright-példányának korlátozása (a munkakönyvtár node_modules-ából, ugyanaz, amit a teszt használ). */
export function installPlaywrightBounds(cwd = process.cwd()) {
  let pw
  try { pw = createRequire(join(cwd, '__vk_pw__.cjs'))('playwright') } catch { return { installed: false, reason: 'nincs playwright' } }
  const BT = Object.getPrototypeOf(pw.chromium)
  if (BT.launch.__vkHooked) return { installed: true, reason: 'már telepítve' }
  const origLaunch = BT.launch
  const hooked = async function (...a) {
    const browser = await origLaunch.apply(this, a)
    try {
      const ctx = await bounded(browser.newContext(), LIMITS.closeMs, 'newContext (prototípus-felderítés)')
      const page = await bounded(ctx.newPage(), LIMITS.closeMs, 'newPage (prototípus-felderítés)')
      boundPrototypes({ Page: Object.getPrototypeOf(page), Frame: Object.getPrototypeOf(page.mainFrame()), Browser: Object.getPrototypeOf(browser), BrowserContext: Object.getPrototypeOf(ctx) })
      await ctx.close().catch(() => {})
    } catch (e) { console.log(`FIGYELEM: böngésző-időkorlátok nem telepíthetők: ${e.message}`) }
    BT.launch = origLaunch   // a prototípusok egyszer korlátozva – további indítások közvetlenül
    return browser
  }
  hooked.__vkHooked = true; BT.launch = hooked
  return { installed: true, reason: 'launch-horog' }
}
