// Ékezetes munkakörcsalád-slug: az adatlap útvonal-paramétere dekódolva kerül a kereséshez (helyi E2E-ben talált 404).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decodeSlugParam } from '../../lib/vedett-karrier/families/slug.ts'

test('decodeSlugParam: kódolt ékezetes slug dekódolva, ASCII és hibás kódolás változatlan', () => {
  assert.equal(decodeSlugParam('tisztasag-rendezetts%C3%A9g'), 'tisztasag-rendezettség')
  assert.equal(decodeSlugParam('kezi-csomagolas-valogat%C3%A1s'), 'kezi-csomagolas-valogatás')
  assert.equal(decodeSlugParam('tisztasag-rendezettség'), 'tisztasag-rendezettség')
  assert.equal(decodeSlugParam('irodai-adminisztracio'), 'irodai-adminisztracio')
  assert.equal(decodeSlugParam('hibas-%E0%A4'), 'hibas-%E0%A4')
})
test('az adatlap a dekódolt sluggal keres', () => {
  const s = readFileSync('app/vedett-karrier/munkakorcsaladok/[slug]/page.tsx', 'utf8')
  assert.match(s, /getJobFamilyBySlug\(decodeSlugParam\(params\.slug\)\)/)
})
