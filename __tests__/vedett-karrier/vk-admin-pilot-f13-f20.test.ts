// F13 pilotadmin + F20 egységes adminfelület – tiszta logika, statikus biztonsági és UI-szerződések.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { register } from 'node:module'
register('../../scripts/vk-test-env/render/tsx-loader.mjs', import.meta.url)
const { pilotDefaults, PILOT_BOUNDS } = await import('../../lib/vedett-karrier/pilot/config.ts')
const M = await import('../../lib/vedett-karrier/pilot/model.ts')
const A = await import('../../lib/vedett-karrier/admin/model.ts')

const read = (p: string) => readFileSync(p, 'utf8')
const MIG = read('supabase/migrations/20261229000400_vedett_karrier_admin_pilot.sql')

test('F13 alapértelmezés: 10 munkakereső / 3 munkáltató / 28 nap, környezeti változóval felülírható, tartományon kívül elvetve', () => {
  assert.deepEqual(pilotDefaults({}), { maxParticipants: 10, maxEmployers: 3, durationDays: 28, retentionDays: 90, invitationTtlDays: 14, minCell: 5 })
  const o = pilotDefaults({ VK_PILOT_DEFAULT_MAX_PARTICIPANTS: '25', VK_PILOT_DEFAULT_MAX_EMPLOYERS: '0', VK_PILOT_DEFAULT_DURATION_DAYS: '42', VK_PILOT_MIN_CELL: '7' })
  assert.equal(o.maxParticipants, 25); assert.equal(o.maxEmployers, 0); assert.equal(o.durationDays, 42); assert.equal(o.minCell, 7)
  const bad = pilotDefaults({ VK_PILOT_DEFAULT_MAX_PARTICIPANTS: '9999', VK_PILOT_DEFAULT_MAX_EMPLOYERS: '-1', VK_PILOT_DEFAULT_DURATION_DAYS: 'abc', VK_PILOT_MIN_CELL: '2' })
  assert.equal(bad.maxParticipants, 10); assert.equal(bad.maxEmployers, 3); assert.equal(bad.durationDays, 28); assert.equal(bad.minCell, 5, 'k < 3 nem engedett')
  assert.equal(PILOT_BOUNDS.minCell.min, 3)
})

test('F13 üzleti logika nem hardcode-olja a 10/3/4 hét alapértéket (a DB a pilot saját korlátait használja)', () => {
  const body = MIG.replace(/--[^\n]*/g, '')
  assert.doesNotMatch(body, /max_participants\s*(?:>=|<|=)\s*10\b/)
  assert.doesNotMatch(body, /max_employers\s*(?:>=|<|=)\s*3\b/)
  assert.doesNotMatch(body, /interval\s+'28 days'|interval\s+'4 weeks'/)
})

test('F13 állapotgép: draft→active|stopped, active→paused|stopped, paused→active|stopped, stopped végállapot', () => {
  assert.deepEqual([...M.allowedPilotTransitions('draft')], ['active', 'stopped'])
  assert.deepEqual([...M.allowedPilotTransitions('active')], ['paused', 'stopped'])
  assert.deepEqual([...M.allowedPilotTransitions('paused')], ['active', 'stopped'])
  assert.deepEqual([...M.allowedPilotTransitions('stopped')], [])
  assert.deepEqual([...M.allowedPilotTransitions('ismeretlen')], [])
})

test('F13 meghívó-állapot: beváltott > visszavont > lejárt > felhasználható', () => {
  const now = new Date('2027-01-10T12:00:00Z')
  assert.equal(M.invitationState({ used_at: '2027-01-01', revoked_at: null, expires_at: '2027-01-02' }, now), 'used')
  assert.equal(M.invitationState({ used_at: null, revoked_at: '2027-01-01', expires_at: '2027-02-01' }, now), 'revoked')
  assert.equal(M.invitationState({ used_at: null, revoked_at: null, expires_at: '2027-01-09T00:00:00Z' }, now), 'expired')
  assert.equal(M.invitationState({ used_at: null, revoked_at: null, expires_at: '2027-01-11T00:00:00Z' }, now), 'open')
})

test('F13 séma: kód, cím, dátumok (legfeljebb 180 nap), limitek a DB-tartományban', () => {
  const ok = { code: 'pilot-2027-q1', title: 'Első pilot', startsOn: '2027-01-04', endsOn: '2027-01-31', maxParticipants: 10, maxEmployers: 3, retentionDays: 90 }
  assert.ok(M.PilotCreateSchema.safeParse(ok).success)
  assert.ok(!M.PilotCreateSchema.safeParse({ ...ok, code: 'Nagy Betu' }).success)
  assert.ok(!M.PilotCreateSchema.safeParse({ ...ok, endsOn: '2027-01-04' }).success, 'azonos nap nem elég')
  assert.ok(!M.PilotCreateSchema.safeParse({ ...ok, endsOn: '2027-08-01' }).success, '180 nap felett')
  assert.ok(!M.PilotCreateSchema.safeParse({ ...ok, maxParticipants: 0 }).success)
  assert.ok(!M.PilotCreateSchema.safeParse({ ...ok, maxEmployers: 101 }).success)
  assert.ok(!M.PilotCreateSchema.safeParse({ ...ok, extra: 1 }).success, 'strict')
  assert.ok(!M.PilotUpdateSchema.safeParse({ ...ok }).success, 'módosításhoz programId + expectedVersion kell')
})

