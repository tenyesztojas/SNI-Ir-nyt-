/**
 * Integrációs regresszió: a middleware sebességkorlátozott útvonalaira (compat 20/perc/IP, share-token 30/perc/IP)
 * mutató next/link elemek NEM tölthetnek elő – a prefetch a felhasználó keretét használná el (valódi 429, a CI-ben mérve).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : /\.tsx$/.test(n) ? [p] : [] })
const files = [...walk('app'), ...walk('components')]

test('a sebességkorlátozott Karrier-útvonalakra mutató <Link> elemeken prefetch={false}', () => {
  const bad: string[] = []
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/<Link\b[^>]*>/gs)) {
      const tag = m[0]
      const rateLimited = /href=\{?[`'"][^`'"]*\/vedett-karrier\/(kompatibilitas|preferencialap\/megosztas)\//.test(tag)
        || (f.includes('kompatibilitas') && /href=\{(base|`\$\{base\})/.test(tag))
      if (rateLimited && !/prefetch=\{false\}/.test(tag)) bad.push(`${f}: ${tag.replace(/\s+/g, ' ').slice(0, 120)}`)
    }
  }
  assert.deepEqual(bad, [])
})

test('a KarrierFlowNav a sebességkorlátozott célokat nem tölti elő', () => {
  const src = readFileSync('components/vedett-karrier/KarrierFlowNav.tsx', 'utf8')
  assert.match(src, /noPrefetch = \(href: string\) => \(href\.startsWith\('\/vedett-karrier\/kompatibilitas\/'\)/)
  assert.equal((src.match(/prefetch=\{noPrefetch\(/g) ?? []).length, 2)
})
