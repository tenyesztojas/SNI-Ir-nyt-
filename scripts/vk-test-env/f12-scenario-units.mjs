#!/usr/bin/env node
/**
 * F30 – az F12 munkáltatói forgatókönyvek ÖNÁLLÓ tesztegységekként (12 munkahely + nézetszintű negatív egység).
 *
 *   node scripts/vk-test-env/f12-scenario-units.mjs --out=e2e-results/f12/results.json [--state=e2e-results/f12/units]
 *        [--unit-timeout=900] [--only=raktar,iroda-csendes] [--fresh]
 *
 * Miért: a 19c79d1 Windows-futásban a 12 forgatókönyv × 2 nézet egyetlen folyamatban, folyamatosan haladva 1688 s alatt sem
 * ért végig (csoportkorlát 1680 s); a watchdog nem ismerte az aktuális esetet, és a leállítás FAIL-ként rögzült.
 *
 * Egységenként: saját azonosító (f12/<kulcs>), saját időkorlát (a gyermek saját watchdoggal 30 mp-cel korábban áll le, a szülő
 * kemény leállítással), START/END esemény, saját tesztadat-életciklus (a gyermek a saját szintetikus fiókjait a végén törli),
 * hibadiagnosztika (sikertelen lépések, infrastruktúra-események), atomi eredményfájl (<state>/<kulcs>.json, record_sha256).
 * Folytatás: egy egység korábbi PASS rekordja csak akkor vehető át, ha az F12-csoport ujjlenyomata (parancs, bemenetek,
 * alkalmazás- és DB-hatókör, referenciaadat, Node) azonos, a bemenetekben nincs nem véglegesített változás, és a rekord és a
 * nyers eredmény hash-e ép. Nem PASS rekord soha nem vehető át (az első sikertelenség megmarad: <state>/history.jsonl).
 * Kilépés: 0 = minden egység PASS (REUSED is) és minden nézet × forgatókönyv megjelent; 1 = egyébként; 124 = saját watchdog.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { atomicWrite, findGroup, fingerprint, dirtyInputs, recordHash } from './e2e-groups.mjs'
import { caseStart } from './_watchdog.mjs'

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const OUT = arg('out') ?? 'e2e-results/f12/results.json'
const STATE = arg('state') ?? join(dirname(OUT), 'units')
const UNIT_SEC = Number(arg('unit-timeout') ?? process.env.VK_F12_UNIT_SEC ?? 900)
const FRESH = process.argv.includes('--fresh') || process.env.VK_E2E_NO_REUSE === '1'
const SCRIPT = 'scripts/e2e/vedett-karrier-employer-scenarios-e2e.mjs'
export const GROUP_NAME = 'F12 12 munkaltatoi forgatokonyv E2E'
export const GLOBAL_UNIT = 'negativ'

/** A 12 munkahely kulcsa a fixture-ből (sorrendtartó). */
export function workplaceKeys(src = readFileSync('__tests__/vedett-karrier/fixtures/synthetic-workplaces.ts', 'utf8')) {
  return [...src.matchAll(/^\s*\{?\s*key:\s*'([^']+)'/gm)].map((m) => m[1])
}
/** Egység állapota a gyermek kilépési kódjából és a nyers eredményből. */
export function unitStatus({ exit, timedOut, raw }) {
  if (timedOut || exit === 124) return 'TIMEOUT'
  if (!raw) return 'FAIL'
  if (exit === 0 && raw.fail === 0 && raw.skip === 0) return 'PASS'
  return 'FAIL'
}
/** Átvehető-e egy korábbi egységrekord. */
export function reusableUnit(rec, rawText, fp) {
  if (!rec || rec.status !== 'PASS' || !fp || rec.fingerprint !== fp) return false
  if (rec.record_sha256 !== recordHash(rec)) return false
  if (rawText == null || rec.raw_sha256 !== createHash('sha256').update(rawText).digest('hex')) return false
  return true
}

function runChild(unit, rawOut) {
  const only = unit === GLOBAL_UNIT ? '-' : unit
  const args = ['--import', './scripts/vk-test-env/_watchdog.mjs', SCRIPT, `--only=${only}`, `--out=${rawOut}`, ...(unit === GLOBAL_UNIT ? [] : ['--no-global'])]
  return new Promise((resolve) => {
    // a gyermek a saját watchdogjával 30 mp-cel korábban, a WATCHDOG-sorral és az aktuális esettel lép ki (124)
    const child = spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, VK_E2E_MAX_SEC: String(Math.max(60, UNIT_SEC - 30)) } })
    let timedOut = false
    const hard = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL') } catch {} }, UNIT_SEC * 1000)
    child.on('exit', (code, signal) => { clearTimeout(hard); resolve({ exit: code ?? (signal ? 137 : 1), timedOut }) })
    child.on('error', (e) => { clearTimeout(hard); console.log(`FAIL  f12/${unit}: a gyermekfolyamat nem indult: ${e.message}`); resolve({ exit: 1, timedOut: false }) })
  })
}

