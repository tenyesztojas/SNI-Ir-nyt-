/**
 * F30 – futtató-, katalógus- és újrafelhasználási javítások regressziós tesztjei (a 19c79d1 natív Windows-futás hibái alapján).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const G = await import('../../scripts/vk-test-env/e2e-groups.mjs')
const U = await import('../../scripts/vk-test-env/f12-scenario-units.mjs')
const R = await import('../../scripts/e2e/_infra-retry.mjs')

test('F30.4: a csak -Uat módban futó csoportok technikai futásban N/A, nem NOT_RUN; -Uat módban NOT_RUN, ha nem futottak', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vk-f30-'))
  const tech = G.report({ dir, runId: 'r1' })
  const uatRows = tech.rows.filter((r: any) => r.id === 'uat-roles' || r.id === 'uat-smoke-early')
  assert.equal(uatRows.length, 2)
  assert.ok(uatRows.every((r: any) => r.status === 'N/A' && /csak -Uat módban/.test(r.note)))
  assert.equal(tech.counts['N/A'], 2)
  const uat = G.report({ dir, runId: 'r1', uat: true })
  assert.ok(uat.rows.filter((r: any) => r.id.startsWith('uat-')).every((r: any) => r.status === 'NOT_RUN'))
  // a többi csoport továbbra is NOT_RUN, ha nem futott – kötelező teszt nem tűnik el
  assert.equal(tech.counts.NOT_RUN, G.CATALOG.length - 2)
  assert.equal(tech.strict_pass, false)
})

test('F30.6: a kiterjesztés nélküli TS-importok feloldódnak – minden újrafelhasználható csoportra képezhető ujjlenyomat', () => {
  const src = readFileSync('scripts/vk-test-env/run-e2e-windows.ps1', 'utf8')
  const missing: string[] = []
  for (const g of G.CATALOG.filter(G.reusable)) {
    const cmd = G.commandFor(src, String(g.name))
    if (!cmd) { missing.push(`${g.id}: nincs parancs`); continue }
    const ins: string[] = G.inputClosure('HEAD', cmd)
    for (const f of ins) if (f.includes('#HIÁNYZIK')) missing.push(`${g.id}: ${f}`)
  }
  assert.deepEqual(missing, [])
})

test('F30.6: az F12-egységfuttató a gyermekként indított szkriptet is bemenetként követi', () => {
  const ins: string[] = G.inputClosure('HEAD', 'node scripts/vk-test-env/f12-scenario-units.mjs')
  if (!ins.includes('scripts/vk-test-env/f12-scenario-units.mjs')) return   // még nincs véglegesítve (HEAD-alapú) – a CI-ben fut
  assert.ok(ins.includes('scripts/e2e/vedett-karrier-employer-scenarios-e2e.mjs'), ins.join(','))
})

test('F30.3: 12 munkahely-egység + negatív egység; az egység állapota', () => {
  const keys = U.workplaceKeys()
  assert.equal(keys.length, 12); assert.ok(keys.includes('kertészet')); assert.equal(new Set(keys).size, 12)
  assert.equal(U.unitStatus({ exit: 0, timedOut: false, raw: { fail: 0, skip: 0 } }), 'PASS')
  assert.equal(U.unitStatus({ exit: 124, timedOut: false, raw: null }), 'TIMEOUT')
  assert.equal(U.unitStatus({ exit: 137, timedOut: true, raw: null }), 'TIMEOUT')
  assert.equal(U.unitStatus({ exit: 0, timedOut: false, raw: { fail: 0, skip: 1 } }), 'FAIL')   // belső SKIP nem PASS
  assert.equal(U.unitStatus({ exit: 1, timedOut: false, raw: null }), 'FAIL')
})

test('F30.3: egységrekord csak ép, egyező ujjlenyomatú PASS esetén vehető át', () => {
  const raw = JSON.stringify({ pass: 19, fail: 0 }) + '\n'
  const base: any = { status: 'PASS', fingerprint: 'abc', raw_sha256: createHash('sha256').update(raw).digest('hex'), unit: 'raktar' }
  base.record_sha256 = G.recordHash(base)
  assert.equal(U.reusableUnit(base, raw, 'abc'), true)
  assert.equal(U.reusableUnit(base, raw, 'xyz'), false, 'eltérő ujjlenyomat')
  assert.equal(U.reusableUnit(base, raw, null), false, 'nincs ujjlenyomat (piszkos fa)')
  assert.equal(U.reusableUnit(base, raw.replace('19', '20'), 'abc'), false, 'módosított nyers eredmény')
  assert.equal(U.reusableUnit({ ...base, status: 'FAIL' }, raw, 'abc'), false, 'nem PASS soha')
  assert.equal(U.reusableUnit({ ...base, seconds: 5 }, raw, 'abc'), false, 'módosított rekord (record_sha256)')
})

test('F30.2: a „{}” üzenetű Auth-hiba strukturált, maszkolt diagnosztikát ad', () => {
  const e = Object.assign(new Error('{}'), { name: 'AuthRetryableFetchError', status: 504 })
  const d = R.describeError(e, 'fiók létrehozása (admin)')
  assert.equal(d.status, 504); assert.equal(d.name, 'AuthRetryableFetchError'); assert.equal(d.transient, true)
  assert.match(d.note, /HTTP 504/)
  const m = R.maskText('a@b.hu password: titok eyJx.y.z postgresql://u:p@h:5432/db')
  assert.ok(!/a@b\.hu|titok|eyJx|u:p@/.test(m), m)
})

test('F30.5: az indító folyamatindító blokkja nem gyűjti a gyermek kimenetét, és az UAT-kapu csak numerikus 0-ra nyit', () => {
  const tpl = readFileSync('scripts/vk-release/rc-launch-template.ps1', 'utf8')
  const blk = (tpl.match(/#>>> VK-INVOKE-BEGIN[^\n]*\n([\s\S]*?)\n\s*#<<< VK-INVOKE-END/)?.[1] ?? '').split('\n').map(l => l.replace(/#.*$/, '')).join('\n')
  assert.ok(blk.length > 0)
  assert.ok(!/&\s*powershell\.exe/.test(blk), 'a gyermek nem hívható & operátorral (kimenet a visszatérési értékbe kerülne)')
  assert.ok(!/-Wait\b/.test(blk), 'Start-Process -Wait a leszármazottakra is vár')
  assert.match(blk, /WaitForExit\(/); assert.match(blk, /-is \[int\]/)
  assert.match(tpl, /Get-VkUatGate \$rc/)
  assert.match(tpl, /@@ZIPSHA@@/)
})
