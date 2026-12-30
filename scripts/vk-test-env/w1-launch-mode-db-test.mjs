#!/usr/bin/env node
/**
 * F39 – központi üzemmód-kapu: DB-teszt VALÓDI Postgres (+ PostgREST jogosultság) ellen. CSAK helyi stacken.
 *   VK_TEST_TARGET=local VK_TEST_DB_URL=… VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… VK_TEST_SERVICE_ROLE_KEY=… \
 *     node scripts/vk-test-env/w1-launch-mode-db-test.mjs [--out=<json>]
 * Közös (konkurens) stack: az üzemmódot és a vk_settings-et KIZÁRÓLAG visszagörgetett tranzakcióban módosítja
 * (más munkamenet nem látja), a megosztott állapotot nem írja. Szintetikus fiókok (w1-…@e2e.invalid), a végén törölve.
 * Ellenőrzi: (1) DB-mátrix = TS-mátrix minden mód×képességre; (2) vk_setting_enabled = régi kapcsoló ÉS mód;
 * (3) mód × RLS/RPC: személyes olvasás/írás/törlés, tokenes megosztás, munkáltatói regisztráció (RESTRICTIVE policy);
 * (4) író RPC-k: admin / postgres (release-orchestrator) / nem admin / service_role / anon, naplózás, idempotencia;
 * (5) közvetlen táblahozzáférés tiltva, TRUNCATE visszavonva; hiányzó sor → CLOSED.
 * Kilépés: 0 PASS · 1 FAIL · 2 megtagadva · 124 watchdog.
 */
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { ResultLog, caseStart, onWatchdog, withTimeout } from './_watchdog.mjs'
import { CAPABILITIES, LAUNCH_MODES, dbSettingEnabled, modeAllows } from '../../lib/vedett-karrier/gates/launch-gate.ts'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env
const dbUrl = need(env, 'VK_TEST_DB_URL'), api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY')
assertKarrierTestTarget({ env, urls: [dbUrl, api] })
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)
const log = new ResultLog(out, { suite: 'w1-launch-mode-db-test (F39)' })

