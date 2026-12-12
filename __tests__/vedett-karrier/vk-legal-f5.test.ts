/** F5 – jogi integráció: statikus és egységtesztek (a futásidejű ellenőrzés: run_vk_legal_consent_test.sh, E2E). */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { isKarrierPersonalOpen } from '../../lib/vedett-karrier/legal/gate.ts'
import { isAnalyticsExcludedPath } from '../../lib/analytics/consent.ts'
import { VK_ASZF_DRAFT_MD, VK_PRIV_DRAFT_MD } from '../../lib/vedett-karrier/legal/texts.ts'

const read = (p: string) => readFileSync(p, 'utf8')
const MIG = read('supabase/migrations/20261215000000_vedett_karrier_legal_consent.sql')

describe('F5 – kapuk és szövegek', () => {
  it('a személyre szabott funkciók productionben mindig zártak, máshol csak kifejezett kapcsolóval nyitottak', () => {
    assert.equal(isKarrierPersonalOpen({ VERCEL_ENV: 'production', VK_PERSONAL_FEATURES_OPEN: 'true' }), false)
    assert.equal(isKarrierPersonalOpen({}), false)
    assert.equal(isKarrierPersonalOpen({ VK_PERSONAL_FEATURES_OPEN: 'true' }), true)
  })
  it('a munkáltatói regisztráció productionben továbbra is zárt, és feltételelfogadást követel', () => {
    assert.match(read('lib/vedett-karrier/employer/registration-gate.ts'), /VERCEL_ENV === 'production'\) return false/)
    const a = read('lib/vedett-karrier/employer/registration-actions.ts')
    assert.match(a, /terms_accepted !== true/); assert.match(a, /employer_terms_accepted/)
  })
  it('a tervezet szövegek változatlanok (hash egyezik a naplózott verzióval)', () => {
    const h = (s: string) => createHash('sha256').update(s).digest('hex')
    assert.ok(MIG.includes(h(VK_ASZF_DRAFT_MD))); assert.ok(MIG.includes(h(VK_PRIV_DRAFT_MD)))
  })
  it('a jogi oldalakon csak a Karrier szakasz cserélődött, a régi archiválva, tervezetként jelölve', () => {
    for (const [page, other] of [['app/aszf/page.tsx', 'Közösségi segítség funkció és felhasználói jelentések – ÁSZF kiegészítés'], ['app/adatkezelesi-tajekoztato/page.tsx', 'Közösségi segítség AT kiegészítés']]) {
      const s = read(page)
      assert.match(s, /<VkLegalDraft markdown=/); assert.ok(s.includes(other)); assert.doesNotMatch(s, /id="vm-aszf-1"|id="vm-at-1"/)
    }
    assert.ok(existsSync('docs/vedett-karrier/legal/archive/aszf-vedett-karrier-2026-08-30.tsx.txt'))
    assert.match(read('components/vedett-karrier/VkLegalDraft.tsx'), /Tervezet – nem hatályos/)
    assert.doesNotMatch(read('components/vedett-karrier/VkLegalDraft.tsx'), /dangerouslySetInnerHTML/)
  })
  it('a jelölőnégyzetek nincsenek előre bejelölve', () => {
    for (const f of ['app/vedett-karrier/hozzajarulas/ConsentForms.tsx', 'components/vedett-karrier/employer/VkEmployerRegistrationForm.tsx', 'app/vedett-karrier/preferencialap/PreferenceDocumentViewer.tsx'])
      assert.doesNotMatch(read(f), /defaultChecked|checked=\{true\}|useState\(true\)/, f)
  })
  it('megosztás: szerveroldali hozzájárulás-ellenőrzés, 7 nap, tokenes RPC, a listázható policy megszűnt', () => {
    assert.match(read('lib/vedett-karrier/preferencialap/actions.ts'), /shareConsent !== true/)
    assert.match(MIG, /interval '7 days'/); assert.match(MIG, /DROP POLICY IF EXISTS "work_pref_doc_shared_read"/)
    assert.match(MIG, /share_expires_at IS NOT NULL AND d.share_expires_at > now\(\)/)
  })
  it('érzékeny útvonalak: analitikából kizárva, no-store / noindex / no-referrer', () => {
    for (const p of ['/vedett-karrier/preferencialap/megosztas/abc', '/vedett-karrier/munkaprofil', '/vedett-karrier/karrieriranytu', '/vedett-karrier/hozzajarulas'])
      assert.equal(isAnalyticsExcludedPath(p), true, p)
    assert.equal(isAnalyticsExcludedPath('/vedett-karrier/lehetosegek'), false)
    const cfg = read('next.config.mjs')
    for (const v of ['no-store, max-age=0', 'noindex, nofollow', '"no-referrer"']) assert.ok(cfg.includes(v), v)
    // F6: a middleware globális fejlécei felülírták a next.config értékét → a middleware is beállítja
    const mw = read('middleware.ts')
    assert.match(mw, /preferencialap\|munkaprofil\|kepessegek\|karrieriranytu\|kompatibilitas\|hozzajarulas/)
    assert.match(mw, /"Referrer-Policy", "no-referrer"/)
    assert.match(read('app/vedett-karrier/preferencialap/megosztas/[token]/page.tsx'), /referrer: 'no-referrer'/)
  })
  it('az adatbázis-kapu: RESTRICTIVE policy minden személyre szabott táblán, append-only napló, nincs vm_consent_log', () => {
    for (const t of ['career_profiles', 'career_profile_dimensions', 'user_skills', 'career_interests', 'vk_compatibility_results', 'work_preference_documents']) assert.ok(MIG.includes(`'${t}'`), t)
    assert.match(MIG, /AS RESTRICTIVE FOR ALL/); assert.match(MIG, /append-only/); assert.doesNotMatch(MIG, /vm_consent_log/)
  })
  it('minden személyre szabott oldal szerveroldali kaput használ', () => {
    for (const f of ['app/vedett-karrier/munkaprofil/page.tsx', 'app/vedett-karrier/kepessegek/page.tsx', 'app/vedett-karrier/karrieriranytu/page.tsx', 'app/vedett-karrier/preferencialap/page.tsx', 'app/vedett-karrier/kompatibilitas/[jobRoleId]/page.tsx'])
      assert.match(read(f), /await requireKarrierPersonalization\(user\.id/, f)
  })
})

describe('F6 – HMAC-álnevesítés', () => {
  it('nincs só nélküli hash-tartalék; verziózott Vault-kulcs, hiányzó kulcsnál fail-closed', () => {
    assert.doesNotMatch(MIG, /encode\(extensions\.digest\(/)
    assert.match(MIG, /vault\.decrypted_secrets/); assert.match(MIG, /vk_legal_hmac_key_missing/)
    assert.match(MIG, /'hmac-v' \|\| k\.version/)
    assert.match(MIG, /REVOKE ALL ON FUNCTION public\.vk__hmac_key\(int\), public\.vk__subject_ref\(uuid, int\)/)
  })
  it('a helyi tesztkulcs csak a tesztkörnyezeti fájlban jön létre, értéke sehol nincs a repóban', () => {
    assert.match(read('supabase/test-env/karrier/95_local_feature_flags.sql'), /gen_random_bytes\(32\)/)
    assert.doesNotMatch(read('docs/vedett-karrier/F6_F7_RELEASE_RUNBOOK.md'), /[0-9a-f]{64}/)
  })
})
