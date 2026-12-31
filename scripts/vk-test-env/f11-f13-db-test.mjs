#!/usr/bin/env node
/**
 * F11 + F12 + F13 – valódi PostgreSQL + GoTrue + PostgREST (RLS) integrációs teszt, CSAK helyi Docker-Supabase.
 *   VK_TEST_TARGET=local … node --import ./scripts/vk-test-env/render/register.mjs scripts/vk-test-env/f11-f13-db-test.mjs
 *
 *  F12: 12 szintetikus munkahely a munkáltatói életúton (regisztráció → jóváhagyás → telephely → munkakör → környezeti adatok
 *       → bizonytalan válaszok → adatminőség → módosítás → előnézet (employer_note nélkül) → helyi publikálás → archiválás),
 *       API-hívásszám mérése munkakörönként.
 *  F11: felhasználói bizonytalan válaszok (unknown_reason) RLS-sel és CHECK-kel; a meglévő sorok jelentése változatlan.
 *  F13: pilot – alapból inaktív, zárt kapuval nem aktiválható, meghívó egyszeri/lejáró, korlátok, visszajelzés csak résztvevőtől,
 *       kilépéskor törlés, összesített export (személyazonosító nélkül), leállítás végleges.
 * Minden fiók szintetikus (@e2e.invalid), a végén törlődik. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { writeFileSync } from 'node:fs'
import { register } from 'node:module'
// A lib/ TypeScript-modulok kiterjesztés nélkül importálnak (Next/TS-konvenció: '../seed/vkmm-seed'); a natív Node ESM ezt nem
// oldja fel (Windows 2026-12-28: ERR_MODULE_NOT_FOUND completion.ts → vkmm-seed). A projekt saját loaderét (Next SWC, új függőség
// nélkül) a dinamikus importok ELŐTT regisztráljuk – így a futás nem függ attól, hogy a hívó megadta-e az --import kapcsolót.
register('./render/tsx-loader.mjs', import.meta.url)
import { assertKarrierTestTarget, need } from './_guard.mjs'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env
const dbUrl = need(env, 'VK_TEST_DB_URL'), api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY')
assertKarrierTestTarget({ env, urls: [dbUrl, api] })
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)

const { createClient } = await import('@supabase/supabase-js')
const pg = (await import('pg')).default
const { VKMM_SUB_DIMENSIONS } = await import('../../lib/vedett-karrier/seed/vkmm-seed.ts')
const { SYNTHETIC_WORKPLACES, envRowsFor } = await import('../../__tests__/vedett-karrier/fixtures/synthetic-workplaces.ts')
const { assessQuality } = await import('../../lib/vedett-karrier/employer/quality.ts')
const { computeProfileCompletionPct, isCompletionSufficientForActivation } = await import('../../lib/vedett-karrier/employer/completion.ts')
const SUBS = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)

const { withInfraRetry, describeError } = await import('../e2e/_infra-retry.mjs')
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const infraEvents = []
let lastStep = 'indulás'   // F30: a hibadiagnosztikához – az utolsó megkezdett művelet
let fail = 0, n = 0
const results = []
const ok = (c, name, why = '') => { lastStep = `${name} után`; n++; results.push({ name, pass: !!c }); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const denied = r => !!r.error && /42501|permission denied|row-level security|csak admin|bejelentkezés/i.test(`${r.error.code} ${r.error.message}`)
const admin = createClient(api, svc, { auth: { persistSession: false } })
const anon = createClient(api, anonKey, { auth: { persistSession: false } })
const tag = `vkf1113-${Date.now()}`
const users = []
async function mkUser(label) {
  const email = `${tag}-${label.normalize('NFD').replace(/[^a-z0-9-]/gi, '')}@e2e.invalid`, password = `T${tag}!aA1`
  lastStep = `fiók létrehozása (${label})`
  // F30: korlátozott (3 kísérlet), idempotens helyreállítás CSAK átmeneti hibára (502/503/504, hálózat); ismétlés előtt ellenőrzi,
  // hogy az előző kérés nem hozta-e már létre a fiókot. Nem átmeneti hiba (pl. jogosultság) azonnal továbbmegy.
  const existing = async () => { const r = (await db.query(`select id from auth.users where email = $1`, [email])).rows[0]; return r ? { user: { id: r.id } } : null }
  const data = await withInfraRetry(`createUser(${label})`, async () => { const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error; return data }, { exists: existing, events: infraEvents })
  let calls = 0
  const c = createClient(api, anonKey, { auth: { persistSession: false }, global: { fetch: (...a) => { calls++; return fetch(...a) } } })
  lastStep = `bejelentkezés (${label})`
  const si = await withInfraRetry(`signIn(${label})`, async () => { const r = await c.auth.signInWithPassword({ email, password }); if (r.error) throw r.error; return r }, { events: infraEvents })
  const u = { id: data.user.id, c, calls: () => calls, reset: () => { calls = 0 } }; users.push(u); return u
}
const report = { workplaces: [], pilot: {}, uncertain: {} }

try {
  // ───────────────────────── F12: 12 munkahely a munkáltatói életúton ─────────────────────────
  const adm = await mkUser('admin'); await db.query(`update public.profiles set role = 'admin' where id = $1`, [adm.id])
  for (const w of SYNTHETIC_WORKPLACES) {
    const emp = await mkUser(`emp-${w.key}`); emp.reset()
    await emp.c.rpc('vk_record_legal_event', { p_event_type: 'employer_terms_accepted' })
    const reg = await emp.c.from('vk_employers').insert({ owner_user_id: emp.id, organization_name: `E2E-SZINTETIKUS ${w.title}`, contact_email: `${tag}-c${SYNTHETIC_WORKPLACES.indexOf(w)}@e2e.invalid` }).select('id,status').single()
    if (reg.error) { ok(false, `${w.key}: regisztráció`, reg.error.message); continue }
    const pend = await emp.c.from('vk_job_roles').insert({ vk_employer_id: reg.data.id, title_hu: 'x' })
    const appr = await adm.c.rpc('vk_admin_set_employer_status', { p_employer_id: reg.data.id, p_new_status: 'approved' })
    const wp = await emp.c.from('vk_employer_workplaces').insert({ vk_employer_id: reg.data.id, name_hu: `${w.title} telephely` }).select('id').single()
    const role = await emp.c.from('vk_job_roles').insert({ vk_employer_id: reg.data.id, workplace_id: wp.data?.id, title_hu: `${w.title} – munkakör` }).select('id').single()
    const roleId = role.data?.id
    const rows = envRowsFor(w)
    // környezeti adatok: egy hívás munkakörönként (a varázsló aldimenziónként ment – lásd az interakciómérést)
    const envIns = await emp.c.from('job_role_env_values').upsert(rows.map(r => ({ job_role_id: roleId, sub_dimension_code: r.sub_dimension_code,
      ordinal_value: r.ordinal_value, categorical_value: r.categorical_value, boolean_value: r.boolean_value, frequency_value: r.frequency_value,
      data_source: r.data_source, public_context_note: r.public_context_note })), { onConflict: 'job_role_id,sub_dimension_code' })
    const noteUp = rows.length ? await emp.c.from('job_role_env_values').update({ employer_note: `BELSO-${w.key}` }).eq('job_role_id', roleId) : { error: null }
    // bizonytalan válaszok: a hiányzó aldimenziók fele „nem tudjuk / helyzettől függ”
    const missing = SUBS.map(s => s.code).filter(c => !rows.some(r => r.sub_dimension_code === c))
    const marks = missing.filter((_, i) => i % 2 === 0).map((c, i) => ({ job_role_id: roleId, sub_dimension_code: c, reason: i % 2 ? 'varies' : 'dont_know' }))
    const mk = marks.length ? await emp.c.from('vk_job_role_env_unknowns').insert(marks) : { error: null }
    // jelzés + érték kizárja egymást (DB-szinten)
    const clash = rows.length ? await emp.c.from('vk_job_role_env_unknowns').insert({ job_role_id: roleId, sub_dimension_code: rows[0].sub_dimension_code, reason: 'dont_know' }) : { error: { code: 'P0001' } }
    const ownEnv = (await emp.c.from('job_role_env_values').select('sub_dimension_code,ordinal_value,categorical_value,boolean_value,frequency_value,data_source,public_context_note').eq('job_role_id', roleId)).data ?? []
    const q = assessQuality(ownEnv, SUBS, marks.map(m => m.sub_dimension_code))
    const pct = computeProfileCompletionPct(ownEnv)
    // módosítás: egy érték átírása, majd egy jelzés értékkel felülírása (a trigger törli a jelzést)
    let modOk = true
    if (rows.length) modOk = !(await emp.c.from('job_role_env_values').update({ data_source: 'CONFIRMED' }).eq('job_role_id', roleId).eq('sub_dimension_code', rows[0].sub_dimension_code)).error
    if (marks.length) {
      const sub = SUBS.find(s => s.code === marks[0].sub_dimension_code)
      const v = sub.value_type === 'ordinal' ? { ordinal_value: 3 } : sub.value_type === 'categorical' ? { categorical_value: sub.categorical_options[0] } : sub.value_type === 'boolean' ? { boolean_value: false } : { frequency_value: sub.frequency_options[0] }
      await emp.c.from('job_role_env_values').insert({ job_role_id: roleId, sub_dimension_code: sub.code, ...v })
      const still = (await emp.c.from('vk_job_role_env_unknowns').select('sub_dimension_code').eq('job_role_id', roleId).eq('sub_dimension_code', sub.code)).data ?? []
      modOk = modOk && still.length === 0
    }
    // aktiválás (helyi publikálás) csak elégséges kitöltöttségnél – az alkalmazás kapuja szerint
    const canActivate = isCompletionSufficientForActivation(pct)
    let published = null
    if (canActivate) published = await emp.c.from('vk_job_roles').update({ status: 'active', published_at: new Date().toISOString() }).eq('id', roleId)
    const callsTotal = emp.calls()
    // előnézet: másik felhasználó és anon nézete – employer_note sehol
    const viewer = users[0]
    const pubRows = canActivate ? ((await viewer.c.from('vk_public_job_role_env_values').select('*').eq('job_role_id', roleId)).data ?? []) : []
    const leak = JSON.stringify(pubRows).includes('BELSO-') || pubRows.some(r => 'employer_note' in r)
    const directNote = await viewer.c.from('job_role_env_values').select('employer_note').eq('job_role_id', roleId)
    const pubUnknowns = canActivate ? ((await viewer.c.from('vk_job_role_env_unknowns').select('sub_dimension_code,reason').eq('job_role_id', roleId)).data ?? []) : []
    // archiválás → már nem nyilvános
    const arch = await emp.c.from('vk_job_roles').update({ status: 'archived' }).eq('id', roleId)
    const afterArch = (await viewer.c.from('vk_public_job_role_env_values').select('sub_dimension_code').eq('job_role_id', roleId)).data ?? []
    const allOk = !reg.error && reg.data.status === 'pending' && !!pend.error && !appr.error && !wp.error && !role.error && !envIns.error && !noteUp.error && !mk.error
      && !!clash.error && modOk && (!canActivate || !published?.error) && !leak && (!!directNote.error || !(directNote.data ?? []).some(r => r.employer_note))
      && !arch.error && afterArch.length === 0 && q.level === w.expectLevel && (!canActivate || pubUnknowns.length === marks.length - (marks.length ? 1 : 0))
    ok(allOk, `F12 ${w.key}: teljes életút (lefedettség ${Math.round(w.coverage * 100)}%, minőség ${q.level}, aktiválható: ${canActivate ? 'igen' : 'nem'}, jelzés ${marks.length})`,
      JSON.stringify({ reg: reg.error?.message, pend: !!pend.error, appr: appr.error?.message, wp: wp.error?.message, role: role.error?.message, envIns: envIns.error?.message, mk: mk.error?.message, clash: !!clash.error, modOk, pub: published?.error?.message, leak, arch: arch.error?.message, afterArch: afterArch.length, level: q.level, exp: w.expectLevel, pubUnknowns: pubUnknowns.length, marks: marks.length }))
    report.workplaces.push({ key: w.key, coverage: w.coverage, quality: q.level, filled: q.filled, marked: q.markedUnknown.length, activated: canActivate, api_calls: callsTotal })
  }
  // anon semmit nem lát a jelzésekből
  const an = await anon.from('vk_job_role_env_unknowns').select('job_role_id').limit(1)
  ok(!!an.error || (an.data ?? []).length === 0, 'F11 anon: a munkáltatói jelzések nem olvashatók')

  // ───────────────────────── F11: felhasználói bizonytalan válaszok ─────────────────────────
  const u = await mkUser('user')
  for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given']) {
    const r = await u.c.rpc('vk_record_legal_event', { p_event_type: e }); if (r.error) throw new Error(`hozzájárulás ${e}: ${r.error.message}`)
  }
  const cp = await u.c.from('career_profiles').insert({ user_id: u.id }).select('id').single()
  if (cp.error) throw new Error(`career_profiles: ${cp.error.message}`)
  const subs3 = SUBS.slice(0, 4)
  const ins = await u.c.from('career_profile_dimensions').insert([
    { career_profile_id: cp.data.id, sub_dimension_code: subs3[0].code, is_unknown: true },                                // régi jelentés (ok nélkül)
    { career_profile_id: cp.data.id, sub_dimension_code: subs3[1].code, is_unknown: true, unknown_reason: 'dont_know' },
    { career_profile_id: cp.data.id, sub_dimension_code: subs3[2].code, is_unknown: true, unknown_reason: 'depends' },
    { career_profile_id: cp.data.id, sub_dimension_code: subs3[3].code, is_unknown: true, unknown_reason: 'prefer_not' },
  ])
  ok(!ins.error, 'F11 felhasználó: négy bizonytalan válasz menthető (ok nélkül + 3 ok)', ins.error?.message)
  const hiSub = SUBS.find(s => s.comparison_type === 'HIGHER_IS_MORE_DEMANDING' && !subs3.includes(s))
  const bad = await u.c.from('career_profile_dimensions').insert({ career_profile_id: cp.data.id, sub_dimension_code: hiSub.code, is_unknown: false, preferred_max_value: 3, acceptable_max_value: 4, unknown_reason: 'depends' })
  ok(!!bad.error && /ck_cpd_unknown_reason|check/i.test(bad.error.message), 'F11 CHECK: ok csak bizonytalan válasz mellett adható', bad.error?.message)
  const bad2 = await u.c.from('career_profile_dimensions').insert({ career_profile_id: cp.data.id, sub_dimension_code: hiSub.code, is_unknown: true, unknown_reason: 'sometimes' })
  ok(!!bad2.error, 'F11 CHECK: ismeretlen ok elutasítva')
  const back = (await u.c.from('career_profile_dimensions').select('sub_dimension_code,is_unknown,unknown_reason').eq('career_profile_id', cp.data.id).order('sub_dimension_code')).data ?? []
  ok(back.length === 4 && back.filter(r => r.unknown_reason === null).length === 1, 'F11 visszaolvasás: a régi (ok nélküli) sor jelentése változatlan, NULL ok')
  const other = await mkUser('user2')
  const peek = (await other.c.from('career_profile_dimensions').select('sub_dimension_code').eq('career_profile_id', cp.data.id)).data ?? []
  ok(peek.length === 0, 'F11 adatszigetelés: más felhasználó nem látja a válaszokat')
  report.uncertain = { saved: back.length }

  // ───────────────────────── F13: pilot ─────────────────────────
  const setFlag = v => db.query(`insert into vk_settings (key, enabled) values ('pilot_enabled', $1) on conflict (key) do update set enabled = excluded.enabled`, [v])
  await setFlag(false)
  const now = Date.now(), iso = d => new Date(d).toISOString()
  const nonAdminCreate = await u.c.from('vk_pilot_programs').insert({ code: `${tag}-x`.slice(0, 40), title_hu: 'Pilot', starts_at: iso(now - 864e5), ends_at: iso(now + 30 * 864e5), max_participants: 2, max_employers: 1 })
  ok(!!nonAdminCreate.error, 'F13: nem admin nem hozhat létre pilotot')
  const pp = await adm.c.from('vk_pilot_programs').insert({ code: tag.slice(0, 40), title_hu: 'Szintetikus pilot', starts_at: iso(now - 864e5), ends_at: iso(now + 30 * 864e5), max_participants: 2, max_employers: 1, created_by: adm.id }).select('id,status').single()
  ok(!pp.error && pp.data.status === 'draft', 'F13: admin piszkozatot hoz létre (alapállapot: draft)', pp.error?.message)
  const pid = pp.data.id
  const direct = await adm.c.from('vk_pilot_programs').update({ status: 'active' }).eq('id', pid).select('id')
  ok(!!direct.error || (direct.data ?? []).length === 0, 'F13: közvetlen UPDATE-tel nem aktiválható (csak RPC)')
  const act0 = await adm.c.rpc('vk_pilot_set_status', { p_program: pid, p_status: 'active' })
  ok(!!act0.error && /zárva/.test(act0.error.message), 'F13: zárt pilot_enabled kapuval nem aktiválható', act0.error?.message)
  const tokP1 = (await adm.c.rpc('vk_pilot_create_invitation', { p_program: pid, p_role: 'participant', p_ttl_days: 7 })).data
  const tokP2 = (await adm.c.rpc('vk_pilot_create_invitation', { p_program: pid, p_role: 'participant', p_ttl_days: 7 })).data
  const tokP3 = (await adm.c.rpc('vk_pilot_create_invitation', { p_program: pid, p_role: 'participant', p_ttl_days: 7 })).data
  const tokE = (await adm.c.rpc('vk_pilot_create_invitation', { p_program: pid, p_role: 'employer', p_ttl_days: 7 })).data
  ok([tokP1, tokP2, tokP3, tokE].every(t => /^[0-9a-f]{64}$/.test(t ?? '')), 'F13: meghívó-tokenek (64 hex) – az adatbázis csak a lenyomatot tárolja')
  const stored = (await db.query(`select count(*)::int n from vk_pilot_invitations where token_hash = $1`, [tokP1])).rows[0].n
  ok(stored === 0, 'F13: a nyers token nincs az adatbázisban')
  const redeemInactive = await u.c.rpc('vk_pilot_redeem', { p_token: tokP1 })
  ok(!!redeemInactive.error && /nem aktív/.test(redeemInactive.error.message), 'F13: inaktív pilotra nem lehet belépni')
  await setFlag(true)
  ok(!(await adm.c.rpc('vk_pilot_set_status', { p_program: pid, p_status: 'active' })).error, 'F13: nyitott kapukkal (csak helyben) aktiválható')
  const fbBefore = await u.c.from('vk_pilot_feedback').insert({ program_id: pid, page_key: 'kompatibilitas', rating: 4 })
  ok(!!fbBefore.error, 'F13: nem résztvevő nem küldhet visszajelzést')
  ok(!(await u.c.rpc('vk_pilot_redeem', { p_token: tokP1 })).error, 'F13: résztvevő beváltja a meghívót')
  const reuse = await other.c.rpc('vk_pilot_redeem', { p_token: tokP1 })
  ok(!!reuse.error && /felhasznált/.test(reuse.error.message), 'F13: a meghívó egyszer használható')
  const third = await mkUser('user3')
  ok(!(await other.c.rpc('vk_pilot_redeem', { p_token: tokP2 })).error, 'F13: második résztvevő belép')
  const full = await third.c.rpc('vk_pilot_redeem', { p_token: tokP3 })
  ok(!!full.error && /betelt/.test(full.error.message), 'F13: résztvevői korlát (2) kikényszerítve')
  const empP = users.find(x => x !== adm && x !== u && x !== other && x !== third)
  ok(!(await empP.c.rpc('vk_pilot_redeem', { p_token: tokE })).error, 'F13: munkáltatói meghívó beváltva (korlát: 1)')
  const fb1 = await u.c.from('vk_pilot_feedback').insert({ program_id: pid, page_key: 'kompatibilitas', rating: 4, difficulty: 'some', comment: 'Szintetikus megjegyzés.' })
  const fb2 = await other.c.from('vk_pilot_feedback').insert({ program_id: pid, page_key: 'munkaprofil', difficulty: 'none' })
  ok(!fb1.error && !fb2.error, 'F13: résztvevői visszajelzés menthető', fb1.error?.message ?? fb2.error?.message)
  const spoof = await u.c.from('vk_pilot_feedback').insert({ program_id: pid, user_id: other.id, page_key: 'altalanos', rating: 1 })
  const spoofRow = (await db.query(`select user_id from vk_pilot_feedback where program_id = $1 and page_key = 'altalanos'`, [pid])).rows
  ok(!!spoof.error || spoofRow.every(r => r.user_id === u.id), 'F13: más nevében nem küldhető visszajelzés (user_id kényszerítve)')
  const long = await u.c.from('vk_pilot_feedback').insert({ program_id: pid, page_key: 'altalanos', comment: 'x'.repeat(501) })
  ok(!!long.error, 'F13: 500 karakternél hosszabb megjegyzés elutasítva')
  const otherSees = (await other.c.from('vk_pilot_feedback').select('id').eq('program_id', pid)).data ?? []
  const admSees = (await adm.c.from('vk_pilot_feedback').select('id').eq('program_id', pid)).data ?? []
  ok(otherSees.length === 1 && admSees.length === 0, 'F13: mindenki csak a sajátját látja; admin csak összesítve')
  const exp = await adm.c.rpc('vk_pilot_export', { p_program: pid })
  const ej = JSON.stringify(exp.data ?? {})
  ok(!exp.error && exp.data.participants_active === 2 && exp.data.employers_active === 1 && !ej.includes(u.id) && !ej.includes('Szintetikus megjegyzés'),
    'F13: összesített export (létszám, értékelés, nehézség) személyazonosító és szabad szöveg nélkül', exp.error?.message)
  ok(denied(await u.c.rpc('vk_pilot_export', { p_program: pid })), 'F13: export csak adminnak')
  await u.c.rpc('vk_pilot_leave', { p_program: pid })
  const afterLeave = (await db.query(`select count(*)::int n from vk_pilot_feedback where program_id = $1 and user_id = $2`, [pid, u.id])).rows[0].n
  ok(afterLeave === 0, 'F13: kilépéskor a résztvevő visszajelzései törlődnek')
  ok(!(await adm.c.rpc('vk_pilot_set_status', { p_program: pid, p_status: 'stopped' })).error, 'F13: leállítás')
  const restart = await adm.c.rpc('vk_pilot_set_status', { p_program: pid, p_status: 'active' })
  ok(!!restart.error, 'F13: leállított pilot nem indítható újra')
  const fbStopped = await other.c.from('vk_pilot_feedback').insert({ program_id: pid, page_key: 'altalanos', rating: 3 })
  ok(!!fbStopped.error, 'F13: leállított pilotba nem küldhető visszajelzés')
  report.pilot = exp.data
} catch (e) {
  const d = describeError(e, lastStep)
  report.error = d
  ok(false, `váratlan hiba (${d.step})`, `${d.name}${d.status ? ' HTTP ' + d.status : ''}${d.code ? ' kód ' + d.code : ''}: ${d.message}${d.note ? ' – ' + d.note : ''}${d.cause ? ' · ok: ' + d.cause : ''}`)
  console.log(`DIAG  ${JSON.stringify(d)}`)
} finally {
  report.infra_events = infraEvents
  if (infraEvents.length) console.log(`INFRA összesen ${infraEvents.length} átmeneti esemény (korlátozott helyreállítás) – a JSON infra_events mezőjében`)
  // takarítás: szintetikus fiókok (kaszkád), tesztpilot; a pilot-kapu visszazárása
  await db.query(`delete from vk_pilot_programs where code like $1`, [`${tag.slice(0, 20)}%`]).catch(() => {})
  await db.query(`update vk_settings set enabled = false where key = 'pilot_enabled'`).catch(() => {})
  for (const x of users) await admin.auth.admin.deleteUser(x.id).catch(() => {})
  await db.end()
}
if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), pass: n - fail, total: n, results, report }, null, 2) + '\n')
console.log(`\nF11–F13 DB/RLS INTEGRÁCIÓ: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})`)
console.log('Munkakörönkénti API-hívásszám (regisztrációtól archiválásig):', report.workplaces.map(w => `${w.key}=${w.api_calls}`).join(', '))
process.exit(fail ? 1 : 0)
