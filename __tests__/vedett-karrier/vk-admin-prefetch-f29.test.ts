/**
 * F29 – az admin felület linkjei nem töltenek elő (prefetch={false}).
 * Mérés (docs/vedett-karrier/release/F29_ADMIN_PERFORMANCE.md): oldalbetöltésenként 10 előtöltő kérés indult, mindegyik egy
 * dinamikus admin-renderelést (jogosultság + DB) futtatott a hidratálás alatt; közös CPU-n (szerver + böngésző egy gépen) ez
 * a fő szál blokkolását mérhetően növelte. Ez a teszt megakadályozza, hogy új admin link előtöltéssel kerüljön vissza.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const ROOTS = ['app/admin/vedett-karrier', 'components/vedett-karrier/admin']
function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? tsxFiles(p) : p.endsWith('.tsx') ? [p] : []
  })
}

test('F29: minden admin <Link> prefetch={false}', () => {
  const offenders: string[] = []
  let links = 0
  for (const f of ROOTS.flatMap(tsxFiles)) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/<Link\b[^>]*>/gs)) {
      links++
      if (!/prefetch=\{false\}/.test(m[0])) offenders.push(`${f}: ${m[0].slice(0, 80)}`)
    }
  }
  assert.ok(links >= 10, `várhatóan legalább 10 admin link van (talált: ${links})`)
  assert.deepEqual(offenders, [], `előtöltő admin link(ek):\n${offenders.join('\n')}`)
})

test('F29: a mérőeszköz nem módosítja az F38 küszöbét', () => {
  const f38 = readFileSync('scripts/vk-test-env/w4-admin-mobile-e2e.mjs', 'utf8')
  assert.match(f38, /tbt_ms < 600/, 'az F38 TBT-küszöbe 600 ms marad')
  assert.match(f38, /setCPUThrottlingRate', \{ rate: 4 \}/, 'az F38 4× CPU-lassítással mér')
})
