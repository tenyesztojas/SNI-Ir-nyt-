// W2 – F12 szervezeti profil szerkesztése (tiszta logika + migráció-szerkezet) és F9 tömeges „további vizsgálat”,
// adatbázis-oldali szűrés (statikus ellenőrzés). A valódi DB/RLS-viselkedést a scripts/vk-test-env/w2-f12-f9-db-test.mjs igazolja.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseEmployerProfile, planProfileChange, profileEditBlock, mapProfileRpcError, PROFILE_EVENT_LABEL_HU } from '../../lib/vedett-karrier/employer/profile.ts'
import { BulkInput, bulkPreview, BULK_DECISIONS, bulkNeedsHomogeneity, type ValidationItem } from '../../lib/vedett-karrier/validation/model.ts'

const MIG = join(process.cwd(), 'supabase', 'migrations')
const F12 = readFileSync(join(MIG, '20261230000000_vedett_karrier_employer_profile_edit.sql'), 'utf8')
const F9 = readFileSync(join(MIG, '20261230000001_vedett_karrier_validation_search_bulk.sql'), 'utf8')
const cur = { organization_name: 'Minta Kft.', contact_email: 'hr@minta.invalid', website_url: 'https://minta.invalid' }

test('F12 profil: strict séma – státusz, tulajdonos, admin-mező nem küldhető; normalizálás', () => {
  for (const extra of [{ status: 'approved' }, { owner_user_id: 'x' }, { status_reason: 'x' }, { status_changed_by: 'x' }, { description: 'x' }])
    assert.equal(parseEmployerProfile({ ...cur, ...extra }).ok, false, JSON.stringify(extra))
  const r = parseEmployerProfile({ organization_name: '  Minta Kft. ', contact_email: 'HR@Minta.Invalid', website_url: '' })
  assert.deepEqual(r, { ok: true, data: { organization_name: 'Minta Kft.', contact_email: 'hr@minta.invalid', website_url: null } })
  assert.equal(parseEmployerProfile({ ...cur, website_url: 'http://minta.invalid' }).ok, false, 'csak https')
  assert.equal(parseEmployerProfile({ ...cur, organization_name: 'x' }).ok, false)
})

test('F12 profil: csak jóváhagyott fiók szerkeszthet; felfüggesztett nem', () => {
  assert.equal(profileEditBlock('approved'), null)
  for (const s of ['suspended', 'pending', 'rejected']) assert.equal(profileEditBlock(s), s)
  assert.equal(profileEditBlock(undefined), 'unknown')
})

test('F12 profil: kapcsolattartó azonnal, név/weboldal adminisztrátori ellenőrzéssel; ismételt és visszaállított javaslat', () => {
  assert.deepEqual(planProfileChange(cur, { ...cur, contact_email: 'uj@minta.invalid' }, null), { contactChanged: true, reviewFields: [], samePendingProposal: false, withdrawsPending: false, noChanges: false })
  assert.deepEqual(planProfileChange(cur, { ...cur, organization_name: 'Új Kft.', website_url: null }, null).reviewFields, ['organization_name', 'website_url'])
  const pend = { organization_name: 'Új Kft.', website_url: 'https://minta.invalid' }
  const same = planProfileChange(cur, { ...cur, organization_name: 'Új Kft.' }, pend)
  assert.equal(same.samePendingProposal, true); assert.equal(same.noChanges, true, 'azonos függő javaslat: nincs új kérelem')
  const back = planProfileChange(cur, cur, pend)
  assert.equal(back.withdrawsPending, true); assert.equal(back.noChanges, false)
  assert.equal(planProfileChange(cur, cur, null).noChanges, true)
})

test('F12 profil: DB-hibakódok magyar üzenetre; ismeretlen hiba nem szivárog', () => {
  assert.match(mapProfileRpcError('employer_suspended'), /fel van függesztve/)
  assert.match(mapProfileRpcError('too_many_profile_requests'), /24 órán/)
  assert.match(mapProfileRpcError('self_review_forbidden'), /Saját/)
  assert.equal(mapProfileRpcError('relation "x" does not exist'), 'A módosítás nem sikerült. Próbáld újra később.')
  for (const k of ['contact_updated', 'review_requested', 'review_withdrawn', 'review_approved', 'review_rejected']) assert.ok(PROFILE_EVENT_LABEL_HU[k])
})

