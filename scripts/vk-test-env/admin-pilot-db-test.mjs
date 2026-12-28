#!/usr/bin/env node
/**
 * F13 pilotadmin + F20 adminfelület – DB/RLS integrációs és negatív teszt VALÓDI Postgres + PostgREST ellen. Csak helyi.
 *   VK_TEST_TARGET=local … node scripts/vk-test-env/admin-pilot-db-test.mjs [--out=<json>]
 * Szerepkörök: admin, második admin, nem admin felhasználó, munkáltató, szakértő, anon. Szintetikus fiókok (@e2e.invalid),
 * saját egyedi előtaggal; a végén csak a sajátjaikat törli. A pilot_enabled kaput ideiglenesen nyitja, majd az EREDETI
 * értékre állítja vissza (a közös stack többi kapuját nem érinti). Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { assertKarrierTestTarget, need } from './_guard.mjs'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env
const dbUrl = need(env, 'VK_TEST_DB_URL'), api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY')
assertKarrierTestTarget({ env, urls: [dbUrl, api] })
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)

const { createClient } = await import('@supabase/supabase-js')
const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const admin = createClient(api, svc, { auth: { persistSession: false } })
const anon = createClient(api, anonKey, { auth: { persistSession: false } })
let fail = 0, n = 0; const results = []
const ok = (c, name, why = '') => { n++; results.push({ name, pass: !!c }); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const denied = r => !!r.error && /42501|permission denied|row-level security|csak admin|bejelentkezés|PGRST/i.test(`${r.error.code} ${r.error.message}`)
const tag = `vkadm-${Date.now().toString(36)}`
const users = []
async function mkUser(label) {
  const email = `${tag}-${label}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error
  const c = createClient(api, anonKey, { auth: { persistSession: false } })
  const si = await c.auth.signInWithPassword({ email, password }); if (si.error) throw si.error
  const u = { id: data.user.id, email, c }; users.push(u); return u
}
const now = Date.now(), iso = d => new Date(d).toISOString()
const origFlag = (await db.query(`select enabled from vk_settings where key = 'pilot_enabled'`)).rows[0]?.enabled ?? false
const setFlag = v => db.query(`insert into vk_settings (key, enabled) values ('pilot_enabled', $1) on conflict (key) do update set enabled = excluded.enabled`, [v])
const report = {}

try {
  const adm = await mkUser('admin'); const adm2 = await mkUser('admin2')
  await db.query(`update profiles set role = 'admin' where id = any($1::uuid[])`, [[adm.id, adm2.id]])
  const plain = await mkUser('user'), expert = await mkUser('expert'), emp = await mkUser('emp'), p1 = await mkUser('p1'), p2 = await mkUser('p2'), p3 = await mkUser('p3'), pe = await mkUser('pemp')
  for (const u of [p1, p2, p3, plain]) for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given']) await u.c.rpc('vk_record_legal_event', { p_event_type: e })
  await db.query(`insert into vk_validation_experts (user_id, competences) values ($1, '{environment}')`, [expert.id])
  const nonAdmins = { 'nem admin': plain, munkáltató: emp, szakértő: expert }

  // ── jogosultság: minden admin-RPC megtagadva nem adminnak és anonnak ──
  const fake = '00000000-0000-4000-8000-000000000000'
  const calls = [
    ['vk_pilot_admin_create', { p_code: `${tag}-x`, p_title: 'Tiltott', p_starts_at: iso(now), p_ends_at: iso(now + 864e5 * 7), p_max_participants: 2, p_max_employers: 1, p_retention_days: 30 }],
    ['vk_pilot_admin_set_status', { p_program: fake, p_status: 'paused', p_expected_version: 1 }],
    ['vk_pilot_admin_update', { p_program: fake, p_expected_version: 1, p_title: 'x', p_starts_at: iso(now), p_ends_at: iso(now + 864e5), p_max_participants: 1, p_max_employers: 0, p_retention_days: 1 }],
    ['vk_pilot_admin_revoke_invitation', { p_invitation: fake }],
    ['vk_pilot_admin_participants', { p_program: fake }],
    ['vk_pilot_admin_remove_participant', { p_program: fake, p_pseudonym: 'R-0000000000' }],
    ['vk_pilot_admin_summary', { p_program: fake, p_min_cell: 5 }],
    ['vk_pilot_admin_export', { p_program: fake, p_min_cell: 5 }],
    ['vk_admin_karrier_overview', {}],
    ['vk_admin_job_role_review', { p_limit: 5 }],
    ['vk_admin_opportunity_review', { p_limit: 5 }],
    ['vk_admin_list_experts', {}],
    ['vk_admin_grant_expert', { p_email: plain.email, p_competences: ['environment'] }],
    ['vk_admin_set_expert_active', { p_user: expert.id, p_active: false }],
    ['vk_admin_moderation_hold', { p_kind: 'job_role', p_target: fake, p_reason: 'tiltott moderálás próbája' }],
    ['vk_admin_moderation_release', { p_kind: 'job_role', p_target: fake }],
  ]
  for (const [who, u] of Object.entries({ ...nonAdmins, anon: { c: anon } })) {
    const bad = []
    for (const [fn, args] of calls) { const r = await u.c.rpc(fn, args); if (!denied(r)) bad.push(`${fn}: ${r.error?.message ?? 'ENGEDÉLYEZVE'}`) }
    ok(bad.length === 0, `jogosultság: ${who} egyik admin-RPC-t sem hívhatja (${calls.length})`, bad.join('; '))
  }
  const forge = await plain.c.rpc('vk_admin_audit', { p_action: 'pilot.created', p_kind: 'pilot', p_target: 'x' })
  ok(!!forge.error, 'napló: a belső naplózó függvény kívülről nem hívható (hamisítás ellen)', forge.error?.message)
  const ins = await adm.c.from('vk_admin_audit_events').insert({ action: 'pilot.created', target_kind: 'pilot' })
  ok(!!ins.error, 'napló: közvetlen INSERT még adminnak sem megy')
  const audPlain = (await plain.c.from('vk_admin_audit_events').select('id').limit(1)).data ?? []
  const audAnon = await anon.from('vk_admin_audit_events').select('id').limit(1)
  ok(audPlain.length === 0 && (!!audAnon.error || (audAnon.data ?? []).length === 0), 'napló: nem admin / anon nem olvassa')

  // ── F13: létrehozás, alapból inaktív, zárt kapu ──
  await setFlag(false)
  const created = await adm.c.rpc('vk_pilot_admin_create', { p_code: `${tag}-p`, p_title: 'Szintetikus admin-pilot', p_starts_at: iso(now - 864e5), p_ends_at: iso(now + 28 * 864e5), p_max_participants: 2, p_max_employers: 1, p_retention_days: 30 })
  ok(!created.error && typeof created.data === 'string', 'F13: admin létrehozza a pilotot (piszkozat)', created.error?.message)
  const pid = created.data
  const dup = await adm.c.rpc('vk_pilot_admin_create', { p_code: `${tag}-p`, p_title: 'Duplikátum', p_starts_at: iso(now), p_ends_at: iso(now + 864e5 * 3), p_max_participants: 1, p_max_employers: 0, p_retention_days: 30 })
  ok(!!dup.error && /foglalt/.test(dup.error.message), 'F13: azonos kód másodszor elutasítva', dup.error?.message)
  const tooLong = await adm.c.rpc('vk_pilot_admin_create', { p_code: `${tag}-l`, p_title: 'Túl hosszú', p_starts_at: iso(now), p_ends_at: iso(now + 200 * 864e5), p_max_participants: 1, p_max_employers: 0, p_retention_days: 30 })
  ok(!!tooLong.error, 'F13: 180 napnál hosszabb pilot elutasítva (DB CHECK)')
  const ver = async () => (await db.query(`select row_version, status from vk_pilot_programs where id = $1`, [pid])).rows[0]
  let v = await ver()
  ok(v.status === 'draft', 'F13: az új pilot piszkozat (inaktív)')
  const closed = await adm.c.rpc('vk_pilot_admin_set_status', { p_program: pid, p_status: 'active', p_expected_version: v.row_version })
  ok(!!closed.error && /zárva/.test(closed.error.message), 'F13: zárt pilot_enabled kapuval nem indítható (production-viselkedés)', closed.error?.message)

  // ── meghívók: létrehozás, visszavonás (idempotens), lejárt, guard ──
  const mk = async role => (await adm.c.rpc('vk_pilot_create_invitation', { p_program: pid, p_role: role, p_ttl_days: 7 })).data
  const t1 = await mk('participant'), t2 = await mk('participant'), t3 = await mk('participant'), tRev = await mk('participant'), tEmp = await mk('employer'), tOpen = await mk('participant')
  const invId = async tok => (await db.query(`select id from vk_pilot_invitations where token_hash = $1`, [createHash('sha256').update(tok).digest('hex')])).rows[0].id
  const rid = await invId(tRev)
  const rv1 = await adm.c.rpc('vk_pilot_admin_revoke_invitation', { p_invitation: rid })
  const rv2 = await adm2.c.rpc('vk_pilot_admin_revoke_invitation', { p_invitation: rid })
  ok(rv1.data === true && rv2.data === false && !rv2.error, 'F13: visszavonás idempotens (első true, második false)', JSON.stringify([rv1, rv2]))
  const expTok = 'e'.repeat(48) + tag.replace(/[^0-9a-f]/g, '0').padEnd(16, '0').slice(0, 16)
  await db.query(`insert into vk_pilot_invitations (program_id, role, token_hash, expires_at, created_by) values ($1, 'participant', $2, now() - interval '1 day', $3)`,
    [pid, createHash('sha256').update(expTok).digest('hex'), adm.id])
  const unrevoke = await adm.c.from('vk_pilot_invitations').update({ revoked_at: null }).eq('id', rid).select('id')
  ok(!!unrevoke.error, 'F13: visszavont meghívó közvetlen UPDATE-tel sem éleszthető újra (guard)', unrevoke.error?.message)

  await setFlag(true)
  v = await ver()
  const st1 = await adm.c.rpc('vk_pilot_admin_set_status', { p_program: pid, p_status: 'active', p_expected_version: v.row_version })
  ok(!st1.error && st1.data?.changed === true, 'F13: nyitott kapukkal (csak helyben) indítható', st1.error?.message)
  const st1b = await adm.c.rpc('vk_pilot_admin_set_status', { p_program: pid, p_status: 'active', p_expected_version: v.row_version })
  ok(!st1b.error && st1b.data?.changed === false, 'F13: azonos állapotra váltás idempotens (nincs változás, nincs hiba)', st1b.error?.message)

  ok(denied(await p1.c.rpc('vk_pilot_redeem', { p_token: tRev })) || /érvénytelen/.test((await p1.c.rpc('vk_pilot_redeem', { p_token: tRev })).error?.message ?? ''), 'F13: visszavont meghívó nem váltható be')
  const rExp = await p1.c.rpc('vk_pilot_redeem', { p_token: expTok })
  ok(!!rExp.error && /lejárt/.test(rExp.error.message), 'F13: lejárt meghívó nem váltható be', rExp.error?.message)
  ok(!(await p1.c.rpc('vk_pilot_redeem', { p_token: t1 })).error, 'F13: 1. munkakereső belép')
  ok(!(await p2.c.rpc('vk_pilot_redeem', { p_token: t2 })).error, 'F13: 2. munkakereső belép')
  const full = await p3.c.rpc('vk_pilot_redeem', { p_token: t3 })
  ok(!!full.error && /betelt/.test(full.error.message), 'F13: limit túllépése elutasítva (2/2)', full.error?.message)
  ok(!(await pe.c.rpc('vk_pilot_redeem', { p_token: tEmp })).error, 'F13: munkáltatói meghívó beváltva (1/1)')
  const reuse = await p3.c.rpc('vk_pilot_redeem', { p_token: t1 })
  ok(!!reuse.error, 'F13: felhasznált meghívó másodszor nem váltható be')
  const unuse = await adm.c.from('vk_pilot_invitations').update({ used_at: null, used_by: null }).eq('id', await invId(t1)).select('id')
  ok(!!unuse.error, 'F13: beváltott meghívó nem „nullázható” (guard)')

  // ── a pilot-tagság nem kerüli meg a kapukat ──
  const peJob = await pe.c.from('vk_job_roles').insert({ title_hu: 'Pilot-munkáltató munkakör', vk_employer_id: fake })
  ok(!!peJob.error, 'kapu: a pilot munkáltatói tagsága jóváhagyott munkáltatói fiók nélkül nem ad írási jogot')
  const peCp = await pe.c.from('career_profiles').insert({ user_id: pe.id })
  ok(!!peCp.error, 'kapu: a pilot-tagság a jogi hozzájárulást nem helyettesíti (career_profiles írás megtagadva)', peCp.error?.message)

  // ── limit módosítása: nem lehet a résztvevőszám alá; verzióütközés ──
  v = await ver()
  const lower = await adm.c.rpc('vk_pilot_admin_update', { p_program: pid, p_expected_version: v.row_version, p_title: 'Szintetikus admin-pilot', p_starts_at: iso(now - 864e5), p_ends_at: iso(now + 28 * 864e5), p_max_participants: 1, p_max_employers: 1, p_retention_days: 30 })
  ok(!!lower.error && /korlát/.test(lower.error.message), 'F13: limit nem csökkenthető az aktív résztvevőszám alá', lower.error?.message)
  const [u1, u2] = await Promise.all([adm, adm2].map(a => a.c.rpc('vk_pilot_admin_update', { p_program: pid, p_expected_version: v.row_version, p_title: `Módosítás ${a === adm ? 'A' : 'B'}`, p_starts_at: iso(now - 864e5), p_ends_at: iso(now + 28 * 864e5), p_max_participants: 3, p_max_employers: 1, p_retention_days: 30 })))
  ok([u1, u2].filter(r => !r.error).length === 1 && [u1, u2].some(r => /konkurens/.test(r.error?.message ?? '')), 'F13: konkurens módosítás – pontosan egy sikerül, a másik verzióütközést kap', JSON.stringify([u1.error?.message, u2.error?.message]))
  ok(!(await p3.c.rpc('vk_pilot_redeem', { p_token: t3 })).error, 'F13: limit emelése után a 3. munkakereső beléphet')

  // ── visszajelzés / hibajelzés + adatminimalizált összesítés ──
  const SECRET = `TITKOS-${tag}`
  for (const [u, r] of [[p1, 5], [p2, 4], [p3, 3]]) await u.c.from('vk_pilot_feedback').insert({ program_id: pid, page_key: 'kompatibilitas', rating: r, comment: SECRET })
  const bug = await p1.c.from('vk_pilot_feedback').insert({ program_id: pid, page_key: 'munkaprofil', kind: 'bug', bug_category: 'lassu', severity: 'high', comment: SECRET })
  ok(!bug.error, 'F13: strukturált hibajelzés menthető', bug.error?.message)
  const badBug = await p1.c.from('vk_pilot_feedback').insert({ program_id: pid, page_key: 'munkaprofil', kind: 'bug', bug_category: 'lassu' })
  ok(!!badBug.error, 'F13: hibajelzés súlyosság nélkül elutasítva (CHECK)')
  let s = (await adm.c.rpc('vk_pilot_admin_summary', { p_program: pid, p_min_cell: 5 })).data
  ok(s?.feedback_by_page?.kompatibilitas?.suppressed === true && s?.feedback_total === '<5' && s?.bugs_by_page?.munkaprofil?.suppressed === true,
    'F13: 5 alatti elemszámú csoport rejtve (3 visszajelzés, 1 hibajelzés)', JSON.stringify(s))
  const low = (await adm.c.rpc('vk_pilot_admin_summary', { p_program: pid, p_min_cell: 1 })).data
  ok(low?.min_cell === 3 && low?.feedback_by_page?.kompatibilitas?.n === 3, 'F13: a küszöb 3 alá nem csökkenthető (k=1 kérésre is 3)', JSON.stringify(low?.min_cell))
  for (const u of [p1, p2]) await u.c.from('vk_pilot_feedback').insert({ program_id: pid, page_key: 'kompatibilitas', difficulty: 'some' })
  s = (await adm.c.rpc('vk_pilot_admin_summary', { p_program: pid, p_min_cell: 5 })).data
  const g = s?.feedback_by_page?.kompatibilitas
  ok(g?.n === 5 && g?.rating_avg === null && g?.comments_n === 3 && g?.difficulty?.some === 2, '5 elemnél látható; az átlag 3 értékelésnél rejtve; szöveg csak darabszám', JSON.stringify(g))
  const exp = await adm.c.rpc('vk_pilot_admin_export', { p_program: pid, p_min_cell: 5 })
  const ej = JSON.stringify(exp.data ?? {})
  ok(!exp.error && !ej.includes(SECRET) && ![p1, p2, p3, pe].some(u => ej.includes(u.id) || ej.includes(u.email)) && exp.data.participants_active === 3,
    'F13: export összesített, szabad szöveg / azonosító / e-mail nélkül', exp.error?.message)
  const legacy = JSON.stringify((await adm.c.rpc('vk_pilot_export', { p_program: pid })).data ?? {})
  ok(!legacy.includes(SECRET) && /"participants_active":3/.test(legacy), 'F13: a korábbi vk_pilot_export is elrejtő összesítést ad')
  const admFb = (await adm.c.from('vk_pilot_feedback').select('id').eq('program_id', pid)).data ?? []
  ok(admFb.length === 0, 'F13: admin a nyers visszajelzéseket nem olvassa')

  // ── résztvevők álnéven, eltávolítás (idempotens) ──
  const parts = (await adm.c.rpc('vk_pilot_admin_participants', { p_program: pid })).data ?? []
  ok(parts.length === 4 && parts.every(p => /^R-[0-9a-f]{10}$/.test(p.pseudonym)) && !JSON.stringify(parts).includes(p1.id), 'F13: résztvevőlista álnéven, felhasználói azonosító nélkül')
  const target = parts.find(p => p.role === 'participant')
  const rm1 = await adm.c.rpc('vk_pilot_admin_remove_participant', { p_program: pid, p_pseudonym: target.pseudonym })
  const rm2 = await adm.c.rpc('vk_pilot_admin_remove_participant', { p_program: pid, p_pseudonym: target.pseudonym })
  ok(rm1.data === true && rm2.data === false, 'F13: eltávolítás idempotens')
  await p2.c.rpc('vk_pilot_leave', { p_program: pid })
  const mine = (await p2.c.rpc('vk_pilot_my_programs')).data ?? []
  ok(mine.length === 1 && !!mine[0].left_at, 'F13: résztvevői kilépés; a saját pilotlista mutatja')
  const othersMine = (await plain.c.rpc('vk_pilot_my_programs')).data ?? []
  ok(othersMine.length === 0, 'F13: kívülálló nem látja a pilotot')

  // ── konkurens állapotváltás + lezárás ──
  v = await ver()
  const [c1, c2] = await Promise.all([adm.c.rpc('vk_pilot_admin_set_status', { p_program: pid, p_status: 'paused', p_expected_version: v.row_version }),
    adm2.c.rpc('vk_pilot_admin_set_status', { p_program: pid, p_status: 'stopped', p_expected_version: v.row_version })])
  ok([c1, c2].filter(r => !r.error).length === 1 && [c1, c2].some(r => /konkurens/.test(r.error?.message ?? '')), 'F13: konkurens állapotváltás – egy nyer, a másik verzióütközést kap', JSON.stringify([c1.error?.message, c2.error?.message]))
  v = await ver()
  if (v.status !== 'stopped') await adm.c.rpc('vk_pilot_admin_set_status', { p_program: pid, p_status: 'stopped', p_expected_version: v.row_version, p_note: 'Szintetikus lezárás' })
  const openLeft = (await db.query(`select count(*)::int n from vk_pilot_invitations where program_id = $1 and used_at is null and revoked_at is null`, [pid])).rows[0].n
  ok(openLeft === 0, 'F13: lezáráskor a fel nem használt meghívók visszavonva')
  v = await ver()
  const re = await adm.c.rpc('vk_pilot_admin_set_status', { p_program: pid, p_status: 'active', p_expected_version: v.row_version })
  ok(!!re.error, 'F13: lezárt pilot nem indítható újra')
  const inv2 = await adm.c.rpc('vk_pilot_create_invitation', { p_program: pid, p_role: 'participant', p_ttl_days: 7 })
  ok(!!inv2.error, 'F13: lezárt pilothoz nem hozható létre meghívó')
  const acts = (await adm.c.from('vk_admin_audit_events').select('action').in('target_id', [pid, rid])).data?.map(r => r.action) ?? []
  const needActs = ['pilot.created', 'pilot.status_changed', 'pilot.updated', 'pilot.invitation_revoked', 'pilot.participant_joined', 'pilot.participant_removed', 'pilot.participant_left', 'pilot.exported']
  ok(needActs.every(a => acts.includes(a)), 'F13: auditnapló minden kritikus lépésről', needActs.filter(a => !acts.includes(a)).join(','))
  const noTokens = JSON.stringify((await adm.c.from('vk_admin_audit_events').select('detail').eq('target_kind', 'pilot_invitation')).data ?? [])
  ok(![t1, t2, tEmp, tOpen].some(t => noTokens.includes(t)), 'F13: a napló nyers meghívókódot nem tartalmaz')

  // ── F20: moderálás ──
  await emp.c.rpc('vk_record_legal_event', { p_event_type: 'employer_terms_accepted' })
  const reg = await emp.c.from('vk_employers').insert({ owner_user_id: emp.id, organization_name: `E2E-SZINTETIKUS ${tag}`, contact_email: `${tag}-c@e2e.invalid` }).select('id').single()
  // konkurens jóváhagyás: pontosan egy döntés
  const [a1, a2] = await Promise.all([adm, adm2].map(a => a.c.rpc('vk_admin_set_employer_status', { p_employer_id: reg.data.id, p_new_status: 'approved' })))
  const evs = (await db.query(`select count(*)::int n from vk_employer_status_events where employer_id = $1 and to_status = 'approved'`, [reg.data.id])).rows[0].n
  ok([a1, a2].filter(r => !r.error).length === 1 && evs === 1, 'F20: konkurens munkáltató-jóváhagyás – egy döntés, egy naplóbejegyzés', JSON.stringify([a1.error?.message, a2.error?.message, evs]))
  const jr = await emp.c.from('vk_job_roles').insert({ vk_employer_id: reg.data.id, title_hu: `E2E munkakör ${tag}`, status: 'active', published_at: iso(now) }).select('id').single()
  const op = await emp.c.from('vk_opportunities').insert({ vk_employer_id: reg.data.id, job_role_id: jr.data?.id, status: 'active', description_hu: 'E2E-SZINTETIKUS lehetőség', application_method: 'CONTACT_INSTRUCTIONS', application_instructions_hu: 'Szintetikus', contact_person_name: `KAPCSOLAT-${tag}` }).select('id').single()
  ok(!jr.error && !op.error, 'F20 előkészítés: aktív munkakör és lehetőség', `${jr.error?.message} ${op.error?.message}`)
  const review = (await adm.c.rpc('vk_admin_job_role_review', { p_limit: 500 })).data ?? []
  const mine2 = review.find(r => r.id === jr.data.id)
  ok(!!mine2 && !JSON.stringify(review).includes('employer_note'), 'F20: munkakör-minőségnézet adminnak, belső megjegyzés nélkül')
  const oppRev = (await adm.c.rpc('vk_admin_opportunity_review', { p_limit: 500 })).data ?? []
  ok(oppRev.some(o => o.id === op.data.id) && !JSON.stringify(oppRev).includes(`KAPCSOLAT-${tag}`), 'F20: lehetőség-moderálási nézet a kapcsolattartó neve nélkül')
  const shortReason = await adm.c.rpc('vk_admin_moderation_hold', { p_kind: 'job_role', p_target: jr.data.id, p_reason: 'rövid' })
  ok(!!shortReason.error, 'F20: moderálás indoklás nélkül (10 karakter alatt) elutasítva')
  const h1 = await adm.c.rpc('vk_admin_moderation_hold', { p_kind: 'job_role', p_target: jr.data.id, p_reason: 'Szintetikus moderálási indoklás.' })
  const h2 = await adm2.c.rpc('vk_admin_moderation_hold', { p_kind: 'job_role', p_target: jr.data.id, p_reason: 'Második admin ugyanarra.' })
  ok(h1.data === true && h2.data === false, 'F20: zárolás idempotens (második admin: false)', JSON.stringify([h1.error?.message, h2.error?.message]))
  const st = (await db.query(`select (select status from vk_job_roles where id = $1) jr, (select status from vk_opportunities where id = $2) op`, [jr.data.id, op.data.id])).rows[0]
  ok(st.jr === 'draft' && st.op === 'draft', 'F20: zároláskor a munkakör és lehetősége piszkozatba kerül', JSON.stringify(st))
  const reAct = await emp.c.from('vk_job_roles').update({ status: 'active' }).eq('id', jr.data.id).select('id')
  const reOpp = await emp.c.from('vk_opportunities').update({ status: 'active' }).eq('id', op.data.id).select('id')
  ok(!!reAct.error && !!reOpp.error, 'F20: zárolt munkakör és lehetősége a munkáltató által nem tehető újra közzé', `${reAct.error?.message} | ${reOpp.error?.message}`)
  const ownHold = (await emp.c.from('vk_admin_moderation_holds').select('reason').eq('target_id', jr.data.id)).data ?? []
  const otherHold = (await plain.c.from('vk_admin_moderation_holds').select('reason')).data ?? []
  ok(ownHold.length === 1 && otherHold.length === 0, 'F20: a munkáltató látja a saját zárolása okát, más nem')
  const rel = await adm.c.rpc('vk_admin_moderation_release', { p_kind: 'job_role', p_target: jr.data.id })
  const rel2 = await adm.c.rpc('vk_admin_moderation_release', { p_kind: 'job_role', p_target: jr.data.id })
  const reAct2 = await emp.c.from('vk_job_roles').update({ status: 'active' }).eq('id', jr.data.id).select('id')
  ok(rel.data === true && rel2.data === false && !reAct2.error, 'F20: feloldás idempotens; utána a munkáltató újra közzéteheti', reAct2.error?.message)
  const oh = await adm.c.rpc('vk_admin_moderation_hold', { p_kind: 'opportunity', p_target: op.data.id, p_reason: 'Szintetikus lehetőség-moderálás.' })
  ok(oh.data === true, 'F20: lehetőség zárolása')

  // ── F20: szakértői szerepkör ──
  const self = await adm.c.rpc('vk_admin_grant_expert', { p_email: adm.email, p_competences: ['environment'] })
  ok(!!self.error && /saját/.test(self.error.message), 'F20: admin magának nem adhat szakértői szerepkört')
  const noComp = await adm.c.rpc('vk_admin_grant_expert', { p_email: plain.email, p_competences: [] })
  ok(!!noComp.error, 'F20: kompetencia nélkül nem adható')
  const unknown = await adm.c.rpc('vk_admin_grant_expert', { p_email: `${tag}-nincs@e2e.invalid`, p_competences: ['skills'] })
  ok(!!unknown.error && /nincs ilyen/.test(unknown.error.message), 'F20: nem regisztrált e-mailre nem adható')
  const gr = await adm.c.rpc('vk_admin_grant_expert', { p_email: plain.email.toUpperCase(), p_competences: ['skills', 'accessibility'], p_note: 'Szintetikus szakértő' })
  ok(!gr.error && gr.data === plain.id && (await plain.c.rpc('vk_is_validation_expert')).data === true, 'F20: szakértői szerepkör megadása e-mail alapján', gr.error?.message)
  const d1 = await adm.c.rpc('vk_admin_set_expert_active', { p_user: plain.id, p_active: false })
  const d2 = await adm2.c.rpc('vk_admin_set_expert_active', { p_user: plain.id, p_active: false })
  ok(d1.data === true && d2.data === false && (await plain.c.rpc('vk_is_validation_expert')).data === false, 'F20: visszavonás azonnali és idempotens')
  const list = (await adm.c.rpc('vk_admin_list_experts')).data ?? []
  ok(list.some(x => x.user_id === plain.id && !x.is_active) && list.some(x => x.user_id === expert.id && x.is_active), 'F20: szakértőlista állapottal')
  const expActs = (await adm.c.from('vk_admin_audit_events').select('action').eq('target_id', plain.id)).data?.map(r => r.action) ?? []
  ok(expActs.includes('expert.granted') && expActs.includes('expert.deactivated'), 'F20: szakértői műveletek naplózva', expActs.join(','))
  const modActs = (await adm.c.from('vk_admin_audit_events').select('action').in('target_id', [jr.data.id, op.data.id])).data?.map(r => r.action) ?? []
  ok(modActs.filter(a => a === 'moderation.hold').length === 2 && modActs.includes('moderation.release'), 'F20: moderálás naplózva (zárolás ×2, feloldás)')

  // ── F20: összesített kezdőlap ──
  const ov = await adm.c.rpc('vk_admin_karrier_overview')
  const oj = JSON.stringify(ov.data ?? {})
  ok(!ov.error && typeof ov.data.employers === 'object' && 'anomalies' in ov.data && ov.data.settings.pilot_enabled === true
    && !users.some(u => oj.includes(u.id) || oj.includes(u.email)), 'F20: kezdőlap csak összesített számokat ad (azonosító / e-mail nélkül)', ov.error?.message)
  report.overview_keys = Object.keys(ov.data ?? {})
} catch (e) {
  ok(false, 'váratlan hiba', e.stack ?? e.message)
} finally {
  await setFlag(origFlag).catch(() => {})
  await db.query(`delete from vk_admin_moderation_holds where reason like 'Szintetikus%' or reason like 'Második admin%'`).catch(() => {})
  await db.query(`delete from vk_pilot_programs where code like $1`, [`${tag}%`]).catch(() => {})
  await db.query(`delete from vk_validation_experts where user_id = any($1::uuid[])`, [users.map(u => u.id)]).catch(() => {})
  for (const u of users) await admin.auth.admin.deleteUser(u.id).catch(() => {})
  await db.end()
}
if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), pass: n - fail, total: n, results, report }, null, 2) + '\n')
console.log(`\nF13/F20 ADMIN DB/RLS: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n}); pilot_enabled visszaállítva: ${origFlag}`)
process.exit(fail ? 1 : 0)
