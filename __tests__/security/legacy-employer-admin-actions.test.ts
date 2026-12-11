/**
 * Biztonsági regresszió – régi VédettMunka admin server actionök
 *
 * A három admin művelet service_role klienssel ír; korábban nem ellenőrizte,
 * hogy a hívó admin-e (bármely felhasználó jóváhagyhatott munkáltatót).
 * A teszt rögzíti: minden admin művelet a service_role kliens létrehozása ELŐTT
 * meghívja a requireAdminUser() ellenőrzést, amely profiles.role = 'admin'-t vár.
 *
 * Futtatás: node --test --experimental-strip-types __tests__/security/legacy-employer-admin-actions.test.ts
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync('app/vedettmunka/actions.ts', 'utf8')

function body(fn: string): string {
  const start = src.indexOf(`export async function ${fn}(`)
  assert.ok(start >= 0, `${fn} nem található`)
  const next = src.indexOf('\nexport async function ', start + 10)
  return src.slice(start, next < 0 ? undefined : next)
}

describe('Régi admin server actionök jogosultság-ellenőrzése', () => {
  it('requireAdminUser: bejelentkezés és admin szerepkör nélkül hibát dob', () => {
    const h = src.slice(src.indexOf('async function requireAdminUser'), src.indexOf('// ─── Admin: munkáltató státusz'))
    assert.match(h, /auth\.getUser\(\)/)
    assert.match(h, /if \(!user\) throw/)
    assert.match(h, /\.from\("profiles"\)/)
    assert.match(h, /if \(profile\?\.role !== "admin"\) throw/)
  })
  for (const fn of ['adminUpdateEmployerStatus', 'adminUpdateJobStatus', 'adminUpdateReportStatus']) {
    it(`${fn}: az admin-ellenőrzés megelőzi a service_role klienst`, () => {
      const b = body(fn)
      const iGuard = b.indexOf('await requireAdminUser()')
      const iAdmin = b.indexOf('createAdminClient()')
      assert.ok(iGuard > 0, 'hiányzik a requireAdminUser()')
      assert.ok(iAdmin > iGuard, 'a service_role kliens az ellenőrzés előtt jön létre')
    })
  }
})