test('F12 migráció: a meglévő státusz-guardot és pending-policyt nem gyengíti; RLS, append-only, kaszkád, SECURITY DEFINER search_path', () => {
  const sql = F12.replace(/--[^\n]*/g, '')
  assert.doesNotMatch(sql, /vk_employers_guard|owner_update_pending|DROP POLICY IF EXISTS "vk_employers/i, 'a vk_employers guard/policy érintetlen')
  assert.doesNotMatch(sql, /GRANT\s+(INSERT|UPDATE|DELETE|ALL)[^;]*TO[^;]*\b(anon|authenticated)\b/i, 'kliens nem kap írási jogot az új táblákra')
  for (const t of ['vk_employer_profile_requests', 'vk_employer_profile_events']) assert.match(sql, new RegExp(`ALTER TABLE public.${t}\\s+ENABLE ROW LEVEL SECURITY`))
  assert.match(sql, /employer_id\s+uuid\s+NOT NULL REFERENCES public.vk_employers\(id\) ON DELETE CASCADE/)
  assert.match(sql, /'employer_suspended'/); assert.match(sql, /'self_review_forbidden'/); assert.match(sql, /is append-only/)
  const definers = sql.match(/SECURITY DEFINER\s+SET search_path = public, pg_temp/g) ?? []
  assert.equal(definers.length, 3)
})

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const mk = (n: number, o: Partial<ValidationItem> = {}): ValidationItem => ({
  id: uuid(n), item_key: n.toString(16).padStart(12, '0'), item_type: 'environment', job_family_slug: 'irodai', sub_dimension_code: 'env_noise', skill_code: null,
  proposed_value: 3, data_status: 'value', provenance_kind: 'source_transformed', source_id: 'onet', source_element: 'e', source_value: null, transformation: 't',
  uncertainty: 'low', method_category: 2, notes: null, row_checksum: n.toString(16).padStart(16, 'a'), ...o,
})

test('F9 tömeges „további vizsgálat”: választható, heterogén kijelölésre is, ≥10 karakteres indoklással; a többi döntés szabálya változatlan', () => {
  assert.ok((BULK_DECISIONS as readonly string[]).includes('TOVABBI_INFO'))
  assert.equal(bulkNeedsHomogeneity('TOVABBI_INFO'), false); assert.equal(bulkNeedsHomogeneity('ELUTASIT'), true)
  const a = mk(1), b = mk(2, { sub_dimension_code: 'env_light' }), u = mk(3, { data_status: 'unknown', proposed_value: null })
  const pv = bulkPreview([a, b, u], [a.id, b.id, u.id], 'TOVABBI_INFO')
  assert.deepEqual([pv.items.length, pv.homogeneous, pv.blockers, pv.needsHomogeneity], [3, false, [], false])
  assert.ok(bulkPreview([a, b], [a.id, b.id], 'ELUTASIT').blockers.some(x => /nem homogének/.test(x)))
  assert.ok(bulkPreview([a, b], [a.id, uuid(99)], 'TOVABBI_INFO').blockers.some(x => /nem ebből a csomagból/.test(x)))
  const base = { itemIds: [a.id, b.id], decision: 'TOVABBI_INFO', confirmHomogeneous: true }
  assert.equal(BulkInput.safeParse({ ...base, rationale: 'rövid' }).success, false)
  assert.equal(BulkInput.safeParse({ ...base, rationale: 'Forrást kell keresni.' }).success, true)
  assert.equal(BulkInput.safeParse({ ...base, itemIds: [a.id, a.id], rationale: 'Forrást kell keresni.' }).success, false, 'ismétlődő azonosító')
  assert.equal(BulkInput.safeParse({ ...base, decision: 'MODOSIT', rationale: 'Forrást kell keresni.' }).success, false)
})

test('F9 migráció: a keresés SECURITY INVOKER (RLS marad), a tömeges döntés bővítése additív, anon nem hívhat', () => {
  const sql = F9.replace(/--[^\n]*/g, '')
  assert.match(sql, /FUNCTION public.vk_validation_search_items\([\s\S]*?SECURITY INVOKER/)
  assert.doesNotMatch(sql, /SECURITY DEFINER/)
  assert.match(sql, /'JOVAHAGY','ELUTASIT','NEM_MEGHATAROZHATO','TOVABBI_INFO'/)
  assert.match(sql, /p_decision = 'TOVABBI_INFO' AND length\(btrim\(p_rationale\)\) < 10/)
  assert.doesNotMatch(sql, /TO[^;]*\banon\b/i)
  assert.doesNotMatch(sql, /EXECUTE\s+[^;]*\|\|/i, 'nincs dinamikus SQL')
})

test('migrációs tartomány: a W2 migrációk a kiosztott 20261230000000–099 sávban, egyedi verzióval', () => {
  const v = readdirSync(MIG).filter(f => f.startsWith('20261230')).map(f => f.slice(0, 14))
  assert.deepEqual(v.filter(x => x >= '20261230000000' && x <= '20261230000099').sort(), v.filter(x => x <= '20261230000099').sort())
  assert.equal(new Set(v).size, v.length)
})

test('F9 #418 regresszió: a szakértői munkafelület oldalfájában nincs kliens-hivatkozás (next/link, use client)', () => {
  // Gyökérok: a next/link kliens-hivatkozás miatt az RSC-sor az aszinkron chunk betöltéséig blokkolt; ha a hidratálás előbb indul,
  // a <div> gyermeke lusta csomópont → React felfüggeszt, majd a host-komponenst újrajátssza a hidratálási kurzor visszaállítása
  // nélkül → #418. Sima <a> ugyanazt a jelölőt adja, kliens-hivatkozás nélkül.
  const files = ['app/vedett-karrier/szakertoi-validacio/page.tsx', ...readdirSync(join(process.cwd(), 'components/vedett-karrier/validation')).map(f => `components/vedett-karrier/validation/${f}`)]
  for (const f of files) {
    const src = readFileSync(join(process.cwd(), f), 'utf8')
    assert.doesNotMatch(src, /from 'next\/link'|^['"]use client['"]/m, f)
  }
})
