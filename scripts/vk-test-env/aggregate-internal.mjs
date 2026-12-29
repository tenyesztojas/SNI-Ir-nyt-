#!/usr/bin/env node
/**
 * Védett Karrier – F25.5: a tesztcsoportok BELSŐ eredményeinek strukturált összesítése.
 *   node scripts/vk-test-env/aggregate-internal.mjs --logs=<mappa> [--prefix=e2e-] [--out=<json>]
 * A futtatói lépés PASS-a mellett is lehet a csoporton belül FAIL/SKIP/BLOCKED (pl. F12: 3 SKIP) – ezek nem veszhetnek el.
 * Csoportonként: az összesítő sor („N PASS, M FAIL, K SKIP, J N/A”) ha van, különben a soronkénti PASS/FAIL/SKIP/N/A jelölések.
 * Állapot: FAIL (belső FAIL) · SKIP (belső SKIP vagy BLOCKED) · PASS · NO_DATA (nincs értelmezhető eredmény – nem PASS).
 * Kilépés: 0 minden csoport PASS/NO_DATA nélkül · 1 van FAIL · 3 van SKIP/BLOCKED/NO_DATA.
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'

export function parseSuiteLog(text) {
  const t = text.replace(/^\uFEFF/, '')
  const lines = t.split(/\r?\n/)
  const c = { pass: 0, fail: 0, skip: 0, na: 0, warn: 0, blocked: 0 }
  const names = { fail: [], skip: [], blocked: [] }
  for (const l of lines) {
    const m = l.match(/^\s*(PASS|FAIL|SKIP|N\/A|WARN|BLOCKED)(?=[\s:])\s*:?\s*(.*)$/)
    if (!m) continue
    const k = { PASS: 'pass', FAIL: 'fail', SKIP: 'skip', 'N/A': 'na', WARN: 'warn', BLOCKED: 'blocked' }[m[1]]
    c[k]++
    if (names[k] && names[k].length < 20) names[k].push(m[2].slice(0, 160))
  }
  // összesítő sor (az utolsó): pontosabb, mint a soronkénti számlálás (pl. ismétlődő naplósorok)
  const sum = [...t.matchAll(/(?<![\d/])(\d+) PASS(?:,\s*(\d+) FAIL)?(?:,\s*(\d+) SKIP)?(?:,\s*(\d+) N\/A)?(?:,\s*(\d+) WARN)?/g)].at(-1)
  const frac = [...t.matchAll(/(\d+)\/(\d+) PASS/g)].at(-1)
  let src = 'sorok'
  if (sum) { src = 'összesítő'; c.pass = +sum[1]; if (sum[2] !== undefined) c.fail = +sum[2]; if (sum[3] !== undefined) c.skip = +sum[3]; if (sum[4] !== undefined) c.na = +sum[4]; if (sum[5] !== undefined) c.warn = +sum[5] }
  else if (frac && !c.fail && !c.skip) { src = 'összesítő'; c.pass = +frac[1]; c.fail = Math.max(c.fail, +frac[2] - +frac[1]) }
  if (/IDŐTÚLLÉPÉS|IDOTULLEPES/.test(t)) { c.fail++; names.fail.push('időtúllépés') }
  const total = c.pass + c.fail + c.skip + c.na + c.blocked
  const status = c.fail ? 'FAIL' : (c.skip || c.blocked) ? 'SKIP' : total === 0 ? 'NO_DATA' : 'PASS'
  return { status, source: src, ...c, failed: names.fail, skipped: [...names.skip, ...names.blocked] }
}

export function aggregate(dir, prefix = '') {
  const files = readdirSync(dir).filter(f => f.endsWith('.log') && f.startsWith(prefix)).sort()
  const suites = files.map(f => ({ suite: basename(f, '.log').slice(prefix.length), ...parseSuiteLog(readFileSync(join(dir, f), 'utf8')) }))
  const sumK = k => suites.reduce((a, s) => a + s[k], 0)
  const by = st => suites.filter(s => s.status === st).map(s => s.suite)
  return { schema: 'vk-internal-results/1', at: new Date().toISOString(), dir, suites,
    totals: { pass: sumK('pass'), fail: sumK('fail'), skip: sumK('skip'), na: sumK('na'), warn: sumK('warn'), blocked: sumK('blocked') },
    failing: by('FAIL'), skipping: by('SKIP'), no_data: by('NO_DATA'),
    status: by('FAIL').length ? 'FAIL' : by('SKIP').length ? 'SKIP' : 'PASS' }
}

if (process.argv[1] && basename(process.argv[1]) === 'aggregate-internal.mjs') {
  const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3)
  const r = aggregate(arg('logs') ?? '.vk-test-env/logs', arg('prefix') ?? '')
  const o = arg('out'); if (o) { mkdirSync(dirname(o), { recursive: true }); writeFileSync(o, JSON.stringify(r, null, 2) + '\n') }
  for (const s of r.suites.filter(s => s.status !== 'PASS')) console.log(`- [${s.suite}] ${s.status}: ${s.pass} PASS, ${s.fail} FAIL, ${s.skip} SKIP${s.blocked ? `, ${s.blocked} BLOCKED` : ''}${[...s.failed, ...s.skipped].length ? ' · ' + [...s.failed, ...s.skipped].slice(0, 4).join(' ¦ ') : ''}`)
  console.log(`Belső FAIL: ${r.failing.length ? r.failing.join(', ') : 'nincs'}`)
  console.log(`Belső SKIP: ${r.skipping.length ? r.skipping.join(', ') : 'nincs'}`)
  console.log(`Belső eredmény nélkül (NO_DATA, nem PASS-ként kezelve): ${r.no_data.length ? r.no_data.join(', ') : 'nincs'}`)
  console.log(`BELSŐ ÖSSZESÍTÉS: ${r.status} – ${r.totals.pass} PASS, ${r.totals.fail} FAIL, ${r.totals.skip} SKIP, ${r.totals.blocked} BLOCKED, ${r.totals.na} N/A, ${r.totals.warn} WARN (${r.suites.length} csoport)`)
  process.exit(r.status === 'FAIL' ? 1 : r.status === 'SKIP' ? 3 : 0)
}