test('F13 dátumhatárok: budapesti nap eleje és vége (téli és nyári időszámítás)', () => {
  assert.deepEqual(M.dayBoundsUtc('2027-01-04', '2027-01-31'), { startsAt: '2027-01-03T23:00:00.000Z', endsAt: '2027-01-31T22:59:59.000Z' })
  assert.deepEqual(M.dayBoundsUtc('2027-07-01', '2027-07-28'), { startsAt: '2027-06-30T22:00:00.000Z', endsAt: '2027-07-28T21:59:59.000Z' })
  assert.equal(M.addDaysIso('2027-01-30', 3), '2027-02-02')
})

test('F13 visszajelzés / hibajelzés / meghívókód sémák', () => {
  const pid = '00000000-0000-4000-8000-000000000001'
  assert.ok(!M.FeedbackSchema.safeParse({ programId: pid, pageKey: 'altalanos' }).success, 'üres visszajelzés')
  assert.ok(M.FeedbackSchema.safeParse({ programId: pid, pageKey: 'altalanos', rating: 4 }).success)
  assert.ok(!M.FeedbackSchema.safeParse({ programId: pid, pageKey: 'altalanos', comment: 'x'.repeat(501) }).success)
  assert.ok(M.BugReportSchema.safeParse({ programId: pid, pageKey: 'munkaprofil', category: 'lassu', severity: 'high' }).success)
  assert.ok(!M.BugReportSchema.safeParse({ programId: pid, pageKey: 'munkaprofil', category: 'mas', severity: 'high' }).success)
  assert.ok(M.RedeemSchema.safeParse({ token: 'a'.repeat(64) }).success)
  assert.ok(!M.RedeemSchema.safeParse({ token: 'a'.repeat(63) }).success)
})

test('F13 hibaleképezés: a nyers DB-üzenet nem jut ki, a fő esetek magyar üzenetet kapnak', () => {
  assert.match(M.mapPilotError('vk_pilot: konkurens módosítás – töltsd újra az oldalt'), /Közben valaki más/)
  assert.match(M.mapPilotError('vk_pilot: a pilot betelt'), /betelt/)
  assert.match(M.mapPilotError('vk_pilot: a meghívó érvénytelen, lejárt vagy már felhasznált'), /érvénytelen, lejárt/)
  assert.match(M.mapPilotError('vk_pilot: a pilot- és a jogi funkciókapu zárva – aktiválás nem lehetséges'), /kapu zárva/)
  assert.match(M.mapPilotError('vk_pilot: csak admin'), /jogosultság/)
  assert.equal(M.mapPilotError('relation "x" does not exist'), 'A művelet nem sikerült. Próbáld újra később.')
  assert.match(A.mapAdminError('vk_moderation: legalább 10 karakteres indoklás szükséges'), /10 karakteres/)
})

test('F13 összesítés: rejtett csoport felismerése, szabad hely', () => {
  assert.ok(M.isSuppressed({ suppressed: true })); assert.ok(!M.isSuppressed({ n: 6 }))
  assert.equal(M.remainingSeats(10, 4), 6); assert.equal(M.remainingSeats(3, 5), 0)
})

test('F20 munkakör-minőség: kritikus jelzések (aktív + alacsony kitöltöttség / nem jóváhagyott munkáltató), rendezés', () => {
  const base = { id: 'a', title_hu: 'X', status: 'draft' as const, job_family_slug: 'raktar', employer_name: 'E', employer_status: 'approved', profile_completion_pct: 90,
    description_len: 200, has_summary: true, main_tasks_n: 3, created_at: '2027-01-01', updated_at: '2027-01-02', published_at: null, env: [], unknown_codes: [], hold_reason: null, active_opportunities: 0 }
  const draft = A.reviewJobRole(base)
  assert.ok(draft.issues.includes('thin_profile')); assert.ok(!draft.issues.includes('active_low_completion'))
  const bad = A.reviewJobRole({ ...base, status: 'active', profile_completion_pct: 20, employer_status: 'suspended', job_family_slug: null, description_len: 5, has_summary: false, main_tasks_n: 0, hold_reason: 'ok ok ok ok' })
  for (const i of ['active_low_completion', 'active_unapproved_employer', 'missing_family', 'short_description', 'no_tasks', 'held']) assert.ok(bad.issues.includes(i as never), i)
  const sorted = A.sortForReview([{ ...draft, updated_at: '2027-02-01' }, { ...bad, updated_at: '2026-01-01' }])
  assert.ok(sorted[0].issues.includes('active_low_completion'), 'a kritikus elöl')
})

