/**
 * Védett Karrier – F1.3: munkáltatói regisztráció zártsága és felületi invariánsok
 * Futtatás: node --test --experimental-strip-types __tests__/vedett-karrier/vk-f1-3-registration-gate.test.ts
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isEmployerRegistrationOpen } from '../../lib/vedett-karrier/employer/registration-gate.ts'

const read = (p: string) => readFileSync(p, 'utf8')

describe('Regisztráció nyitottsága (fail-closed)', () => {
  it('alapértelmezésben zárt', () => {
    assert.equal(isEmployerRegistrationOpen({}), false)
    assert.equal(isEmployerRegistrationOpen({ VK_EMPLOYER_REGISTRATION_OPEN: '1' }), false)
    assert.equal(isEmployerRegistrationOpen({ VK_EMPLOYER_REGISTRATION_OPEN: 'TRUE' }), false)
  })
  it('productionben a jelzővel együtt is zárt (jogi dokumentumokig)', () => {
    assert.equal(isEmployerRegistrationOpen({ VERCEL_ENV: 'production', VK_EMPLOYER_REGISTRATION_OPEN: 'true' }), false)
  })
  it('teszt- és preview-környezetben csak kifejezett jelzővel nyitott', () => {
    assert.equal(isEmployerRegistrationOpen({ VERCEL_ENV: 'preview', VK_EMPLOYER_REGISTRATION_OPEN: 'true' }), true)
    assert.equal(isEmployerRegistrationOpen({ VK_EMPLOYER_REGISTRATION_OPEN: 'true' }), true)
  })
})

describe('A zártság szerveroldalon is érvényesül', () => {
  const actions = read('lib/vedett-karrier/employer/registration-actions.ts')
  for (const fn of ['registerVkEmployer', 'resubmitVkEmployer']) {
    it(`${fn}: a kapu az első ellenőrzés`, () => {
      const body = actions.slice(actions.indexOf(`export async function ${fn}(`))
      const iGate = body.indexOf('if (!isEmployerRegistrationOpen())')
      const iAuth = body.indexOf('auth.getUser()')
      assert.ok(iGate > 0 && iGate < iAuth)
    })
  }
  it('a regisztrációs oldal zárt állapotban nem rendereli az űrlapot', () => {
    const page = read('app/vedett-karrier/munkaltato/regisztracio/page.tsx')
    assert.match(page, /\{isOpen \? \(/)
    assert.match(page, /EMPLOYER_REGISTRATION_CLOSED_MESSAGE/)
  })
})

describe('Munkáltatói felület – használhatóság', () => {
  it('a dashboardon felvehető telephely (a varázsló erre hivatkozik)', () => {
    const page = read('app/vedett-karrier/munkaltato/page.tsx')
    assert.match(page, /<VkWorkplaceForm \/>/)
    assert.match(read('components/vedett-karrier/employer/VkWorkplaceForm.tsx'), /createWorkplace\(/)
  })
  it('a státusz szövegesen is megjelenik, nem csak színnel', () => {
    const badge = read('components/vedett-karrier/employer/VkEmployerStatusBadge.tsx')
    assert.match(badge, /employerStatusLabelHu\(status\)/)
    assert.match(badge, /aria-hidden="true"/)
  })
  it('az indoklásos döntés megszakítható és a szövegmező fókuszt kap', () => {
    const btn = read('components/vedett-karrier/admin/VkEmployerDecisionButtons.tsx')
    assert.match(btn, /Mégse/)
    assert.match(btn, /autoFocus/)
  })
  it('a hibaüzenetek képernyőolvasónak is jeleznek', () => {
    for (const f of ['components/vedett-karrier/employer/VkEmployerRegistrationForm.tsx', 'components/vedett-karrier/employer/VkWorkplaceForm.tsx']) {
      assert.match(read(f), /role="alert"/, f)
    }
  })
})
