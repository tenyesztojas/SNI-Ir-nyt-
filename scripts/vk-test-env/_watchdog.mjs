/**
 * Védett Karrier – F27: megszakítástűrő tesztvégrehajtás (közös segéd, csak tesztkód).
 *
 * 1. Előtöltésként (`node --import ./scripts/vk-test-env/_watchdog.mjs <teszt>.mjs`): folyamatszintű kemény határidő
 *    (VK_E2E_MAX_SEC, alapértelmezés 1500 s). A határidőn a folyamat `WATCHDOG` sorral, az utolsó megkezdett eset nevével,
 *    124-es kóddal kilép – a futtatónak nem kell külső leállítással (taskkill) próbálkoznia. A Node fő szála nem blokkol
 *    egy függő böngészőművelet alatt (CDP-válaszra vár), ezért az időzítő mindig lefut.
 * 2. Importként: `withTimeout`, `caseStart`, `atomicWriteJson`, `ResultLog` – esetenkénti időkorlát, START/PASS/FAIL napló,
 *    folyamatos, atomi (tmp + rename) eredménymentés. Az első sikertelenség nem íródik felül (újrapróba nem rejti el).
 */
import { writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { Worker, isMainThread } from 'node:worker_threads'
import { installPlaywrightBounds } from './_pwbounds.mjs'
import { dirname } from 'node:path'

const g = globalThis
g.__vkWatchdog ??= { current: null, startedAt: Date.now(), onExpire: [] }
const W = g.__vkWatchdog

export function caseStart(name) { W.current = { name, at: Date.now() }; console.log(`START ${name}`) }
export function onWatchdog(fn) { W.onExpire.push(fn) }

export class TimeoutError extends Error { constructor(what, ms) { super(`IDŐKORLÁT (${Math.round(ms / 1000)} s): ${what}`); this.name = 'TimeoutError'; this.code = 'VK_TIMEOUT' } }
/** Korlátos várakozás bármely ígéretre (böngésző-evaluate, hálózat, adatbázis). Az időkorlát hibaként jelenik meg, nem csendes. */
export function withTimeout(p, ms, what) {
  let t
  // NEM unref: az időkorlátnak akkor is le kell futnia, ha más nem tartja életben a folyamatot
  return Promise.race([Promise.resolve(p).finally(() => clearTimeout(t)), new Promise((_, rej) => { t = setTimeout(() => rej(new TimeoutError(what, ms)), ms) })])
}

export function atomicWriteJson(file, obj) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n'); renameSync(tmp, file)
}

/** Folyamatosan mentett eredménynapló: minden eset után atomi írás; az első FAIL megmarad (`first_failure`). */
export class ResultLog {
  constructor(file, meta = {}) {
    this.file = file; this.meta = meta; this.results = []; this.firstFailure = null; this.status = 'RUNNING'
    onWatchdog(() => { if (this.status === 'RUNNING') this.flush('WATCHDOG') })   // F28: a leállítás előtt az utolsó megkezdett eset is rögzül
  }
  add(name, pass, why = '', extra = {}) {
    const r = { name, pass: !!pass, at: new Date().toISOString(), ms: W.current?.name === name ? Date.now() - W.current.at : null, ...(pass ? {} : { why: String(why).slice(0, 2000) }), ...extra }
    this.results.push(r); if (!pass && !this.firstFailure) this.firstFailure = r
    this.flush(); return r
  }
  flush(status = this.status) {
    this.status = status
    if (!this.file) return
    const fail = this.results.filter(r => !r.pass).length
    atomicWriteJson(this.file, { ...this.meta, status, at: new Date().toISOString(), total: this.results.length, pass: this.results.length - fail, fail,
      first_failure: this.firstFailure, last_started: W.current, results: this.results })
  }
}

// ── előtöltés: kemény határidő ─────────────────────────────────────────────
const maxSec = Number(process.env.VK_E2E_MAX_SEC ?? 1500)
// F30: NODE_OPTIONS-ból (--import) betöltve a Worker-szálak is újratöltik az előtöltést – szálon belül ezért semmit nem
// indítunk (különben minden szál újabb határidő-szálat indítana: rekurzív szálképzés, percek alatt több GB memória).
if (isMainThread && Number.isFinite(maxSec) && maxSec > 0 && !W.timer) {
  W.timer = setTimeout(async () => {
    const cur = W.current ? `${W.current.name} (${Math.round((Date.now() - W.current.at) / 1000)} s óta)` : 'nincs megkezdett eset'
    console.log(`WATCHDOG: ${maxSec} s után leállítva – utolsó megkezdett eset: ${cur}`)
    for (const fn of W.onExpire) { try { await withTimeout(Promise.resolve().then(fn), 10000, 'watchdog-takarítás') } catch (e) { console.log(`WATCHDOG takarítási hiba: ${e.message}`) } }
    process.exit(124)
  }, maxSec * 1000)
  W.timer.unref?.()
  // F28: eseményhurok-független végső határidő. Ha a fő szál blokkol (szinkron kód, végtelen ciklus), a fenti időzítő nem fut le;
  // ez a külön szál (Atomics.wait) maxSec + 30 s után szinkron WATCHDOG-sort ír és a SAJÁT folyamatot leállítja. A böngésző-
  // gyermekeket a futtató Job Objectje / folyamatcsoportja állítja le. A szál nem tartja életben a folyamatot (unref).
  if (!W.hard && process.env.VK_E2E_HARD_DEADLINE !== '0') {
    const graceSec = Number(process.env.VK_E2E_HARD_GRACE_SEC ?? 30)
    W.hard = new Worker(new URL('./_watchdog-hard.cjs', import.meta.url), { execArgv: [], workerData: { ms: (maxSec + graceSec) * 1000, pid: process.pid } })
    W.hard.unref()
  }
}
// F28: böngészőszintű korlátok (evaluate/pdf/close) – csak ha a csoport playwrightot használ
if (isMainThread && !W.pw && process.env.VK_PW_BOUNDS !== '0') { W.pw = installPlaywrightBounds() }
