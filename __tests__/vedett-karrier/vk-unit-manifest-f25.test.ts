// F25.5: közös egységteszt-manifest – minden platform ugyanazt a fájlkészletet futtatja, kizárás csak indoklással
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
// @ts-expect-error – .mjs modul típus nélkül
import { planUnits, parseTap, expandGlob } from '../../scripts/vk-test-env/unit-run.mjs'

const M = JSON.parse(readFileSync('docs/vedett-karrier/release/test-manifest.json', 'utf8'))
test('linux és win32 terve azonos fájlkészlet (nincs platformfüggő csomag, nincs kizárás)', () => {
  const l = planUnits(M, 'linux', '.'), w = planUnits(M, 'win32', '.')
  assert.deepEqual(l.files, w.files)
  const all = [...readdirSync('__tests__/vedett-karrier'), ...readdirSync('__tests__/security').map(f => `s/${f}`)].filter(f => f.endsWith('.test.ts')).length
  assert.equal(l.files.length, all, 'minden tesztfájl benne van a manifestben')
})
test('mindhárom futtatási pont a közös futtatót hívja (nincs saját glob)', () => {
  for (const f of ['.github/workflows/vk-windows-ci.yml', 'scripts/vk-test-env/run-local-docker.sh', 'scripts/vk-test-env/vk-master-runner.ps1']) {
    const s = readFileSync(f, 'utf8')
    assert.match(s, /unit-run\.mjs/, `${f}: nem a közös futtató`)
    assert.doesNotMatch(s, /--test[^\n]*__tests__\/vedett-karrier\/\*\.test\.ts/, `${f}: saját glob maradt`)
  }
})
test('indoklás nélküli kizárás és üres csomag hiba; TAP-összesítés és kihagyott tesztek neve', () => {
  assert.throws(() => planUnits({ ...M, unit: { ...M.unit, excluded: [{ file: 'x' }] } }, 'linux', '.'), /indoklás nélküli/)
  assert.throws(() => planUnits({ ...M, unit: { suites: [{ id: 'u', glob: '__tests__/vedett-karrier/*.nincs', platforms: ['linux'] }] } }, 'linux', '.'), /üres csomag/)
  assert.throws(() => expandGlob('.', '__tests__/*/x.ts'), /glob/)
  const r = parseTap('ok 1 - a\nok 2 - b # SKIP platform\nnot ok 3 - c\n# tests 3\n# pass 1\n# fail 1\n# skipped 1\n# todo 0\n')
  assert.equal(r.tests, 3); assert.equal(r.fail, 1); assert.equal(r.skipped, 1); assert.deepEqual(r.failed, ['c']); assert.deepEqual(r.skipped_names, ['b (SKIP)'])
})