test('F20 / F21 migráció: minden admin-RPC is_admin()-nal kezd, SECURITY DEFINER + rögzített search_path, anon nem kap jogot', () => {
  const fns = [...MIG.matchAll(/CREATE OR REPLACE FUNCTION public\.(vk_(?:pilot|admin)_[a-z_]+)\(([\s\S]*?)\$\$([\s\S]*?)\$\$/g)]
  const admin = fns.filter(f => /^vk_(pilot_admin_|admin_(moderation|job_role|opportunity|grant|set_expert|list_experts|karrier))/.test(f[1]))
  assert.ok(admin.length >= 15, `admin-függvények: ${admin.length}`)
  for (const f of admin) {
    assert.match(f[2], /SECURITY DEFINER SET search_path = public, pg_temp/, f[1])
    assert.match(f[3], /IF NOT is_admin\(\) THEN RAISE EXCEPTION/, f[1])
  }
  assert.doesNotMatch(MIG, /GRANT[^;]*TO[^;]*\banon\b/i)
  assert.match(MIG, /REVOKE ALL ON FUNCTION public\.vk_admin_audit\(text, text, text, jsonb\) FROM PUBLIC, anon, authenticated/)
  assert.match(MIG, /vk_admin_audit_append_only/)
})

test('F20 adatminimalizálás: a nézetek nem adnak ki munkáltatói belső megjegyzést, token-lenyomatot, kapcsolattartó nevet', () => {
  assert.doesNotMatch(MIG.match(/vk_admin_job_role_review[\s\S]*?END \$\$/)![0], /employer_note/)
  assert.doesNotMatch(MIG.match(/FUNCTION public\.vk_admin_opportunity_review[\s\S]*?END \$\$/)![0], /contact_person|application_email/)
  assert.doesNotMatch(read('lib/vedett-karrier/admin/data.ts'), /token_hash|used_by|employer_note|career_profile/)
  assert.doesNotMatch(MIG.match(/FUNCTION public\.vk_pilot__summary[\s\S]*?END \$\$/)![0], /'comment',|user_id/)
})

test('F20 UI-szerződés: minden admin oldal oldalszintű admin-ellenőrzéssel, minden kritikus művelet megerősítéssel', () => {
  const pages = ['page.tsx', 'munkakorok/page.tsx', 'lehetosegek/page.tsx', 'szakertok/page.tsx', 'referenciaadatok/page.tsx', 'naplo/page.tsx', 'pilotok/page.tsx', 'pilotok/[id]/page.tsx']
  for (const p of pages) {
    const f = `app/admin/vedett-karrier/${p}`
    assert.ok(existsSync(f), f)
    assert.match(read(f), /await requireVkAdmin\(\)|const me = await requireVkAdmin\(\)/, f)
  }
  assert.match(read('app/admin/vedett-karrier/munkaltatok/page.tsx'), /isCurrentUserAdmin\(\)[\s\S]*redirect\('\/'\)/)
  assert.match(read('app/admin/vedett-karrier/pilotok/[id]/export/route.ts'), /status: 403/)
  const btn = read('components/vedett-karrier/admin/VkAdminActionButton.tsx')
  assert.match(btn, /megerősítés/); assert.match(btn, /role="alert"/); assert.match(btn, /Mégse/)
  const emp = read('components/vedett-karrier/admin/VkEmployerDecisionButtons.tsx')
  assert.match(emp, /setSelected\(target\)/, 'a jóváhagyás is megerősítést kér'); assert.match(emp, /Újraaktiválás/)
  const act = read('lib/vedett-karrier/admin/actions.ts')
  assert.match(act, /^'use server'/); assert.match(act, /if \(!isAdmin\) return/); assert.doesNotMatch(act, /SUPABASE_SERVICE_ROLE_KEY|createServiceClient|createAdminClient/)
})

test('F13 résztvevői oldal: bejelentkezés + zárt személyes kapu; noindex és sebességkorlát a middleware-ben', () => {
  const p = read('app/vedett-karrier/pilot/page.tsx')
  assert.match(p, /redirect\(`\/belepes/); assert.match(p, /isKarrierPersonalOpen\(\)/)
  const a = read('lib/vedett-karrier/pilot/participant-actions.ts')
  assert.match(a, /isKarrierPersonalOpen\(\)/); assert.match(a, /auth\.getUser\(\)/)
  const mw = read('middleware.ts')
  assert.match(mw, /szakertoi-validacio\|pilot\)/); assert.match(mw, /label: "vk-pilot"/)
})
