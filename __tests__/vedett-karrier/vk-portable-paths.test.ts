/**
 * F44 – hordozhatóság: a tesztszkriptek nem tartalmazhatnak egyetlen gépre jellemző abszolút útvonalat
 * (fejlesztői scratchpad, rögzített Chromium-build). A CI (Linux és Windows) és a tulajdonosi gép ezeket nem ismeri.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'

const walk = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.(mjs|ts|ps1|sh)$/.test(f) ? [p] : [] })

test('a scripts/ alatt nincs gépspecifikus abszolút útvonal (scratchpad, rögzített Chromium)', () => {
  const bad = walk('scripts').map(p => p.split(sep).join('/'))
    .filter(f => /\/tmp\/claude-|\/scratchpad\/|\/opt\/pw-browsers\/chromium-\d+/.test(readFileSync(f, 'utf8')))
  assert.deepEqual(bad, [])
})
