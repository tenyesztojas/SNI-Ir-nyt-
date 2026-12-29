#!/usr/bin/env node
/**
 * Védett Karrier – F25.5: a közös egységteszt-manifest (docs/vedett-karrier/release/test-manifest.json) futtatója.
 *   node scripts/vk-test-env/unit-run.mjs [--out=<json>] [--list]
 * A manifest globjait platformfüggetlenül (fs, nem shell) bontja ki, az aktuális platformra érvényes csomagokat egyetlen
 * `node --test --test-reporter=tap` futásban indítja, a TAP-kimenetet ÉLŐBEN továbbítja, és strukturált eredményt ír
 * (csomagonkénti fájllista, összesítés, sikertelen/kihagyott tesztek nevei, manifest SHA256).
 * Kilépés: 0 minden PASS · 1 FAIL · 3 nincs FAIL, de van kihagyott teszt · 2 hibás manifest/üres csomag.
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MANIFEST = join(ROOT, 'docs/vedett-karrier/release/test-manifest.json')
const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3)

export function expandGlob(root, glob) {
  const m = glob.match(/^(.*)\/([^/]*\*[^/]*)$/)
  if (!m || m[1].includes('*')) throw new Error(`csak „mappa/minta” glob támogatott: ${glob}`)
  const re = new RegExp('^' + m[2].split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*') + '$')
  return readdirSync(join(root, m[1])).filter(f => re.test(f)).sort().map(f => `${m[1]}/${f}`)
}
export function planUnits(manifest, platform, root = ROOT) {
  if (manifest?.schema !== 'vk-test-manifest/1') throw new Error('ismeretlen manifest-séma')
  const suites = manifest.unit.suites.map(s => ({ ...s, applies: s.platforms.includes(platform), files: expandGlob(root, s.glob) }))
  for (const s of suites) if (!s.files.length) throw new Error(`üres csomag: ${s.id} (${s.glob})`)
  const excluded = new Set((manifest.unit.excluded ?? []).map(e => { if (!e.reason) throw new Error(`indoklás nélküli kizárás: ${e.file}`); return e.file }))
  return { suites, excluded: [...excluded], files: suites.filter(s => s.applies).flatMap(s => s.files).filter(f => !excluded.has(f)) }
}
export function parseTap(text) {
  const num = k => Number((text.match(new RegExp(`^# ${k} (\\d+)$`, 'm')) ?? [])[1] ?? NaN)
  const failed = [...text.matchAll(/^\s*not ok \d+ - (.+?)(?: # .*)?$/gm)].map(m => m[1].trim()).filter(n => !/\.test\.ts$/.test(n))
  const skipped = [...text.matchAll(/^\s*ok \d+ - (.+?) # (SKIP|TODO)\b.*$/gm)].map(m => `${m[1].trim()} (${m[2]})`)
  return { tests: num('tests'), pass: num('pass'), fail: num('fail'), skipped: num('skipped'), todo: num('todo'), cancelled: num('cancelled'), failed, skipped_names: skipped }
}

if (process.argv[1] && basename(process.argv[1]) === 'unit-run.mjs') {
  const raw = readFileSync(MANIFEST)
  let plan
  try { plan = planUnits(JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, '')), process.platform === 'win32' ? 'win32' : 'linux') }
  catch (e) { console.error(`UNIT-MANIFEST HIBA: ${e.message}`); process.exit(2) }
  for (const s of plan.suites) console.log(`# csomag ${s.id}: ${s.files.length} fájl${s.applies ? '' : ' (ezen a platformon nem fut – platformfüggő)'}`)
  if (process.argv.includes('--list')) { for (const f of plan.files) console.log(f); process.exit(0) }
  const child = spawn(process.execPath, ['--test', '--test-reporter=tap', '--experimental-strip-types', ...plan.files], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
  let tap = ''
  child.stdout.on('data', d => { tap += d; process.stdout.write(d) })
  child.stderr.on('data', d => process.stderr.write(d))
  child.on('close', code => {
    const r = parseTap(tap)
    const ok = code === 0 && r.fail === 0 && Number.isFinite(r.tests)
    const status = !ok ? 'FAIL' : (r.skipped > 0 || r.todo > 0) ? 'SKIP' : 'PASS'
    const out = { schema: 'vk-unit-result/1', at: new Date().toISOString(), platform: process.platform, node: process.version,
      manifest_sha256: createHash('sha256').update(raw).digest('hex'), manifest_version: JSON.parse(raw).version, status, exit_code: code,
      suites: plan.suites.map(s => ({ id: s.id, applies: s.applies, files: s.files.length })), excluded: plan.excluded, ...r }
    const o = arg('out'); if (o) { mkdirSync(dirname(o), { recursive: true }); writeFileSync(o, JSON.stringify(out, null, 2) + '\n') }
    console.log(`UNIT ${status}: ${r.tests} teszt, ${r.pass} pass, ${r.fail} fail, ${r.skipped} skip, ${r.todo} todo · ${plan.files.length} fájl · manifest v${out.manifest_version} ${out.manifest_sha256.slice(0, 12)}`)
    process.exit(status === 'PASS' ? 0 : status === 'SKIP' ? 3 : 1)
  })
}
