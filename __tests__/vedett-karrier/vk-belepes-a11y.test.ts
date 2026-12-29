/** B-12 regresszió (tulajdonosi döntés 2026-12-29, csak megjelenítés): a /belepes űrlapmezőknek kötött címkéjük van, és nincs halvány szürke szöveg. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync('app/belepes/page.tsx', 'utf8')

test('minden blokk-címke htmlFor-ral egy létező id-jú mezőhöz kötött', () => {
  const fors = [...src.matchAll(/<label htmlFor="([^"]+)"/g)].map(m => m[1])
  assert.ok(fors.length >= 7, `kötött címkék: ${fors.length}`)
  for (const id of fors) assert.match(src, new RegExp(`<(input|select) id="${id}"`), id)
  assert.equal((src.match(/<label className="block/g) ?? []).length, 0, 'kötetlen blokk-címke maradt')
})

test('szöveges elemen nincs text-gray-400 (kontraszt), az elfelejtett jelszó link sötét teal', () => {
  for (const m of src.matchAll(/<(p|span)[^>]*className="[^"]*text-gray-400[^"]*"/g)) assert.fail(`halvány szöveg: ${m[0].slice(0, 80)}`)
  assert.match(src, /href="\/elfelejtett-jelszo" className="font-medium text-teal-800/)
})
