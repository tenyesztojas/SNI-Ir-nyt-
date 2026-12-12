/**
 * F1.5 – munkáltatói varázsló: a böngészős E2E-ben talált két hiba regressziós tesztje (statikus).
 * 1) Új munkakörnél (main_tasks_json = []) is legyen egy kitölthető feladatmező.
 * 2) Az 1. lépés mentése után az ellenőrző/aktiváló lépés a mentett alapadatokat lássa
 *    (korábban a betöltéskori, üres állapot miatt az aktiválás tiltva maradt).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const STEP1 = readFileSync('components/vedett-karrier/employer/wizard/Step1Basics.tsx', 'utf8')
const WIZ = readFileSync('components/vedett-karrier/employer/wizard/JobRoleWizard.tsx', 'utf8')

describe('Munkáltatói varázsló állapota', () => {
  it('üres feladatlistánál is van egy feladatmező', () => {
    assert.match(STEP1, /main_tasks_json\?\.length \? role\.main_tasks_json : \[''\]/)
  })
  it('az 1. lépés a mentett alapadatokat visszaadja a varázslónak', () => {
    assert.match(STEP1, /onSaved\?\.\(basics as Partial<JobRoleRow>, andContinue\)/)
    assert.match(WIZ, /const \[role, setRole\] = useState<JobRoleRow>\(initialRole\)/)
    assert.match(WIZ, /setRole\(prev => \(\{ \.\.\.prev, \.\.\.basics \}\)\)/)
    assert.match(WIZ, /<Step7Review\s+role=\{\{ \.\.\.role,/)
  })
})