const { createClient } = await import('@supabase/supabase-js')
const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
await db.query(`set statement_timeout = '20s'; set lock_timeout = '5s'`)
const admin = createClient(api, svc, { auth: { persistSession: false } })
const anon = createClient(api, anonKey, { auth: { persistSession: false } })
const T = (p, what) => withTimeout(p, 30000, what)
const tag = `w1-${Date.now().toString(36)}`
const users = []
let fail = 0
const ok = (c, name, why = '') => { log.add(name, c, why); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const q = async (sql, params = []) => (await T(db.query(sql, params), sql.slice(0, 60))).rows

async function cleanup() {
  try { await db.query('ROLLBACK') } catch { /* nincs nyitott tranzakció */ }
  for (const u of users) { try { await admin.auth.admin.deleteUser(u.id) } catch { /* már törölve */ } }
  await db.end().catch(() => {})
}
onWatchdog(cleanup)

async function mkUser(label) {
  const email = `${tag}-${label}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await T(admin.auth.admin.createUser({ email, password, email_confirm: true }), 'createUser'); if (error) throw error
  const c = createClient(api, anonKey, { auth: { persistSession: false } })
  const si = await T(c.auth.signInWithPassword({ email, password }), 'signIn'); if (si.error) throw si.error
  const u = { id: data.user.id, email, c }; users.push(u); return u
}
/** A blokk egy tranzakcióban fut, MINDIG visszagörgetve. */
async function inTx(fn) {
  await q('BEGIN')
  try { return await fn() } finally { await q('ROLLBACK') }
}
const asUser = async (uid, role = 'authenticated') => {
  await q(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify(uid ? { sub: uid, role } : { role }), uid ?? ''])
  await q(`set local role ${role}`)
}
const asPostgres = async () => { await q('reset role'); await q(`select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true)`) }
async function trySql(sql, params = []) {
  await q('SAVEPOINT s')
  try { const r = await db.query(sql, params); await q('RELEASE SAVEPOINT s'); return { ok: true, rows: r.rows, rowCount: r.rowCount } }
  catch (e) { await q('ROLLBACK TO SAVEPOINT s'); return { ok: false, code: e.code, message: e.message } }
}
const SETTINGS = ['personal_features_enabled', 'employer_registration_enabled', 'pilot_enabled']
const openAllSettings = () => q(`insert into vk_settings (key, enabled) select k, true from unnest($1::text[]) k on conflict (key) do update set enabled = true`, [SETTINGS])

try {
  caseStart('előfeltétel')
  const exists = (await q(`select to_regprocedure('public.vk_launch_mode()') is not null ok`))[0].ok
  ok(exists, 'előfeltétel: a 20261231000000 migráció alkalmazva (vk_launch_mode létezik)')
  if (!exists) throw new Error('migráció hiányzik')

  // ── 1. mátrix-konzisztencia ─────────────────────────────────────────────
  caseStart('mátrix')
  const bad = []
  for (const m of [...LAUNCH_MODES, null, 'closed', 'XYZ']) for (const c of [...CAPABILITIES, 'unknown', null]) {
    const d = (await q('select public.vk_launch_mode_allows($1, $2) v', [m, c]))[0].v
    if (d !== modeAllows(m, c)) bad.push(`${m}/${c}: DB ${d}, TS ${modeAllows(m, c)}`)
  }
  ok(bad.length === 0, `mátrix: DB vk_launch_mode_allows = TS modeAllows (${(LAUNCH_MODES.length + 3) * (CAPABILITIES.length + 2)} pár)`, bad.join('; '))

  // ── 2. vk_setting_enabled = régi kapcsoló ÉS mód ────────────────────────
  caseStart('vk_setting_enabled')
  const bad2 = []
  for (const m of LAUNCH_MODES) await inTx(async () => {
    await q(`update vk_launch_mode_state set mode = $1 where id`, [m])
    if ((await q('select public.vk_launch_mode() v'))[0].v !== m) bad2.push(`${m}: vk_launch_mode eltér`)
    await openAllSettings()
    for (const k of SETTINGS) { const v = (await q('select public.vk_setting_enabled($1) v', [k]))[0].v; if (v !== dbSettingEnabled(k, true, m)) bad2.push(`${m}/${k}=nyitott: ${v}`) }
    await q(`update vk_settings set enabled = false where key = any($1)`, [SETTINGS])
    for (const k of SETTINGS) { const v = (await q('select public.vk_setting_enabled($1) v', [k]))[0].v; if (v !== false) bad2.push(`${m}/${k}=zárt: ${v} (LAZULT!)`) }
    if ((await q(`select public.vk_setting_enabled('ismeretlen') v`))[0].v !== false) bad2.push(`${m}: ismeretlen kulcs nem false`)
  })
  ok(bad2.length === 0, 'vk_setting_enabled: minden módban = régi kapcsoló ÉS mód; zárt régi kapcsolót a mód sosem nyit', bad2.join('; '))

  caseStart('hiányzó sor')
  await inTx(async () => {
    await q('delete from vk_launch_mode_state')
    ok((await q('select public.vk_launch_mode() v'))[0].v === 'CLOSED', 'hiányzó üzemmód-sor → CLOSED')
    await openAllSettings()
    ok((await q(`select public.vk_setting_enabled('personal_features_enabled') v`))[0].v === false, 'hiányzó üzemmód-sor mellett nyitott régi kapcsoló is zárt')
  })
  const bogus = await inTx(() => trySql(`update vk_launch_mode_state set mode = 'OPEN' where id`))
  ok(!bogus.ok && bogus.code === '23514', 'érvénytelen módérték nem tárolható (CHECK)', bogus.message)

  // ── 3. mód × RLS / RPC ──────────────────────────────────────────────────
  caseStart('fixture')
  const seeker = await mkUser('seeker'), emp = await mkUser('emp'), adm = await mkUser('admin'), plain = await mkUser('plain')
  await q(`update profiles set role = 'admin' where id = $1`, [adm.id])
  // hozzájárulás a valódi RPC-vel (a megosztott stack jelenlegi, nyitott állapotában), a fixture-sorok postgresként
  for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given']) {
    const r = await T(seeker.c.rpc('vk_record_legal_event', { p_event_type: e }), e); if (r.error) throw new Error(`${e}: ${r.error.message}`)
  }
  const cp = (await q(`insert into career_profiles (user_id) values ($1) returning id`, [seeker.id]))[0].id
  const docId = (await q(`insert into work_preference_documents (user_id, career_profile_id, title_hu, generated_text_hu)
     values ($1, $2, $3, 'Szintetikus preferencia-szöveg (F39 teszt).') returning id`, [seeker.id, cp, `${tag} lap`]))[0].id
  // megosztás a valódi RPC-vel (verziófüggetlen: a token tárolása más migrációban hash-alapú lehet)
  const shr = await T(seeker.c.rpc('vk_share_preference_document', { p_document_id: docId }), 'share')
  if (shr.error) throw new Error(`megosztás: ${shr.error.message}`)
  const token = shr.data.share_token
  ok(!!token, 'fixture: megosztási token a valódi RPC-ből')

  const rlsBad = []
  for (const m of LAUNCH_MODES) await inTx(async () => {
    await q(`update vk_launch_mode_state set mode = $1 where id`, [m]); await openAllSettings()
    // olvasás (RLS USING → own_data_access)
    await asUser(seeker.id)
    const seen = (await q(`select count(*)::int n from work_preference_documents where user_id = $1`, [seeker.id]))[0].n
    if ((seen === 1) !== modeAllows(m, 'own_data_access')) rlsBad.push(`${m}: saját olvasás ${seen}`)
    // írás (WITH CHECK → seeker_personal)
    const ins = await trySql(`insert into career_interests (user_id, job_family_id) select $1, id from job_families limit 1`, [seeker.id])
    const insAllowedByRls = ins.ok || !/row-level security/.test(ins.message ?? '')
    if (insAllowedByRls !== modeAllows(m, 'seeker_personal')) rlsBad.push(`${m}: saját írás ${ins.ok ? 'ok' : ins.message}`)
    // törlés (USING → own_data_access) – vészmódban is megmarad
    await q('SAVEPOINT del')
    const del = await trySql(`delete from work_preference_documents where user_id = $1`, [seeker.id])
    await q('ROLLBACK TO SAVEPOINT del')   // a törlés hatását a további ellenőrzések előtt visszavonjuk
    if (((del.rowCount ?? 0) === 1) !== modeAllows(m, 'own_data_access')) rlsBad.push(`${m}: saját törlés ${del.rowCount ?? del.message}`)
    await asPostgres()
    // tokenes megosztás anonként (→ preference_sharing ÉS own_data_access)
    await asUser(null, 'anon')
    const sh = (await q(`select count(*)::int n from public.vk_get_shared_preference_document($1::uuid)`, [token]))[0].n
    if ((sh === 1) !== (modeAllows(m, 'preference_sharing') && modeAllows(m, 'own_data_access'))) rlsBad.push(`${m}: megosztás ${sh}`)
    await asPostgres()
    // munkáltatói regisztráció (RESTRICTIVE vk_employers_registration_gate → employer_registration)
    await asUser(emp.id)
    const reg = await trySql(`insert into vk_employers (owner_user_id, organization_name, contact_email) values ($1, $2, $3)`, [emp.id, `${tag} Kft`, emp.email])
    const regAllowed = reg.ok || !/row-level security/.test(reg.message ?? '')
    if (regAllowed !== modeAllows(m, 'employer_registration')) rlsBad.push(`${m}: regisztráció ${reg.ok ? 'ok' : reg.message}`)
    await asPostgres()
  })
  ok(rlsBad.length === 0, `mód × RLS/RPC: olvasás, írás, törlés, megosztás, regisztráció mind a mátrix szerint (${LAUNCH_MODES.length} mód × 5)`, rlsBad.join('; '))

  // ugyanez zárt régi kapcsolóval: a mód semmit nem nyit meg
  const lazyBad = []
  for (const m of ['LIMITED_PILOT', 'PUBLIC_LAUNCH']) await inTx(async () => {
    await q(`update vk_launch_mode_state set mode = $1 where id`, [m]); await q(`update vk_settings set enabled = false where key = any($1)`, [SETTINGS])
    await asUser(seeker.id)
    if ((await q(`select count(*)::int n from work_preference_documents where user_id = $1`, [seeker.id]))[0].n !== 0) lazyBad.push(`${m}: olvasás`)
    await asPostgres(); await asUser(emp.id)
    const reg = await trySql(`insert into vk_employers (owner_user_id, organization_name, contact_email) values ($1, $2, $3)`, [emp.id, `${tag} Kft`, emp.email])
    if (reg.ok) lazyBad.push(`${m}: regisztráció`)
    await asPostgres()
  })
  ok(lazyBad.length === 0, 'production-állapot (zárt vk_settings) tág módban is zárt marad – a mód csak szűkít', lazyBad.join('; '))

  // ── 4. író RPC-k ────────────────────────────────────────────────────────
  caseStart('írók')
  const denied = r => !!r.error && /42501|permission denied|csak admin/i.test(`${r.error.code} ${r.error.message}`)
  const before = (await q('select public.vk_launch_mode() v'))[0].v
  for (const [who, c] of [['nem admin', plain.c], ['munkáltató', emp.c], ['anon', anon]]) {
    const r1 = await T(c.rpc('vk_admin_set_launch_mode', { p_mode: 'CLOSED', p_reason: 'jogosulatlan váltási kísérlet' }), 'set')
    const r2 = await T(c.rpc('vk_launch_emergency_close', { p_reason: 'jogosulatlan vészzárás' }), 'emergency')
    const r3 = await T(c.rpc('vk_launch_mode_admin_status'), 'status')
    ok(denied(r1) && denied(r2) && denied(r3), `író/admin RPC-k megtagadva (PostgREST): ${who}`, [r1, r2, r3].map(r => r.error?.message ?? 'ENGEDÉLYEZVE').join(' | '))
  }
  ok((await q('select public.vk_launch_mode() v'))[0].v === before, 'a megtagadott hívások nem változtattak a módon')
  const svcR = await T(admin.rpc('vk_admin_set_launch_mode', { p_mode: 'CLOSED', p_reason: 'service role próbálkozás' }), 'svc')
  ok(denied(svcR), 'service_role (PostgREST) sem válthat módot – csak admin vagy közvetlen postgres', svcR.error?.message ?? 'ENGEDÉLYEZVE')
  const rd = await T(anon.rpc('vk_launch_mode'), 'anon read')
  ok(!rd.error && LAUNCH_MODES.includes(rd.data), 'vk_launch_mode() anonként hívható és ismert módot ad', rd.error?.message)
  const tbl = [await T(anon.from('vk_launch_mode_state').select('*'), 'a'), await T(plain.c.from('vk_launch_mode_state').select('*'), 'p'),
    await T(adm.c.from('vk_launch_mode_state').update({ mode: 'PUBLIC_LAUNCH' }).eq('id', true).select('mode'), 'u')]
  ok(tbl.every(r => !!r.error || (r.data ?? []).length === 0), 'vk_launch_mode_state közvetlenül nem olvasható/írható (anon, felhasználó, admin)')
  const trunc = (await q(`select has_table_privilege('anon','public.vk_launch_mode_state','TRUNCATE') a, has_table_privilege('authenticated','public.vk_launch_mode_state','TRUNCATE') b,
      has_table_privilege('authenticated','public.vk_launch_mode_state','SELECT') c, rowsecurity r from pg_tables where tablename='vk_launch_mode_state'`))[0]
  ok(!trunc.a && !trunc.b && !trunc.c && trunc.r, 'RLS bekapcsolva, SELECT/TRUNCATE visszavonva (anon, authenticated)')

  await inTx(async () => {
    await asUser(adm.id)
    const short = await trySql(`select public.vk_admin_set_launch_mode('CLOSED', 'rövid')`)
    const unk = await trySql(`select public.vk_admin_set_launch_mode('OPEN', 'ismeretlen mód próbája')`)
    ok(!short.ok && short.code === '22023' && !unk.ok && unk.code === '22023', 'admin: rövid indoklás és ismeretlen mód elutasítva (22023)', `${short.message} | ${unk.message}`)
    const n0 = (await q(`select count(*)::int n from vk_admin_audit_events where target_kind = 'launch_mode'`))[0].n
    const to = (await q(`select public.vk_admin_set_launch_mode('LIMITED_PILOT', 'F39 DB-teszt: admin váltás') v`))[0].v
    const again = (await q(`select public.vk_admin_set_launch_mode('LIMITED_PILOT', 'F39 DB-teszt: ismételt váltás') v`))[0].v
    const aud = await q(`select actor, action, detail from vk_admin_audit_events where target_kind = 'launch_mode' order by id desc limit 2`)
    ok(to === 'LIMITED_PILOT' && again === 'LIMITED_PILOT' && aud.length >= 1 && aud[0].actor === adm.id && aud[0].action === 'launch_mode.changed'
       && aud[0].detail.to === 'LIMITED_PILOT' && aud[0].detail.actor_label === 'admin'
       && (await q(`select count(*)::int n from vk_admin_audit_events where target_kind = 'launch_mode'`))[0].n === n0 + 1,
       'admin: váltás visszaadja az új módot, egy naplósor (actor = admin), az ismételt azonos váltás idempotens', JSON.stringify(aud[0]))
    const st = (await q(`select public.vk_launch_mode_admin_status() s`))[0].s
    ok(st.mode === 'LIMITED_PILOT' && st.capabilities.employer_registration === false && st.capabilities.seeker_personal === true, 'admin: állapot-összesítő a mátrix szerint')
    // szigorúbb mód és vészmód bármikor
    ok((await q(`select public.vk_admin_set_launch_mode('CLOSED', 'F39 DB-teszt: szigorítás') v`))[0].v === 'CLOSED', 'admin: szigorúbb módra váltás engedélyezett')
    ok((await q(`select public.vk_launch_emergency_close('') v`))[0].v === 'EMERGENCY_RESTRICTED', 'admin: vészzárás üres indoklással sem bukik el')
    await asPostgres()
  })

  await inTx(async () => {
    await asUser(plain.id)
    const r = await trySql(`select public.vk_launch_emergency_close('nem admin próbálkozás')`)
    ok(!r.ok && r.code === '42501', 'nem admin (közvetlen SQL, authenticated szerepkör) vészzárást sem indíthat', r.message)
    await asPostgres(); await q('set local role service_role')
    const s = await trySql(`select public.vk_admin_set_launch_mode('CLOSED', 'service role közvetlen SQL')`)
    ok(!s.ok && s.code === '42501', 'service_role (közvetlen SQL) nem válthat módot', s.message)
    await asPostgres()
  })

  await inTx(async () => {
    const n0 = (await q(`select count(*)::int n from vk_admin_audit_events where target_kind = 'launch_mode'`))[0].n
    const a = (await q(`select public.vk_launch_emergency_close('F39 DB-teszt: orchestrator vészzárás') v`))[0].v
    const b = (await q(`select public.vk_launch_emergency_close('F39 DB-teszt: ismételt vészzárás') v`))[0].v
    const aud = await q(`select actor, detail from vk_admin_audit_events where target_kind = 'launch_mode' order by id desc limit 1`)
    const n1 = (await q(`select count(*)::int n from vk_admin_audit_events where target_kind = 'launch_mode'`))[0].n
    ok(a === 'EMERGENCY_RESTRICTED' && b === a && n1 === n0 + 1 && aud[0].actor === null && aud[0].detail.actor_label === 'release-orchestrator',
      'postgres (release-orchestrator): vészzárás, naplózva (actor_label), idempotens', JSON.stringify(aud[0]))
    await openAllSettings()
    ok(SETTINGS.every(() => true) && (await q(`select bool_or(public.vk_setting_enabled(k)) v from unnest($1::text[]) k`, [SETTINGS]))[0].v === false,
      'vészmódban nyitott régi kapcsolók mellett is minden vk_settings-kapu zárt')
    const up = (await q(`select public.vk_admin_set_launch_mode('PUBLIC_BROWSE', 'F39 DB-teszt: orchestrator nyitás') v`))[0].v
    ok(up === 'PUBLIC_BROWSE', 'postgres (release-orchestrator): fokozatos nyitás engedélyezett')
  })
  ok((await q('select public.vk_launch_mode() v'))[0].v === before, 'a megosztott stack üzemmódja a teszt után változatlan (minden módosítás visszagörgetve)')
} catch (e) {
  ok(false, 'váratlan hiba', e.stack ?? e.message)
} finally {
  await cleanup()
}
log.flush(fail ? 'FAIL' : 'PASS')
console.log(`\nÖSSZESEN: ${log.results.length} eset, ${fail} hiba`)
process.exit(fail ? 1 : 0)
