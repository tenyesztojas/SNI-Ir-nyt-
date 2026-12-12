/**
 * Biztonsági regresszió – régi VédettMunka jelentkezési végpont (POST /api/vedettmunka/jelentkezes)
 *
 * A végpont service_role klienssel olvas és naplóz. Korábban:
 *  - bejelentkezés nélkül is hívható volt;
 *  - nem publikált (piszkozat, elutasított) hirdetés címére is küldött e-mailt;
 *  - a kliens által küldött user_id / employer_id került a jelentkezési és hozzájárulási naplóba;
 *  - a név és e-mail escape nélkül került a munkáltatónak küldött HTML-be.
 * Futtatás: node --test --experimental-strip-types __tests__/security/legacy-application-endpoint.test.ts
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync('app/api/vedettmunka/jelentkezes/route.ts', 'utf8')

describe('Jelentkezési végpont jogosultsága', () => {
  it('bejelentkezést követel a kérés feldolgozása és a service_role kliens előtt', () => {
    const iAuth = src.indexOf('auth.getUser()')
    const i401 = src.indexOf('status: 401')
    const iForm = src.indexOf('request.formData()')
    const iAdmin = src.indexOf('createAdminClient()')
    assert.ok(iAuth > 0 && i401 > iAuth && iForm > i401 && iAdmin > iForm)
  })
  it('a naplóba a munkamenet azonosítója kerül, nem kliensoldali érték', () => {
    assert.match(src, /const userId\s+= user\.id;/)
    assert.doesNotMatch(src, /formData\.get\("user_id"\)/)
    assert.doesNotMatch(src, /formData\.get\("employer_id"\)/)
    assert.match(src, /const employerId = job\.employer_id/)
  })
  it('csak publikált hirdetésre enged jelentkezni', () => {
    assert.match(src, /select\("title, status,/)
    assert.match(src, /if \(!job \|\| job\.status !== "published"\)/)
  })
  it('a munkáltatónak küldött HTML-ben minden felhasználói érték escape-elt', () => {
    for (const v of ['name', 'email', 'message', 'companyName']) {
      assert.match(src, new RegExp(`escapeHtml\\(${v}\\)`), v)
    }
    assert.doesNotMatch(src, /<strong>Neve:<\/strong> \$\{name\}/)
  })
})
