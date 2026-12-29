// F25.5: a tesztcsoportok belső FAIL/SKIP eredménye nem veszhet el a futtatói PASS mögött
import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error – .mjs modul típus nélkül
import { parseSuiteLog } from '../../scripts/vk-test-env/aggregate-internal.mjs'

test('F12 natív Windows-eset: 16 PASS, 2 FAIL, 3 SKIP → FAIL (nem PASS)', () => {
  const r = parseSuiteLog('PASS  desktop/raktar 1. x\nFAIL  desktop/raktar 16. y\nSKIP  desktop/raktar 17. z\nF12 MUNKÁLTATÓI FORGATÓKÖNYVEK (böngésző): FAIL – 16 PASS, 2 FAIL, 3 SKIP, 0 N/A; axe: 1 oldal')
  assert.equal(r.status, 'FAIL'); assert.equal(r.fail, 2); assert.equal(r.skip, 3); assert.equal(r.source, 'összesítő')
})
test('csak belső SKIP (pl. hiányzó referenciaadat) → SKIP, a nevekkel', () => {
  const r = parseSuiteLog('PASS: a\nSKIP: desktop: képességleírások – nincs importált adat\nKarrieriránytű E2E: 26 PASS, 0 FAIL, 2 SKIP (referenciaadat hiányzik)')
  assert.equal(r.status, 'SKIP'); assert.equal(r.skip, 2); assert.match(r.skipped[0], /képességleírások/)
})
test('soronkénti jelölések összesítő nélkül; BLOCKED és időtúllépés nem PASS; üres napló NO_DATA', () => {
  assert.equal(parseSuiteLog('PASS a\nPASS b\n').status, 'PASS')
  assert.equal(parseSuiteLog('PASS a\nBLOCKED: nincs forrás\n').status, 'SKIP')
  assert.equal(parseSuiteLog('PASS a\nIDŐTÚLLÉPÉS: 1800 mp után').status, 'FAIL')
  assert.equal(parseSuiteLog('npm notice\n').status, 'NO_DATA')
  assert.equal(parseSuiteLog('167/167 PASS').status, 'PASS')
  assert.equal(parseSuiteLog('160/167 PASS').status, 'FAIL')
  assert.equal(parseSuiteLog('PASSWORD=x\nPASSED\n').status, 'NO_DATA', 'csak önálló jelölés számít')
})