async function main() {
  const keys = workplaceKeys()
  if (keys.length !== 12) { console.log(`FAIL  a fixture nem 12 munkahelyet ad (${keys.length})`); process.exit(1) }
  const only = arg('only')?.split(',')
  const units = [...keys, GLOBAL_UNIT].filter((u) => !only || only.includes(u))
  mkdirSync(STATE, { recursive: true })
  const g = findGroup(GROUP_NAME)
  const fpr = g ? fingerprint(g, 'HEAD') : null
  const fp = fpr && !dirtyInputs(g, fpr.inputs) ? fpr.fp : null
  console.log(`F12 egységek: ${units.length} · egységkorlát ${UNIT_SEC} s · ujjlenyomat ${fp ? fp.slice(0, 12) : 'nincs (nem véglegesített változás vagy hiányzó bemenet) – átvétel nincs'}${FRESH ? ' · átvétel KI' : ''}`)
  const merged = { results: [], inventory: [], metrics: [], infra_events: [], axe: [], units: [] }
  for (const unit of units) {
    const slug = unit.normalize('NFD').replace(/[^A-Za-z0-9-]/g, '')   // fájlnévben ékezet nélkül (pl. kertészet → kerteszet)
    const recFile = join(STATE, `${slug}.json`), rawFile = join(STATE, `${slug}.raw.json`)
    const prev = existsSync(recFile) ? (() => { try { return JSON.parse(readFileSync(recFile, 'utf8')) } catch { return null } })() : null
    const prevRaw = existsSync(rawFile) ? readFileSync(rawFile, 'utf8') : null
    let rec, raw
    if (!FRESH && reusableUnit(prev, prevRaw, fp)) {
      raw = JSON.parse(prevRaw)
      rec = { ...prev, reused_in: process.env.VK_E2E_RUN_ID ?? null }
      console.log(`REUSED f12/${unit} – ujjlenyomat egyezik (${fp.slice(0, 12)}), korábbi futás ${prev.run_id ?? '?'} · ${raw.pass} PASS`)
    } else {
      caseStart(`f12/${unit}`)
      const started = new Date()
      const tmpRaw = `${rawFile}.${process.pid}.tmp`
      const r = await runChild(unit, tmpRaw)
      raw = existsSync(tmpRaw) ? (() => { try { return JSON.parse(readFileSync(tmpRaw, 'utf8')) } catch { return null } })() : null
      const rawText = raw ? JSON.stringify(raw, null, 2) + '\n' : null
      if (rawText) writeFileSync(rawFile, rawText)
      rmSync(tmpRaw, { force: true })   // a gyermek ideiglenes kimenete átmásolva – nem marad hátra
      const status = unitStatus({ ...r, raw })
      rec = {
        schema: 'vk-f12-unit/1', unit, id: `f12/${unit}`, status, exit_code: r.exit, timed_out: r.timedOut, timeout_sec: UNIT_SEC,
        started_at: started.toISOString(), ended_at: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000),
        run_id: process.env.VK_E2E_RUN_ID ?? null, commit: process.env.VK_E2E_COMMIT ?? null, fingerprint: fp,
        counts: raw ? { pass: raw.pass, fail: raw.fail, skip: raw.skip, na: raw.na } : null,
        failed: raw ? raw.results.filter((x) => x.status !== 'PASS' && x.status !== 'NA').map((x) => `${x.viewport}/${x.scenario}${x.no == null ? "" : ` ${x.no}.`} ${x.name}: ${String(x.error ?? x.reason ?? '').slice(0, 300)}`) : ['nincs nyers eredmény (a gyermek nem írt kimenetet)'],
        infra_events: raw?.infra_events?.length ?? 0,
        raw_sha256: rawText ? createHash('sha256').update(rawText).digest('hex') : null,
      }
      rec.record_sha256 = recordHash(rec)
      atomicWrite(recFile, rec)
      appendFileSync(join(STATE, 'history.jsonl'), JSON.stringify(rec) + '\n')   // minden kísérlet megmarad (első sikertelenség is)
      console.log(`END   f12/${unit} ${status} (${rec.seconds} s${raw ? ` · ${raw.pass} PASS, ${raw.fail} FAIL, ${raw.skip} SKIP, ${raw.na} N/A` : ''})`)
      if (status !== 'PASS') for (const f of rec.failed.slice(0, 10)) console.log(`FAIL  f12/${unit}: ${f}`)
    }
    merged.units.push({ id: rec.id, status: rec.reused_in ? 'REUSED' : rec.status, seconds: rec.seconds, run_id: rec.run_id, record_sha256: rec.record_sha256 })
    if (raw) {
      // a nézetszintű CSP-összesítő sorok egységenként ismétlődnek: csak a tényleges lépéseket gyűjtjük, a CSP-t egységenként
      merged.results.push(...raw.results.filter((x) => x.scenario !== '-').map((x) => ({ ...x, unit })))
      const csp = raw.results.find((x) => x.name === 'Nincs CSP-sértés')
      if (csp) merged.results.push({ ...csp, scenario: unit, unit })
      merged.inventory.push(...(raw.inventory ?? [])); merged.metrics.push(...(raw.metrics ?? [])); merged.infra_events.push(...(raw.infra_events ?? []))
    }
  }
  // teljességi leltár: minden nézet × forgatókönyv (a kiválasztott egységekből) szerepel
  const planned = units.filter((u) => u !== GLOBAL_UNIT)
  const missing = ['desktop', 'mobile'].flatMap((v) => planned.filter((k) => !merged.inventory.some((i) => i.viewport === v && i.scenario === k)).map((k) => `${v}/${k}`))
  const count = (s) => merged.results.filter((x) => x.status === s).length
  const bad = merged.units.filter((u) => u.status !== 'PASS' && u.status !== 'REUSED')
  const summary = { at: new Date().toISOString(), schema: 'vk-f12-units/1', unit_timeout_sec: UNIT_SEC, fingerprint: fp, pass: count('PASS'), fail: count('FAIL'), skip: count('SKIP'), na: count('NA'),
    missing, ...merged }
  mkdirSync(dirname(OUT), { recursive: true }); writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n')
  console.log('\nF12 egységek:')
  for (const u of merged.units) console.log(`  ${u.status.padEnd(7)} ${u.id.padEnd(22)} ${u.seconds ?? 0} s`)
  if (missing.length) console.log(`FAIL  hiányzó nézet × forgatókönyv: ${missing.join(', ')}`)
  const ok = !bad.length && !missing.length && summary.fail === 0 && summary.skip === 0
  console.log(`\nF12 MUNKÁLTATÓI FORGATÓKÖNYVEK (egységenként): ${ok ? 'PASS' : 'FAIL'} – ${merged.units.length} egység (${merged.units.filter((u) => u.status === 'REUSED').length} átvett), ${summary.pass} PASS, ${summary.fail} FAIL, ${summary.skip} SKIP, ${summary.na} N/A`)
  process.exit(ok ? 0 : 1)
}

if (/f12-scenario-units\.mjs$/.test(process.argv[1] ?? '')) await main()
