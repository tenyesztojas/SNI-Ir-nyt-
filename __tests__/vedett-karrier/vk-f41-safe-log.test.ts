/**
 * F41 – naplózás: személyes adat nem kerülhet a Karrier szerveroldali naplóiba.
 * Futtatás: node --test --experimental-strip-types __tests__/vedett-karrier/vk-f41-safe-log.test.ts
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { maskPersonal, safeErrorSummary, vkLogError } from '../../lib/vedett-karrier/log/safe-log.ts'

describe('maskPersonal', () => {
  const cases: [string, RegExp][] = [
    ['hiba: teszt.elek@pelda.hu nem található', /\[email\]/],
    ['user 3f2b8c1e-1a2b-4c3d-8e9f-0123456789ab törölve', /\[uuid\]/],
    ['token=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', /\[token\]/],
    ['tel: +36 30 123 4567', /\[telefon\]/],
    ['tel: 06-20-123-4567', /\[telefon\]/],
    ['Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', /\[jwt\]/],
  ]
  for (const [s, re] of cases) it(`maszkol: ${s.slice(0, 24)}…`, () => { const m = maskPersonal(s); assert.match(m, re); assert.doesNotMatch(m, /pelda\.hu|3f2b8c1e|9f86d0818|123 4567|123-4567|eyJhbGci/) })
  it('ártalmatlan technikai szöveg változatlan', () => assert.equal(maskPersonal('loadSavedDimensions error: permission denied (42501)'), 'loadSavedDimensions error: permission denied (42501)'))
  it('csonkol (max 300 karakter)', () => assert.ok(maskPersonal('x'.repeat(1000)).length <= 301))
  it('nem szöveges bemenet', () => { assert.equal(maskPersonal(null), ''); assert.equal(maskPersonal(undefined), '') })
})

describe('safeErrorSummary / vkLogError', () => {
  const pgErr = { code: '23514', message: 'new row violates check constraint for a@b.hu', details: 'Failing row contains (a@b.hu, Kiss Anna, +36301234567)', hint: 'x' }
  it('csak kód és maszkolt üzenet; details/hint soha', () => {
    const s = safeErrorSummary(pgErr)
    assert.deepEqual(Object.keys(s).sort(), ['code', 'message']); assert.equal(s.code, '23514')
    assert.doesNotMatch(JSON.stringify(s), /Kiss Anna|a@b\.hu|Failing row/)
  })
  it('vkLogError kimenete sem tartalmaz személyes adatot', () => {
    const orig = console.error; let out = ''
    console.error = (...a: unknown[]) => { out += JSON.stringify(a) }
    try { vkLogError('mentés user=kiss.anna@pelda.hu', pgErr) } finally { console.error = orig }
    assert.match(out, /\[VK\]/); assert.doesNotMatch(out, /kiss\.anna|Kiss Anna|a@b\.hu|Failing row|\+3630/)
  })
})

describe('Karrier kód: nincs nyers console.error/console.warn hibaobjektummal', () => {
  const roots = ['lib/vedett-karrier', 'app/vedett-karrier', 'app/admin/vedett-karrier', 'app/api/vedett-karrier', 'components/vedett-karrier']
  const files: string[] = []
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(f)) files.push(p) } }
  roots.forEach(walk)
  it(`${files.length} fájl átvizsgálva; console.error/warn csak a safe-log modulban`, () => {
    const bad = files.filter(f => !f.replace(/\\/g, '/').endsWith('log/safe-log.ts') && /console\.(error|warn)\(/.test(readFileSync(f, 'utf8')))
    assert.deepEqual(bad, [])
  })
  it('a fennmaradó console.log hívások nem naplóznak felhasználói azonosítót / e-mailt / preferenciát', () => {
    const hits = files.flatMap(f => readFileSync(f, 'utf8').split('\n').map((l, i) => ({ f, i, l })).filter(x => /console\.log\(/.test(x.l)))
    for (const h of hits) {
      const block = readFileSync(h.f, 'utf8').split('\n').slice(h.i, h.i + 6).join('\n')
      assert.doesNotMatch(block, /user_?id|userId|email|user\.id|preference|answers|dimension_values/i, `${h.f}:${h.i + 1}`)
    }
  })
})
