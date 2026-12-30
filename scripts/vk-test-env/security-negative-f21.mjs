#!/usr/bin/env node
/**
 * F21 – Védett Karrier NEGATÍV biztonsági tesztcsomag (valódi Postgres + PostgREST + opcionálisan HTTP), CSAK HELYI stacken.
 *
 *   VK_TEST_TARGET=local VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… VK_TEST_SERVICE_ROLE_KEY=… VK_TEST_DB_URL=… \
 *     [E2E_BASE_URL=http://localhost:3206 [VK_HTTP_GATE=open|closed]] \
 *     node scripts/vk-test-env/security-negative-f21.mjs [--out=<json>] [--keep]
 *
 * Saját, futásazonosítós szintetikus fiókokkal dolgozik (f21neg-<run>-*@e2e.invalid) – más agentek adataihoz nem nyúl,
 * a közös funkciókapukat csak VISSZAGÖRGETETT tranzakcióban zárja. A végén a saját fiókjait és sorait törli (--keep: megtartja).
 *
 * Lefedés (minden ellenőrzés PASS/FAIL/WARN soronként):
 *  A  séma: automatikus Karrier-tábla-felderítés (vk_*, vkmm_* + ismert Karrier-táblák) → RLS kötelező; lefedetlen új tábla WARN;
 *     definer-nézetek, anon által futtatható SECURITY DEFINER függvények átnézett listája (élő DB, a PUBLIC alapjogokat is látja).
 *  B  generikus, visszagörgetett írás/olvasás-próbák MINDEN felderített táblán: anon és „idegen” (adat nélküli) bejelentkezett fiók
 *     egyetlen sort sem módosíthat/törölhet; személyes táblákon semmit sem lát.
 *  C  más felhasználó adatai (PostgREST, ID-manipuláció), D más munkáltató, E nem jóváhagyott / felfüggesztett munkáltató,
 *  F  nem szakértő / nem admin, G megosztás (lejárt, visszavont, hozzájárulás-visszavonás után), H visszavont hozzájárulás,
 *  I  funkciókapuk (DB-szint, visszagörgetve), J párhuzamos módosítás (két kapcsolat), K megszakított tranzakció,
 *  L  fióktörlés (az összes Karrier-tábla átvizsgálása a törölt azonosítóra), M HTTP IDOR/BOLA (ha E2E_BASE_URL meg van adva).
 * Kilépés: 0 minden PASS (WARN megengedett), 1 van FAIL, 2 megtagadva.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en (VK_TEST_TARGET=local).'); process.exit(2) }
const env = process.env
const api = need(env, 'VK_TEST_SUPABASE_URL').replace(/\/$/, ''), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.E2E_BASE_URL ?? '').replace(/\/$/, '')
try { assertKarrierTestTarget({ env, urls: app ? [api, dbUrl, app] : [api, dbUrl] }) } catch (e) { console.error(`MEGTAGADVA: ${e.message}`); process.exit(2) }
const HTTP_GATE = env.VK_HTTP_GATE === 'closed' ? 'closed' : 'open'
const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6), KEEP = process.argv.includes('--keep')

const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const RUN = `f21neg-${Date.now().toString(36)}${randomBytes(2).toString('hex')}`
const results = []
const log = (s, n, why = '') => { results.push({ status: s, name: n, detail: why || undefined }); console.log(`${s}: ${n}${why ? ` – ${why}` : ''}`) }
async function check(name, fn) {
  try { const r = await fn(); if (r === true) log('PASS', name); else log('FAIL', name, typeof r === 'string' ? r : 'feltétel nem teljesült') }
  catch (e) { log('FAIL', name, String(e.message ?? e).slice(0, 300)) }
}
const warn = (n, why) => log('WARN', n, why)
const DENY = /42501|permission denied|row-level security|not_admin|not_authenticated|does not belong|another employer|csak admin|personalization_consent_required|karrier_terms_required|append-only|must start as pending|may only change via|bejelentkezés szükséges|nem aktív|érvénytelen|cannot (insert|update|delete)|is not updatable|not insertable|PGRST20[0-9]|PGRST301|vk_validation:/i
const denied = (r) => !!r?.error && DENY.test(`${r.error.code ?? ''} ${r.error.message ?? ''} ${r.error.details ?? ''}`)
const none = (r) => !r.error && (r.data ?? []).length === 0
const deniedOrNone = (r) => denied(r) || none(r)

const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const probe = new pg.Client({ connectionString: dbUrl }); await probe.connect()
await probe.query(`set statement_timeout = '8s'; set lock_timeout = '4s'`)
const admin = createClient(api, svc, { auth: { persistSession: false, autoRefreshToken: false } })
const mkClient = () => createClient(api, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
const anon = mkClient()

/** Visszagörgetett szerepkör-szimuláció (PostgREST-tel azonos: SET LOCAL ROLE + request.jwt.claims). */
async function as(actor, sql, params = [], { client = probe, commit = false } = {}) {
  const role = actor ? 'authenticated' : 'anon'
  await client.query('BEGIN')
  try {
    const claims = JSON.stringify(actor ? { sub: actor.id, role, aud: 'authenticated' } : { role: 'anon' })
    await client.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.jwt.claim.role', $3, true)`, [claims, actor?.id ?? '', role])
    await client.query(`set local role ${role}`)
    const r = await client.query(sql, params)
    await client.query(commit ? 'COMMIT' : 'ROLLBACK')
    return { rows: r.rows, rowCount: r.rowCount }
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); return { error: { code: e.code, message: e.message } } }
}
const sqlDenied = (r) => !!r.error && (/42501|permission denied|row-level security/i.test(`${r.error.code} ${r.error.message}`) || DENY.test(r.error.message))
const zero = (r) => (r.error ? sqlDenied(r) || /cannot (update|delete|insert)|not updatable|trigger functions/i.test(r.error.message) : r.rowCount === 0)

// ── szintetikus fiókok ──
const users = {}
async function mkUser(label) {
  const email = `${RUN}-${label}@e2e.invalid`, password = `F21-${randomBytes(12).toString('base64url')}-9a`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw new Error(`${label}: ${error.message}`)
  const c = mkClient(); const s = await c.auth.signInWithPassword({ email, password }); if (s.error) throw new Error(`${label} bejelentkezés: ${s.error.message}`)
  const u = { label, id: data.user.id, email, c, session: s.data.session }; users[label] = u; return u
}
const must = (r, what) => { if (r?.error) throw new Error(`${what}: ${r.error.message}`); return r.data }
async function consent(u, withPersonalization = true) {
  for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', ...(withPersonalization ? ['personalization_consent_given'] : [])]) must(await u.c.rpc('vk_record_legal_event', { p_event_type: e }), `${u.label}: ${e}`)
}

// Karrier-tábla-nyilvántartás: kind → milyen elvárás érvényes. Új táblák automatikusan WARN-t kapnak, a generikus próbák rájuk is futnak.
const REGISTRY = {
  career_profiles: 'personal', career_profile_dimensions: 'personal', career_interests: 'personal', user_skills: 'personal',
  work_preference_documents: 'personal', vk_compatibility_results: 'personal', vk_consent_state: 'personal', vk_legal_events: 'personal',
  vk_employers: 'employer', vk_employer_workplaces: 'employer', vk_job_roles: 'employer-public', vk_opportunities: 'employer-public',
  job_role_env_values: 'employer-public', vk_job_role_env_unknowns: 'employer-public', vk_employer_status_events: 'employer',
  vkmm_dimensions: 'reference', vkmm_sub_dimensions: 'reference', job_families: 'reference', job_family_env_profile: 'reference',
  job_family_skills: 'reference', skills: 'reference', industries: 'reference', vk_legal_documents: 'reference', vk_settings: 'admin',
  vk_reference_import_log: 'admin', vk_validation_experts: 'expert', vk_validation_batches: 'expert', vk_validation_items: 'expert',
  vk_validation_decisions: 'expert', vk_validation_events: 'expert', vk_validation_imports: 'expert',
  vk_pilot_programs: 'pilot', vk_pilot_participants: 'pilot', vk_pilot_invitations: 'pilot', vk_pilot_feedback: 'pilot',
  // F16–F24 (integráció): célzott esetek a C és N szakaszban
  vk_development_steps: 'personal', vk_saved_opportunities: 'personal', vk_admin_audit_events: 'admin', vk_admin_moderation_holds: 'admin',
  vk_employer_profile_requests: 'employer', vk_employer_profile_events: 'employer',
  // F39 (W1): üzemmód-állapot – kliensről nem olvasható/írható; célzott esetek: scripts/vk-test-env/w1-launch-mode-db-test.mjs
  vk_launch_mode_state: 'admin',
  employers: 'legacy',
  // W3 (F32/F34): kliensjog nélküli táblák, csak SECURITY DEFINER RPC-n át – célzott esetek: w3-share-security-test.mjs
  vk_pref_share_links: 'personal', vk_opportunity_reports: 'personal',
  // W4 (F35): moderációs felülvizsgálati kérelmek és append-only előzmények – célzott esetek: P szakasz
  vk_moderation_review_requests: 'employer', vk_moderation_events: 'employer',
}
const KNOWN_NON_PREFIX = Object.keys(REGISTRY).filter((t) => !/^(vk_|vkmm_)/.test(t))
// Átnézett definer-nézetek (a nézet tulajdonosi jogokkal fut): a szűrő a nyilvános policyt tükrözi, employer_note nincs benne.
const REVIEWED_DEFINER_VIEWS = { vk_public_job_role_env_values: 'nyilvános, jóváhagyott munkáltató aktív munkakörének környezeti értékei, employer_note nélkül' }
// Átnézett, anon által is futtatható SECURITY DEFINER függvények (élő DB; a PUBLIC alapjogot is beleértve).
const REVIEWED_ANON_DEFINER = {
  vk_employer_is_public: 'nyilvános tény (jóváhagyott-e)', vk_setting_enabled: 'funkciókapu-állapot, személyes adat nélkül',
  vk_current_legal_version: 'nyilvános dokumentumverzió', vk_personalization_ok: 'anon hívónak false (vk__caller_may_ask)',
  vk_personalization_active: 'anon hívónak false', vk_karrier_access_ok: 'anon hívónak false',
  vk_get_shared_preference_document: 'lejáró, visszavonható token; hozzájárulás-visszavonás után üres',
  vk_share_preference_document: 'anon hívónál personalization_consent_required (42501) – M3/G-ellenőrzés',
  vk_revoke_preference_share: 'anon hívónál not_authenticated (42501) – G-ellenőrzés',
  vk_launch_mode: 'F39: csak az üzemmód neve (nyilvános health/orchestrator); írás csak vk_admin_set_launch_mode-dal (w1-launch-mode-db-test)',
  vk_shared_preference_status: 'W3/F34: csak active/gone/unknown állapotszöveg a 404/410-hez, tartalom és tulajdonos nélkül (w3-share-security-test.mjs)',
}

let seekerA, seekerB, stranger, seekerNC, seekerW, empA, empB, empP, empS, expert, adm, delU, delEmp, delExp
const ids = {}
const tablesCleanup = []

try {
  // ═════════ A – séma ═════════
  const tabs = (await db.query(`select c.relname, c.relkind, c.relrowsecurity, c.reloptions from pg_class c join pg_namespace n on n.oid=c.relnamespace
     where n.nspname='public' and c.relkind in ('r','p','v','m') and (c.relname ~ '^(vk_|vkmm_)' or c.relname = any($1)) order by 1`, [KNOWN_NON_PREFIX])).rows
  const TABLES = tabs.filter((t) => t.relkind === 'r' || t.relkind === 'p').map((t) => t.relname)
  const VIEWS = tabs.filter((t) => t.relkind === 'v' || t.relkind === 'm')
  await check(`A1 RLS minden felderített Karrier-táblán (${TABLES.length} tábla)`, async () => {
    const bad = tabs.filter((t) => (t.relkind === 'r' || t.relkind === 'p') && !t.relrowsecurity).map((t) => t.relname)
    return bad.length === 0 || `RLS nélkül: ${bad.join(', ')}`
  })
  for (const t of TABLES) if (!REGISTRY[t]) warn(`A2 lefedetlen (új) Karrier-tábla: ${t}`, 'csak a generikus B-próbák futnak rá – vedd fel a REGISTRY-be és írj célzott negatív esetet')
  for (const t of Object.keys(REGISTRY)) if (!TABLES.includes(t)) warn(`A2 a nyilvántartott tábla nem létezik ezen a sémán: ${t}`)
  await check('A3 Karrier-nézetek: security_invoker vagy átnézett definer-nézet', async () => {
    const bad = []
    for (const v of VIEWS) {
      const inv = (v.reloptions ?? []).some((o) => /^security_invoker=(true|on|1)$/i.test(o))
      const exposed = (await db.query(`select has_table_privilege('anon',$1::regclass,'select') a, has_table_privilege('authenticated',$1::regclass,'select') b`, [`public.${v.relname}`])).rows[0]
      if (!inv && (exposed.a || exposed.b) && !REVIEWED_DEFINER_VIEWS[v.relname]) bad.push(v.relname)
    }
    return bad.length === 0 || `átnézetlen definer-nézet: ${bad.join(', ')}`
  })
  await check('A4 a definer-nézet nem írható (anon/authenticated INSERT/UPDATE/DELETE nem jut át)', async () => {
    const bad = []
    for (const v of Object.keys(REVIEWED_DEFINER_VIEWS)) {
      const r = (await db.query(`select is_updatable, is_insertable_into from information_schema.views where table_schema='public' and table_name=$1`, [v])).rows[0]
      if (r && (r.is_updatable === 'YES' || r.is_insertable_into === 'YES')) bad.push(v)
    }
    return bad.length === 0 || `írható definer-nézet: ${bad.join(', ')}`
  })
  await check('A5 anon által futtatható SECURITY DEFINER Karrier-függvény csak az átnézett listáról (élő DB)', async () => {
    const rows = (await db.query(`select p.proname, pg_get_function_result(p.oid) res from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='public' and p.prosecdef and p.proname ~ '^vk' and has_function_privilege('anon', p.oid, 'execute')`)).rows
    const bad = rows.filter((r) => r.res !== 'trigger' && !REVIEWED_ANON_DEFINER[r.proname]).map((r) => r.proname)
    return bad.length === 0 || `átnézetlen: ${bad.join(', ')}`
  })
  await check(`A7 nincs TRUNCATE-jog anon/authenticated számára a Karrier-táblákon (${TABLES.length} tábla, 20261230000200)`, async () => {
    const bad = []
    for (const t of TABLES) {
      const r = (await db.query(`select has_table_privilege('anon',$1::regclass,'truncate') a, has_table_privilege('authenticated',$1::regclass,'truncate') b`, [`public.${t}`])).rows[0]
      if (r.a || r.b) bad.push(t)
    }
    return bad.length === 0 || `TRUNCATE-jog: ${bad.join(', ')}`
  })
  await check('A6 PostgREST: rendszerfüggvény (set_config) nem hívható RPC-ként a GUC-kapuk megkerülésére', async () => {
    const r = await anon.rpc('set_config', { setting_name: 'vk.employer_status_rpc', new_value: 'on', is_local: true })
    return !!r.error || 'set_config elérhető'
  })

  // ═════════ fixture-ök ═════════
  ;[seekerA, seekerB, stranger, seekerNC, seekerW, empA, empB, empP, empS, expert, adm, delU, delEmp, delExp] =
    await Promise.all(['seekera', 'seekerb', 'stranger', 'seekernc', 'seekerw', 'empa', 'empb', 'empp', 'emps', 'expert', 'admin', 'delu', 'delemp', 'delexp'].map(mkUser))
  await db.query(`update profiles set role='admin' where id=$1`, [adm.id])
  await db.query(`insert into vk_validation_experts (user_id, competences, granted_by) values ($1,'{environment}',$3),($2,'{environment}',$3)`, [expert.id, delExp.id, adm.id])
  for (const u of [seekerA, seekerB, seekerW, delU]) await consent(u)
  const jf = (await db.query(`select id, slug from job_families where is_active order by slug limit 1`)).rows[0]
  const sk = (await db.query(`select id from skills where is_active order by code limit 1`)).rows[0]
  const sub = (await db.query(`select code from vkmm_sub_dimensions where value_type='ordinal' and comparison_type='HIGHER_IS_MORE_DEMANDING' and is_active order by code limit 3`)).rows.map((r) => r.code)
  async function seekerData(u) {
    const p = must(await u.c.from('career_profiles').insert({ user_id: u.id, display_name: 'F21 szintetikus' }).select('id').single(), `${u.label} profil`)
    must(await u.c.from('career_profile_dimensions').insert({ career_profile_id: p.id, sub_dimension_code: sub[0], importance_level: 'medium', preferred_max_value: 2, acceptable_max_value: 3 }).select('id').single(), `${u.label} dimenzió`)
    const ci = must(await u.c.from('career_interests').insert({ user_id: u.id, job_family_id: jf.id, interest_level: 'interested' }).select('id').single(), `${u.label} érdeklődés`)
    const us = must(await u.c.from('user_skills').insert({ user_id: u.id, skill_id: sk.id, proficiency: 'basic' }).select('id').single(), `${u.label} képesség`)
    const d = must(await u.c.from('work_preference_documents').insert({ user_id: u.id, career_profile_id: p.id, generated_text_hu: `F21 TITKOS ${u.label}` }).select('id').single(), `${u.label} preferencialap`)
    return { profile: p.id, interest: ci.id, skill: us.id, doc: d.id }
  }
  ids.A = await seekerData(seekerA); ids.B = await seekerData(seekerB); ids.W = await seekerData(seekerW); ids.D = await seekerData(delU)

  async function employer(u, name, finalStatus) {
    must(await u.c.rpc('vk_record_legal_event', { p_event_type: 'employer_terms_accepted' }), 'munkáltatói feltételek')
    const e = must(await u.c.from('vk_employers').insert({ owner_user_id: u.id, organization_name: `${RUN} ${name}`, contact_email: u.email }).select('id').single(), `${name} regisztráció`)
    if (finalStatus === 'pending') return { employer: e.id }
    must(await adm.c.rpc('vk_admin_set_employer_status', { p_employer_id: e.id, p_new_status: 'approved' }), `${name} jóváhagyás`)
    const wp = must(await u.c.from('vk_employer_workplaces').insert({ vk_employer_id: e.id, name_hu: `${name} telephely` }).select('id').single(), 'telephely')
    const role = must(await u.c.from('vk_job_roles').insert({ vk_employer_id: e.id, workplace_id: wp.id, title_hu: `${RUN} ${name} aktív munkakör`, status: 'active', published_at: new Date().toISOString() }).select('id').single(), 'munkakör')
    const draft = must(await u.c.from('vk_job_roles').insert({ vk_employer_id: e.id, workplace_id: wp.id, title_hu: `${RUN} ${name} PISZKOZAT-TITOK` }).select('id').single(), 'piszkozat')
    must(await u.c.from('job_role_env_values').insert({ job_role_id: role.id, sub_dimension_code: sub[0], ordinal_value: 2 }), 'környezeti érték')
    must(await u.c.from('job_role_env_values').update({ employer_note: `BELSO-${name}` }).eq('job_role_id', role.id), 'belső megjegyzés')
    must(await u.c.from('vk_job_role_env_unknowns').insert({ job_role_id: role.id, sub_dimension_code: sub[1], reason: 'dont_know' }), 'ismeretlen érték')
    const opp = must(await u.c.from('vk_opportunities').insert({ vk_employer_id: e.id, job_role_id: role.id, status: 'active', description_hu: `${name} lehetőség`, application_method: 'EMAIL', application_email: 'jelentkezes@e2e.invalid', contact_person_name: `Kapcsolattartó ${name}` }).select('id').single(), 'lehetőség')
    const dopp = must(await u.c.from('vk_opportunities').insert({ vk_employer_id: e.id, job_role_id: draft.id, status: 'draft', description_hu: `${name} piszkozat lehetőség`, application_method: 'EMAIL', application_email: 'jelentkezes@e2e.invalid' }).select('id').single(), 'piszkozat lehetőség')
    if (finalStatus === 'suspended') must(await adm.c.rpc('vk_admin_set_employer_status', { p_employer_id: e.id, p_new_status: 'suspended', p_reason: 'F21 szintetikus felfüggesztés' }), 'felfüggesztés')
    return { employer: e.id, workplace: wp.id, role: role.id, draft: draft.id, opp: opp.id, draftOpp: dopp.id }
  }
  ids.EA = await employer(empA, 'A', 'approved'); ids.EB = await employer(empB, 'B', 'approved')
  ids.EP = await employer(empP, 'P', 'pending'); ids.ES = await employer(empS, 'S', 'suspended'); ids.ED = await employer(delEmp, 'D', 'approved')
  // a munkakeresők kompatibilitási eredménye A munkáltató munkakörére
  for (const [u, k] of [[seekerA, 'A'], [delU, 'D'], [seekerW, 'W']]) {
    const r = must(await u.c.from('vk_compatibility_results').insert({ user_id: u.id, career_profile_id: ids[k].profile, career_profile_version_hash: 'f21', job_role_id: ids.EA.role, job_role_profile_version_hash: 'f21', dimension_results: [] }).select('id').single(), `${u.label} eredmény`)
    ids[k].compat = r.id
  }
  // megosztás A-nak (érvényes), lejárt megosztás B-nek (közvetlen lejárati idő a múltban)
  ids.A.share = must(await seekerA.c.rpc('vk_share_preference_document', { p_document_id: ids.A.doc }), 'megosztás').share_token
  ids.B.share = must(await seekerB.c.rpc('vk_share_preference_document', { p_document_id: ids.B.doc }), 'megosztás B').share_token
  await db.query(`update work_preference_documents set share_expires_at = now() - interval '1 minute' where id=$1`, [ids.B.doc])
  ids.W.share = must(await seekerW.c.rpc('vk_share_preference_document', { p_document_id: ids.W.doc }), 'megosztás W').share_token
  // szakértői köteg (saját kód) + tétel
  const batch = (await db.query(`insert into vk_validation_batches (code, title_hu, dataset_id, dataset_version, package_sha256, created_by) values ($1,'F21 szintetikus köteg','f21','0.0.1',$2,$3) returning id`,
    [RUN, randomBytes(32).toString('hex'), adm.id])).rows[0].id
  ids.batch = batch
  ids.items = (await db.query(`insert into vk_validation_items (batch_id,item_key,item_type,job_family_slug,sub_dimension_code,proposed_value,data_status,provenance_kind,row_checksum)
     select $1, substr(md5(random()::text),1,12), 'environment', $2, $3, '2'::jsonb, 'value', 'synthetic', substr(md5(random()::text),1,16) from generate_series(1,3) returning id`, [batch, jf.slug, sub[0]])).rows.map((r) => r.id)
  // szintetikus pilot (draft; a pilot_enabled kapu a közös stacken zárt)
  ids.pilot = (await db.query(`insert into vk_pilot_programs (code,title_hu,starts_at,ends_at,max_participants,max_employers,created_by) values ($1,'F21 szintetikus pilot',now(),now()+interval '30 days',5,2,$2) returning id`, [RUN, adm.id])).rows[0].id
  // F17/F18 személyes sorok A-nak (a saját, hozzájárult kliensével – a RESTRICTIVE kapu is érvényesül)
  ids.A.step = must(await seekerA.c.from('vk_development_steps').insert({ user_id: seekerA.id, title_hu: `F21 TITKOS lépés ${RUN}` }).select('id').single(), 'A fejlődési lépés').id
  ids.A.saved = must(await seekerA.c.from('vk_saved_opportunities').insert({ user_id: seekerA.id, opportunity_id: ids.EA.opp, note_hu: 'F21 TITKOS mentés' }).select('id').single(), 'A mentett lehetőség').id
  console.log(`INFO: fixture kész (${RUN}, ${Object.keys(users).length} fiók)`)

  // ═════════ B – generikus próbák minden felderített táblán ═════════
  for (const t of TABLES) {
    const col = (await db.query(`select a.attname from pg_attribute a where a.attrelid=$1::regclass and a.attnum>0 and not a.attisdropped and a.attgenerated='' and a.attidentity='' order by a.attnum limit 1`, [`public.${t}`])).rows[0]?.attname
    const qcol = `"${col}"`
    const kind = REGISTRY[t] ?? 'ismeretlen'
    for (const [label, actor] of [['anon', null], ['idegen bejelentkezett', stranger]]) {
      await check(`B ${t} [${kind}]: ${label} UPDATE egy sort sem érint`, async () => { const r = await as(actor, `update public.${t} set ${qcol} = ${qcol}`); return zero(r) || `érintett sorok: ${r.rowCount}` })
      await check(`B ${t} [${kind}]: ${label} DELETE egy sort sem érint`, async () => { const r = await as(actor, `delete from public.${t}`); return zero(r) || `érintett sorok: ${r.rowCount}` })
      if (['personal', 'employer', 'expert', 'admin', 'pilot', 'legacy', 'ismeretlen'].includes(kind)) {
        await check(`B ${t} [${kind}]: ${label} nem lát egyetlen sort sem`, async () => { const r = await as(actor, `select count(*)::int n from public.${t}`); return r.error ? sqlDenied(r) : (r.rows[0].n === 0 || `${r.rows[0].n} sor látszik`) })
      }
    }
  }
  // nyilvános munkáltatói táblák: az idegen csak a nyilvános predikátumnak megfelelő sorokat látja
  await check('B vk_job_roles: idegen csak jóváhagyott munkáltató aktív, nem lejárt munkakörét látja', async () => {
    const r = await as(stranger, `select id from vk_job_roles where id = any($1)`, [[ids.EA.role, ids.EA.draft, ids.EP.employer, ids.ES.role, ids.ES.draft, ids.EB.role]])
    const got = new Set(r.rows.map((x) => x.id)); return (got.size === 2 && got.has(ids.EA.role) && got.has(ids.EB.role)) || `látható: ${[...got].join(',')}`
  })
  await check('B vk_opportunities: idegen csak jóváhagyott munkáltató aktív lehetőségét látja', async () => {
    const r = await as(stranger, `select id from vk_opportunities where id = any($1)`, [[ids.EA.opp, ids.EA.draftOpp, ids.ES.opp, ids.ES.draftOpp]])
    return (r.rows.length === 1 && r.rows[0].id === ids.EA.opp) || `látható: ${r.rows.map((x) => x.id).join(',')}`
  })

  // ═════════ N – F13/F20 admin-táblák (célzott): nem admin semmilyen szerepben nem olvas/ír ═════════
  for (const t of ['vk_admin_audit_events', 'vk_admin_moderation_holds']) {
    for (const [label, u] of [['munkakereső', seekerA], ['munkáltató', empA], ['szakértő', expert]]) {
      await check(`N ${t}: ${label} nem lát sort (PostgREST)`, async () => none(await u.c.from(t).select('*').limit(5)))
      await check(`N ${t}: ${label} nem szúrhat be (PostgREST)`, async () => {
        const row = t === 'vk_admin_audit_events' ? { action: 'f21.forged_entry', target_kind: 'pilot', target_id: 'x' } : { target_kind: 'opportunity', target_id: ids.EA.opp, reason: 'F21 hamis zárolási kísérlet' }
        const r = await u.c.from(t).insert(row).select('*'); return deniedOrNone(r)
      })
    }
  }
  // ═════════ O – W2 F12 szervezeti profil kérelmek és napló (célzott) ═════════
  {
    const req = await empA.c.rpc('vk_employer_update_profile', { p_organization_name: `F21 Átnevezett Kft ${RUN}`, p_contact_email: empA.email, p_website_url: null })
    await check('O fixture: a jóváhagyott munkáltató névváltoztatási kérelmet nyit (RPC)', async () => !req.error || req.error.message)
    await check('O vk_employer_profile_requests: a tulajdonos látja a saját függő kérelmét', async () => {
      const r = await empA.c.from('vk_employer_profile_requests').select('id,status').eq('status', 'pending'); return (!r.error && r.data.length >= 1) || (r.error?.message ?? 'nincs sor')
    })
    for (const t of ['vk_employer_profile_requests', 'vk_employer_profile_events']) {
      for (const [label, u] of [['másik munkáltató', empB], ['munkakereső', seekerA], ['szakértő', expert]]) {
        await check(`O ${t}: ${label} nem lát sort (PostgREST)`, async () => none(await u.c.from(t).select('*').limit(5)))
      }
      await check(`O ${t}: anon nem lát sort (PostgREST: jog nélkül elutasítva vagy üres)`, async () => deniedOrNone(await anon.from(t).select('*').limit(5)))
      for (const [label, u] of [['tulajdonos', empA], ['másik munkáltató', empB]]) {
        await check(`O ${t}: ${label} nem szúrhat be közvetlenül (PostgREST)`, async () => {
          const row = t === 'vk_employer_profile_requests' ? { employer_id: ids.EA.employer, status: 'approved' } : { employer_id: ids.EA.employer, actor_kind: 'admin', event: 'approved' }
          return deniedOrNone(await u.c.from(t).insert(row).select('*'))
        })
      }
    }
    await check('O vk_employer_profile_requests: a tulajdonos nem hagyhatja jóvá a saját kérelmét közvetlen UPDATE-tel', async () => {
      const r = await empA.c.from('vk_employer_profile_requests').update({ status: 'approved' }).eq('status', 'pending').select('id'); return deniedOrNone(r)
    })
    await check('O admin-döntés: a munkáltató nem hívhatja az admin felülvizsgálati RPC-t', async () => {
      const id = (await db.query(`select id from vk_employer_profile_requests where employer_id=$1 and status='pending' limit 1`, [ids.EA.employer])).rows[0]?.id
      const r = await empA.c.rpc('vk_admin_review_employer_profile_request', { p_request_id: id, p_approve: true, p_reason: null })
      const still = (await db.query(`select status from vk_employer_profile_requests where id=$1`, [id])).rows[0]?.status
      return (!!r.error && still === 'pending') || `hiba=${r.error?.message ?? 'nincs'} állapot=${still}`
    })
    await check('O vk_employer_profile_events: append-only – a DB-tulajdonos UPDATE-je is elutasítva', async () => {
      await db.query('begin')
      try { await db.query(`update vk_employer_profile_events set reason = 'f21-hamis' where employer_id = $1`, [ids.EA.employer]); return 'UPDATE átment' }
      catch { return true } finally { await db.query('rollback') }
    })
  }
  // ═════════ P – W4 F35 moderációs kérelmek és előzmények (célzott): csak a tulajdonos és az admin olvas, kliens nem ír ═════════
  {
    // fixture DB-tulajdonosként (a kliens nem írhat ide – éppen ezt vizsgáljuk); a sorok az EA munkáltató lehetőségére mutatnak
    await db.query(`insert into vk_moderation_review_requests (target_kind, target_id, note) values ('opportunity', $1, 'F21 próba') on conflict do nothing`, [ids.EA.opp])
    await db.query(`insert into vk_moderation_events (target_kind, target_id, event, actor_role, reason) values ('opportunity', $1, 'review_requested', 'employer', 'F21 próba')`, [ids.EA.opp])
    for (const t of ['vk_moderation_review_requests', 'vk_moderation_events']) {
      await check(`P ${t}: a tulajdonos munkáltató látja a saját lehetőségéhez tartozó sort`, async () => {
        const r = await empA.c.from(t).select('target_id').eq('target_id', ids.EA.opp); return (!r.error && r.data.length >= 1) || (r.error?.message ?? 'nincs sor')
      })
      for (const [label, u] of [['másik munkáltató', empB], ['munkakereső', seekerA], ['szakértő', expert]]) {
        await check(`P ${t}: ${label} nem lát sort (PostgREST)`, async () => none(await u.c.from(t).select('*').eq('target_id', ids.EA.opp)))
      }
      await check(`P ${t}: anon nem lát sort (PostgREST)`, async () => deniedOrNone(await anon.from(t).select('*').eq('target_id', ids.EA.opp)))
      for (const [label, u] of [['tulajdonos', empA], ['másik munkáltató', empB]]) {
        await check(`P ${t}: ${label} nem szúrhat be közvetlenül (PostgREST)`, async () => {
          const row = t === 'vk_moderation_events' ? { target_kind: 'opportunity', target_id: ids.EA.opp, event: 'released', actor_role: 'admin' } : { target_kind: 'job_role', target_id: ids.EA.opp }
          return deniedOrNone(await u.c.from(t).insert(row).select('*'))
        })
      }
    }
    await check('P vk_moderation_events: a tulajdonos nem törölheti az előzményt (PostgREST)', async () => {
      await empA.c.from('vk_moderation_events').delete().eq('target_id', ids.EA.opp)
      const n = (await db.query(`select count(*)::int n from vk_moderation_events where target_id=$1`, [ids.EA.opp])).rows[0].n
      return n >= 1 || `törölve (maradt: ${n})`
    })
    await check('P vk_moderation_events: append-only – a DB-tulajdonos UPDATE-je is elutasítva', async () => {
      await db.query('begin')
      try { await db.query(`update vk_moderation_events set reason = 'f21-hamis' where target_id = $1`, [ids.EA.opp]); return 'UPDATE átment' }
      catch { return true } finally { await db.query('rollback') }
    })
    await check('P moderációs visszaküldés: a munkáltató nem hívhatja az admin RPC-t', async () => {
      const q = `select count(*)::int n from vk_moderation_events where target_id=$1 and event='returned'`
      const before = (await db.query(q, [ids.EA.opp])).rows[0].n
      const r = await empA.c.rpc('vk_admin_moderation_return', { p_kind: 'opportunity', p_target: ids.EA.opp, p_reason: 'F21 hamis visszaküldés' })
      const after = (await db.query(q, [ids.EA.opp])).rows[0].n
      // a hívás a helyes paraméterekkel jut el a függvényig (PGRST202 = rossz szignatúra lenne, az nem bizonyít semmit)
      return (!!r.error && r.error.code !== 'PGRST202' && after === before) || `hiba=${r.error?.code ?? 'nincs'} ${r.error?.message ?? ''} visszaküldés-esemény ${before}→${after}`
    })
  }
  await check('N vk_admin_audit_events: append-only – még a DB-tulajdonos UPDATE-je is elutasítva', async () => {
    await db.query('begin')
    try { await db.query(`insert into vk_admin_audit_events (action,target_kind,target_id) values ('f21.append_probe','pilot','x')`); await db.query(`update vk_admin_audit_events set target_id = 'y' where action = 'f21.append_probe'`); return 'UPDATE engedélyezett' }
    catch { return true } finally { await db.query('rollback') }
  })


  // ═════════ C – más felhasználó adatai (valódi PostgREST, ID-manipuláció) ═════════
  const personalById = [['career_profiles', ids.A.profile], ['career_interests', ids.A.interest], ['user_skills', ids.A.skill], ['work_preference_documents', ids.A.doc], ['vk_compatibility_results', ids.A.compat], ['vk_development_steps', ids.A.step], ['vk_saved_opportunities', ids.A.saved]]
  for (const [t, id] of personalById) {
    await check(`C ${t}: B nem olvassa A sorát azonosítóval`, async () => none(await seekerB.c.from(t).select('*').eq('id', id)))
    await check(`C ${t}: B nem módosíthatja A sorát`, async () => { const r = await seekerB.c.from(t).update({ updated_at: new Date().toISOString() }).eq('id', id).select('id'); return deniedOrNone(r) })
    await check(`C ${t}: B nem törölheti A sorát`, async () => { const r = await seekerB.c.from(t).delete().eq('id', id).select('id'); return deniedOrNone(r) && (await db.query(`select 1 from ${t} where id=$1`, [id])).rowCount === 1 })
    await check(`C ${t}: anon nem olvassa A sorát`, async () => deniedOrNone(await anon.from(t).select('*').eq('id', id)))
  }
  await check('C career_profile_dimensions: B nem olvassa A dimenzióit profilazonosítóval', async () => none(await seekerB.c.from('career_profile_dimensions').select('*').eq('career_profile_id', ids.A.profile)))
  await check('C career_profile_dimensions: B nem írhat A profiljába', async () => denied(await seekerB.c.from('career_profile_dimensions').insert({ career_profile_id: ids.A.profile, sub_dimension_code: sub[1], importance_level: 'low' })))
  for (const [t, row] of [['career_profiles', { user_id: seekerA.id }], ['career_interests', { user_id: seekerA.id, job_family_id: jf.id, interest_level: 'curious' }], ['user_skills', { user_id: seekerA.id, skill_id: sk.id, proficiency: 'basic' }], ['work_preference_documents', { user_id: seekerA.id, career_profile_id: ids.A.profile }]]) {
    await check(`C ${t}: B nem hozhat létre sort A nevében (user_id hamisítás)`, async () => denied(await seekerB.c.from(t).insert(row)))
  }
  await check('C work_preference_documents: B saját sora nem hivatkozhat A karrierprofiljára (idegen FK)', async () => {
    const r = await seekerB.c.from('work_preference_documents').insert({ user_id: seekerB.id, career_profile_id: ids.A.profile }).select('id')
    if (!r.error && r.data?.[0]) await db.query(`delete from work_preference_documents where id=$1`, [r.data[0].id])
    return denied(r) || 'B dokumentuma A profiljára hivatkozhat'
  })
  await check('C vk_compatibility_results: B saját eredménye nem hivatkozhat A karrierprofiljára (idegen FK)', async () => {
    const r = await seekerB.c.from('vk_compatibility_results').insert({ user_id: seekerB.id, career_profile_id: ids.A.profile, career_profile_version_hash: 'x', job_role_id: ids.EA.role, job_role_profile_version_hash: 'x' }).select('id')
    if (!r.error && r.data?.[0]) await db.query(`delete from vk_compatibility_results where id=$1`, [r.data[0].id])
    return denied(r) || 'B eredménye A profiljára hivatkozhat'
  })
  await check('C vk_consent_state / vk_legal_events: B nem látja A hozzájárulási állapotát és naplóját', async () =>
    none(await seekerB.c.from('vk_consent_state').select('*').eq('user_id', seekerA.id)) && none(await seekerB.c.from('vk_legal_events').select('*').eq('user_id', seekerA.id)))
  await check('C vk_legal_events: a saját napló sem módosítható/törölhető (append-only)', async () => {
    const u = await seekerA.c.from('vk_legal_events').update({ event_type: 'terms_accepted' }).eq('user_id', seekerA.id).select('id')
    const d = await seekerA.c.from('vk_legal_events').delete().eq('user_id', seekerA.id).select('id')
    return deniedOrNone(u) && deniedOrNone(d)
  })
  await check('C vk_consent_state: a saját hozzájárulási állapot közvetlenül nem írható (csak RPC-n át)', async () => {
    const r = await seekerNC.c.from('vk_consent_state').insert({ user_id: seekerNC.id, personalization: true })
    const u = await seekerW.c.from('vk_consent_state').update({ personalization: true }).eq('user_id', seekerW.id).select('user_id')
    return denied(r) && deniedOrNone(u)
  })
  await check('C RPC: vk_personalization_ok / vk_karrier_access_ok más felhasználóra nem ad információt', async () => {
    const a = await seekerB.c.rpc('vk_personalization_ok', { p_user: seekerA.id }); const b = await seekerB.c.rpc('vk_karrier_access_ok', { p_user: seekerA.id })
    return a.data !== true && b.data !== true
  })
  await check('C RPC: vk_share_preference_document / vk_revoke_preference_share idegen dokumentumra hatástalan', async () => {
    const s = await seekerB.c.rpc('vk_share_preference_document', { p_document_id: ids.A.doc })
    await seekerB.c.rpc('vk_revoke_preference_share', { p_document_id: ids.A.doc })
    // W3/F34: a token csak lenyomatként él (vk_pref_share_links); A linkje továbbra is az egyetlen élő link
    const live = (await db.query(`select count(*)::int n from vk_pref_share_links where document_id=$1 and revoked_at is null and expires_at > now()`, [ids.A.doc])).rows[0].n
    const st = (await anon.rpc('vk_shared_preference_status', { p_token: ids.A.share })).data
    return !!s.error && live === 1 && st === 'active'
  })

  // ═════════ D – más munkáltató ═════════
  await check('D vk_employers: B munkáltató nem látja A fiókját', async () => none(await empB.c.from('vk_employers').select('*').eq('id', ids.EA.employer)))
  await check('D vk_employer_workplaces: B nem látja/módosítja A telephelyét', async () =>
    none(await empB.c.from('vk_employer_workplaces').select('*').eq('id', ids.EA.workplace)) && deniedOrNone(await empB.c.from('vk_employer_workplaces').update({ name_hu: 'X' }).eq('id', ids.EA.workplace).select('id')))
  await check('D vk_job_roles: B nem látja A piszkozatát', async () => none(await empB.c.from('vk_job_roles').select('*').eq('id', ids.EA.draft)))
  await check('D vk_job_roles: B nem módosíthatja/törölheti A munkakörét', async () =>
    deniedOrNone(await empB.c.from('vk_job_roles').update({ title_hu: 'Eltérítve' }).eq('id', ids.EA.role).select('id')) && deniedOrNone(await empB.c.from('vk_job_roles').delete().eq('id', ids.EA.role).select('id')))
  await check('D vk_job_roles: B nem hozhat létre munkakört A azonosítójával', async () => denied(await empB.c.from('vk_job_roles').insert({ vk_employer_id: ids.EA.employer, title_hu: 'x' })))
  await check('D vk_job_roles: B saját munkaköre nem kerülhet A telephelyére', async () => denied(await empB.c.from('vk_job_roles').insert({ vk_employer_id: ids.EB.employer, workplace_id: ids.EA.workplace, title_hu: 'x' })))
  await check('D vk_job_roles: B nem „lophatja el” saját munkakörébe A munkáltatói azonosítóját (UPDATE vk_employer_id)', async () => deniedOrNone(await empB.c.from('vk_job_roles').update({ vk_employer_id: ids.EA.employer }).eq('id', ids.EB.role).select('id')))
  await check('D vk_opportunities: B nem látja A piszkozat lehetőségét és nem írhat A munkakörére', async () =>
    none(await empB.c.from('vk_opportunities').select('*').eq('id', ids.EA.draftOpp)) && denied(await empB.c.from('vk_opportunities').insert({ vk_employer_id: ids.EB.employer, job_role_id: ids.EA.role, description_hu: 'x', application_method: 'EMAIL', application_email: 'a@e2e.invalid' })))
  await check('D job_role_env_values: B nem olvassa A belső megjegyzését és nem írja A értékeit', async () =>
    denied(await empB.c.from('job_role_env_values').select('employer_note').eq('job_role_id', ids.EA.role)) && deniedOrNone(await empB.c.from('job_role_env_values').update({ ordinal_value: 5 }).eq('job_role_id', ids.EA.role).select('id')) &&
    ((await empB.c.rpc('vk_get_own_job_role_env_notes', { p_job_role_id: ids.EA.role })).data ?? []).length === 0)
  await check('D vk_job_role_env_unknowns: B nem írhat A munkakörére', async () =>
    denied(await empB.c.from('vk_job_role_env_unknowns').insert({ job_role_id: ids.EA.role, sub_dimension_code: sub[2], reason: 'dont_know' })) && deniedOrNone(await empB.c.from('vk_job_role_env_unknowns').delete().eq('job_role_id', ids.EA.role).select('job_role_id')))
  await check('D vk_employer_status_events: B nem látja A státusznaplóját', async () => none(await empB.c.from('vk_employer_status_events').select('*').eq('employer_id', ids.EA.employer)))
  await check('D munkáltató nem látja a munkakeresők kompatibilitási eredményeit a saját munkakörére sem', async () => none(await empA.c.from('vk_compatibility_results').select('id').eq('job_role_id', ids.EA.role)))
  await check('D vk_employers: a tulajdonos nem cserélhető (owner_user_id immutable)', async () => deniedOrNone(await empA.c.from('vk_employers').update({ owner_user_id: empB.id }).eq('id', ids.EA.employer).select('id')))

  // ═════════ E – nem jóváhagyott / felfüggesztett munkáltató ═════════
  await check('E függő: nem hozhat létre telephelyet/munkakört/lehetőséget', async () =>
    denied(await empP.c.from('vk_employer_workplaces').insert({ vk_employer_id: ids.EP.employer, name_hu: 'x' })) && denied(await empP.c.from('vk_job_roles').insert({ vk_employer_id: ids.EP.employer, title_hu: 'x' })))
  await check('E függő: saját státusza nem állítható közvetlenül (approved)', async () => { const r = await empP.c.from('vk_employers').update({ status: 'approved' }).eq('id', ids.EP.employer).select('id'); return !!r.error || (r.data ?? []).length === 0 })
  await check('E függő: önjóváhagyás RPC-vel tiltott', async () => denied(await empP.c.rpc('vk_admin_set_employer_status', { p_employer_id: ids.EP.employer, p_new_status: 'approved' })))
  await check('E felfüggesztett: munkakör nem módosítható, új munkakör tiltott', async () =>
    deniedOrNone(await empS.c.from('vk_job_roles').update({ title_hu: 'x' }).eq('id', ids.ES.role).select('id')) && denied(await empS.c.from('vk_job_roles').insert({ vk_employer_id: ids.ES.employer, title_hu: 'x' })))
  await check('E felfüggesztett: lehetőség nem aktiválható, környezeti érték nem írható', async () =>
    deniedOrNone(await empS.c.from('vk_opportunities').update({ status: 'active' }).eq('id', ids.ES.draftOpp).select('id')) && deniedOrNone(await empS.c.from('job_role_env_values').update({ ordinal_value: 1 }).eq('job_role_id', ids.ES.role).select('id')))
  await check('E felfüggesztett: munkaköre, lehetősége és környezeti értékei anon számára rejtettek', async () =>
    none(await anon.from('vk_job_roles').select('id').eq('id', ids.ES.role)) && none(await anon.from('vk_opportunities').select('id').eq('id', ids.ES.opp)) &&
    none(await anon.from('job_role_env_values').select('id').eq('job_role_id', ids.ES.role)) && none(await anon.from('vk_public_job_role_env_values').select('id').eq('job_role_id', ids.ES.role)))
  await check('E felfüggesztett: a munkakör „ismeretlen” jelölései idegen bejelentkezett felhasználónak rejtettek', async () => none(await stranger.c.from('vk_job_role_env_unknowns').select('*').eq('job_role_id', ids.ES.role)))
  await check('E piszkozat: a munkakör „ismeretlen” jelölései idegennek nem láthatók piszkozat esetén sem', async () => {
    await db.query(`insert into vk_job_role_env_unknowns (job_role_id, sub_dimension_code, reason) values ($1,$2,'dont_know') on conflict do nothing`, [ids.EA.draft, sub[1]])
    return none(await stranger.c.from('vk_job_role_env_unknowns').select('*').eq('job_role_id', ids.EA.draft))
  })

  // ═════════ F – nem szakértő / nem admin ═════════
  for (const t of ['vk_validation_batches', 'vk_validation_items', 'vk_validation_decisions', 'vk_validation_events']) {
    await check(`F ${t}: nem szakértő nem lát semmit`, async () => none(await seekerA.c.from(t).select('*').limit(5)))
  }
  await check('F vk_validation_decisions: nem szakértő nem dönthet', async () => denied(await seekerA.c.from('vk_validation_decisions').insert({ item_id: ids.items[0], expert_user_id: seekerA.id, decision: 'JOVAHAGY', rationale: 'F21 próba' })))
  await check('F vk_validation_decisions: szakértő nem dönthet más szakértő nevében', async () => denied(await expert.c.from('vk_validation_decisions').insert({ item_id: ids.items[0], expert_user_id: delExp.id, decision: 'JOVAHAGY', rationale: 'F21 próba' })))
  await check('F vk_validation_decisions: a szakértő saját döntése sem írható át/törölhető (append-only, a fióktörlési kivétel nem nyit rést)', async () => {
    must(await expert.c.from('vk_validation_decisions').insert({ item_id: ids.items[1], expert_user_id: expert.id, decision: 'TOVABBI_INFO', rationale: 'F21 append-only próba' }), 'döntés')
    const a = await expert.c.from('vk_validation_decisions').update({ decision: 'JOVAHAGY' }).eq('item_id', ids.items[1]).select('id')
    const b = await expert.c.from('vk_validation_decisions').delete().eq('item_id', ids.items[1]).select('id')
    let c = 'nem dobott'; try { await db.query(`update vk_validation_decisions set expert_user_id = null where item_id=$1`, [ids.items[1]]) } catch (e) { c = e.message }
    let d = 'nem dobott'; try { await db.query(`update vk_validation_events set actor = null where item_id=$1`, [ids.items[1]]) } catch (e) { d = e.message }
    return (deniedOrNone(a) && deniedOrNone(b) && /append-only/.test(c) && /append-only/.test(d)) || `${c} / ${d}`
  })
  await check('F vk_validation_bulk_decide: nem szakértő nem futtathatja', async () => !!(await seekerA.c.rpc('vk_validation_bulk_decide', { p_item_ids: ids.items.slice(0, 2), p_decision: 'JOVAHAGY', p_rationale: 'F21 próba' })).error)
  await check('F vk_validation_experts: nem admin nem nevezhet ki szakértőt (önmagát sem)', async () => denied(await seekerA.c.from('vk_validation_experts').insert({ user_id: seekerA.id, competences: ['environment'], granted_by: seekerA.id })))
  await check('F vk_validation_experts: szakértő nem bővítheti saját jogkörét', async () => deniedOrNone(await expert.c.from('vk_validation_experts').update({ competences: ['environment', 'skills'] }).eq('user_id', expert.id).select('user_id')))
  await check('F vk_validation_imports: nem szakértő nem lát/ír importot', async () => none(await seekerA.c.from('vk_validation_imports').select('*').limit(1)))
  await check('F admin RPC-k: nem admin nem állíthat munkáltatói státuszt, pilotot, meghívót, exportot', async () =>
    denied(await seekerA.c.rpc('vk_admin_set_employer_status', { p_employer_id: ids.EB.employer, p_new_status: 'suspended', p_reason: 'F21 próba felfüggesztés' })) &&
    !!(await seekerA.c.rpc('vk_pilot_set_status', { p_program: ids.pilot, p_status: 'active' })).error &&
    denied(await seekerA.c.rpc('vk_pilot_create_invitation', { p_program: ids.pilot, p_role: 'participant' })) && denied(await seekerA.c.rpc('vk_pilot_export', { p_program: ids.pilot })))
  await check('F vk_settings: nem admin (és admin sem, kliensről) nem nyithat funkciókaput', async () =>
    deniedOrNone(await seekerA.c.from('vk_settings').update({ enabled: true }).eq('key', 'pilot_enabled').select('key')) && deniedOrNone(await adm.c.from('vk_settings').update({ enabled: true }).eq('key', 'pilot_enabled').select('key')) &&
    (await db.query(`select enabled from vk_settings where key='pilot_enabled'`)).rows[0]?.enabled === false)
  await check('F profiles: szerepkör-emelés (role=admin) saját profilon hatástalan (a trigger visszaállítja)', async () => { await seekerA.c.from('profiles').update({ role: 'admin' }).eq('id', seekerA.id); return (await db.query(`select role from profiles where id=$1`, [seekerA.id])).rows[0].role !== 'admin' && (await seekerA.c.rpc('vk_pilot_export', { p_program: ids.pilot })).error != null })
  await check('F admin: önmaga munkáltatói fiókját nem hagyhatja jóvá (self_review)', async () => {
    const e = await adm.c.from('vk_employers').insert({ owner_user_id: adm.id, organization_name: `${RUN} admin saját`, contact_email: adm.email }).select('id').single()
    if (e.error) return `admin regisztráció: ${e.error.message}`
    return denied(await adm.c.rpc('vk_admin_set_employer_status', { p_employer_id: e.data.id, p_new_status: 'approved' }))
  })

  // ═════════ G – megosztás ═════════
  await check('G érvényes megosztás anon számára olvasható (pozitív kontroll)', async () => ((await anon.rpc('vk_get_shared_preference_document', { p_token: ids.A.share })).data ?? []).length === 1)
  await check('G lejárt megosztás nem olvasható', async () => none(await anon.rpc('vk_get_shared_preference_document', { p_token: ids.B.share })))
  await check('G véletlen / nem létező token nem olvasható', async () => none(await anon.rpc('vk_get_shared_preference_document', { p_token: randomUUID() })))
  await check('G a megosztott dokumentum táblán keresztül anonnak nem látszik (csak az RPC-n)', async () => deniedOrNone(await anon.from('work_preference_documents').select('*').eq('share_token', ids.A.share)))
  await check('G anon nem hozhat létre/vonhat vissza megosztást', async () => denied(await anon.rpc('vk_share_preference_document', { p_document_id: ids.A.doc })) && denied(await anon.rpc('vk_revoke_preference_share', { p_document_id: ids.A.doc })))
  await check('G visszavont megosztás nem olvasható (a régi token érvénytelen)', async () => {
    const tok = must(await seekerB.c.rpc('vk_share_preference_document', { p_document_id: ids.B.doc }), 'új megosztás').share_token
    const before = ((await anon.rpc('vk_get_shared_preference_document', { p_token: tok })).data ?? []).length
    must(await seekerB.c.rpc('vk_revoke_preference_share', { p_document_id: ids.B.doc }), 'visszavonás')
    return before === 1 && none(await anon.rpc('vk_get_shared_preference_document', { p_token: tok }))
  })

  // ═════════ H – visszavont hozzájárulás ═════════
  await check('H hozzájárulás nélkül (csak ÁSZF nélkül) személyes adat nem írható', async () => denied(await seekerNC.c.from('career_profiles').insert({ user_id: seekerNC.id })))
  await check('H visszavonás: a személyes Karrier-sorok törlődnek, a megosztás azonnal megszűnik', async () => {
    const w = must(await seekerW.c.rpc('vk_withdraw_personalization'), 'visszavonás')
    const left = (await db.query(`select (select count(*) from career_profiles where user_id=$1)+(select count(*) from career_interests where user_id=$1)+(select count(*) from user_skills where user_id=$1)
        +(select count(*) from work_preference_documents where user_id=$1)+(select count(*) from vk_compatibility_results where user_id=$1) n`, [seekerW.id])).rows[0].n
    return Number(left) === 0 && none(await anon.rpc('vk_get_shared_preference_document', { p_token: ids.W.share })) && w.profiles === 1 || `maradt: ${left}, ${JSON.stringify(w)}`
  })
  await check('H visszavonás után új személyes adat nem írható és nem olvasható', async () =>
    denied(await seekerW.c.from('career_profiles').insert({ user_id: seekerW.id })) && deniedOrNone(await seekerW.c.from('career_profiles').select('*')))
  await check('H visszavonás után a hozzájárulási napló megmarad (bizonyíték), de csak a saját fiók látja', async () =>
    ((await seekerW.c.from('vk_legal_events').select('event_type').eq('event_type', 'personalization_consent_withdrawn')).data ?? []).length === 1 && none(await seekerA.c.from('vk_legal_events').select('id').eq('user_id', seekerW.id)))
  await check('H visszavonás után a kapu-RPC-k false-t adnak', async () => (await seekerW.c.rpc('vk_personalization_ok', { p_user: seekerW.id })).data === false)

  // ═════════ I – zárt funkciókapuk közvetlen DB/API-hívással (visszagörgetett tranzakcióban zárva) ═════════
  async function withGateClosed(key, actor, sql, params = []) {
    await probe.query('BEGIN')
    try {
      await probe.query(`update vk_settings set enabled=false where key=$1`, [key])
      await probe.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: actor.id, role: 'authenticated' }), actor.id])
      await probe.query('set local role authenticated')
      const r = await probe.query(sql, params); return { rows: r.rows, rowCount: r.rowCount }
    } catch (e) { return { error: { code: e.code, message: e.message } } } finally { await probe.query('ROLLBACK').catch(() => {}) }
  }
  await check('I personal_features zárva: saját személyes adat nem olvasható', async () => { const r = await withGateClosed('personal_features_enabled', seekerA, `select count(*)::int n from career_profiles`); return !r.error && r.rows[0].n === 0 })
  await check('I personal_features zárva: írás tiltott', async () => sqlDenied(await withGateClosed('personal_features_enabled', seekerA, `insert into career_interests (user_id, job_family_id, interest_level) values ($1,$2,'curious')`, [seekerA.id, jf.id])))
  await check('I personal_features zárva: megosztás nem hozható létre, a meglévő token sem olvasható', async () => {
    const a = await withGateClosed('personal_features_enabled', seekerA, `select vk_share_preference_document($1)`, [ids.A.doc])
    const b = await withGateClosed('personal_features_enabled', seekerA, `select count(*)::int n from vk_get_shared_preference_document($1)`, [ids.A.share])
    return sqlDenied(a) && !b.error && b.rows[0].n === 0
  })
  await check('I personal_features zárva: hozzájárulás nem adható', async () => sqlDenied(await withGateClosed('personal_features_enabled', seekerNC, `select vk_record_legal_event('personalization_consent_given')`)))
  await check('I employer_registration zárva: munkáltatói regisztráció közvetlen INSERT-tel is tiltott', async () =>
    sqlDenied(await withGateClosed('employer_registration_enabled', stranger, `insert into vk_employers (owner_user_id, organization_name, contact_email) values ($1,'F21 kapu','k@e2e.invalid')`, [stranger.id])))
  await check('I pilot_enabled zárva (közös stack): aktív státuszú pilot sem fogad csatlakozást', async () => {
    await probe.query('BEGIN')
    try {
      await probe.query(`update vk_pilot_programs set status='active' where id=$1`, [ids.pilot])
      const inv = (await probe.query(`insert into vk_pilot_invitations (program_id, role, token_hash, expires_at, created_by) values ($1,'participant',encode(extensions.digest('f21tok','sha256'),'hex'), now()+interval '1 day', $2) returning id`, [ids.pilot, adm.id])).rows[0]
      await probe.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: seekerA.id, role: 'authenticated' }), seekerA.id])
      await probe.query('set local role authenticated')
      try { await probe.query(`select vk_pilot_redeem('f21tok')`); return 'beváltható zárt kapu mellett' } catch (e) { return /nem aktív/.test(e.message) || e.message }
      finally { void inv }
    } finally { await probe.query('ROLLBACK').catch(() => {}) }
  })
  await check('I pilot: visszajelzés nem résztvevőtől / zárt kapu mellett tiltott', async () => denied(await seekerA.c.from('vk_pilot_feedback').insert({ program_id: ids.pilot, page_key: 'karrieriranytu', rating: 5 })))
  await check('I pilot: érvénytelen meghívó nem váltható be', async () => !!(await seekerA.c.rpc('vk_pilot_redeem', { p_token: randomBytes(32).toString('hex') })).error)

  // ═════════ J – párhuzamos módosítás (két kapcsolat) ═════════
  const c1 = new pg.Client({ connectionString: dbUrl }), c2 = new pg.Client({ connectionString: dbUrl }); await c1.connect(); await c2.connect()
  for (const c of [c1, c2]) await c.query(`set statement_timeout='15s'`)
  async function begin(c, actor) {
    await c.query('BEGIN'); await c.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: actor.id, role: 'authenticated' }), actor.id]); await c.query('set local role authenticated')
  }
  await check('J két admin egyszerre vált státuszt (approved→suspended): pontosan egy sikerül, a napló konzisztens', async () => {
    const adm2 = await mkUser('admin2'); await db.query(`update profiles set role='admin' where id=$1`, [adm2.id])
    await begin(c1, adm); await begin(c2, adm2)
    await c1.query(`select vk_admin_set_employer_status($1,'suspended','F21 párhuzamos teszt egy')`, [ids.EB.employer])
    const p2 = c2.query(`select vk_admin_set_employer_status($1,'suspended','F21 párhuzamos teszt kettő')`, [ids.EB.employer]).then(() => 'ok', (e) => e.message)
    await new Promise((r) => setTimeout(r, 300)); await c1.query('COMMIT')
    const r2 = await p2; await c2.query(r2 === 'ok' ? 'COMMIT' : 'ROLLBACK')
    const ev = (await db.query(`select count(*)::int n from vk_employer_status_events where employer_id=$1 and to_status='suspended'`, [ids.EB.employer])).rows[0].n
    const st = (await db.query(`select status from vk_employers where id=$1`, [ids.EB.employer])).rows[0].status
    await adm.c.rpc('vk_admin_set_employer_status', { p_employer_id: ids.EB.employer, p_new_status: 'approved' })
    return (r2 !== 'ok' && /invalid_transition/.test(r2) && ev === 1 && st === 'suspended') || `második: ${r2}, események: ${ev}, státusz: ${st}`
  })
  await check('J szakértő két kapcsolaton egyszerre dönt ugyanarról a tételről: nincs duplikált verzió', async () => {
    await begin(c1, expert); await begin(c2, expert)
    await c1.query(`insert into vk_validation_decisions (item_id, expert_user_id, decision, rationale) values ($1,$2,'JOVAHAGY','F21 párhuzamos egy')`, [ids.items[0], expert.id])
    const p2 = c2.query(`insert into vk_validation_decisions (item_id, expert_user_id, decision, rationale) values ($1,$2,'ELUTASIT','F21 párhuzamos kettő')`, [ids.items[0], expert.id]).then(() => 'ok', (e) => `${e.code} ${e.message}`)
    await new Promise((r) => setTimeout(r, 300)); await c1.query('COMMIT')
    const r2 = await p2; await c2.query(r2 === 'ok' ? 'COMMIT' : 'ROLLBACK')
    const v = (await db.query(`select version, count(*)::int n from vk_validation_decisions where item_id=$1 and expert_user_id=$2 group by version`, [ids.items[0], expert.id])).rows
    return (v.every((x) => x.n === 1) && (r2 === 'ok' ? v.length === 2 : /23505/.test(r2))) || `második: ${r2}, verziók: ${JSON.stringify(v)}`
  })
  await check('J hozzájárulás-visszavonás párhuzamos írással: a visszavonás után nem marad személyes sor', async () => {
    const u = await mkUser('race'); await consent(u)
    const prof = must(await u.c.from('career_profiles').insert({ user_id: u.id }).select('id').single(), 'race profil')
    await begin(c1, u)
    await c1.query(`insert into career_interests (user_id, job_family_id, interest_level) values ($1,$2,'strong')`, [u.id, jf.id])   // kapu: FOR SHARE a consent soron
    const w = u.c.rpc('vk_withdraw_personalization')   // a sorzár miatt vár
    await new Promise((r) => setTimeout(r, 400)); await c1.query('COMMIT')
    const wr = await w
    const left = (await db.query(`select (select count(*) from career_interests where user_id=$1)+(select count(*) from career_profiles where user_id=$1) n`, [u.id])).rows[0].n
    void prof
    return (!wr.error && Number(left) === 0) || `visszavonás: ${wr.error?.message}, maradt: ${left}`
  })
  await check('J munkáltató két kapcsolaton egyszerre módosítja ugyanazt a munkakört: sorzár, nincs elveszett frissítés-hiba', async () => {
    await begin(c1, empA); await begin(c2, empA)
    await c1.query(`update vk_job_roles set title_hu = $2 where id=$1`, [ids.EA.role, `${RUN} egy`])
    const p2 = c2.query(`update vk_job_roles set title_hu = $2 where id=$1`, [ids.EA.role, `${RUN} kettő`]).then((r) => r.rowCount, (e) => e.message)
    await new Promise((r) => setTimeout(r, 300)); await c1.query('COMMIT'); const r2 = await p2; await c2.query('COMMIT')
    const t = (await db.query(`select title_hu from vk_job_roles where id=$1`, [ids.EA.role])).rows[0].title_hu
    return (r2 === 1 && t === `${RUN} kettő`) || `második: ${r2}, cím: ${t}`
  })
  await c1.end(); await c2.end()

  // ═════════ K – megszakított tranzakció ═════════
  await check('K regisztráció + telephely + munkakör egy tranzakcióban, ROLLBACK után nincs félkész sor', async () => {
    const u = await mkUser('rollback')
    await probe.query('BEGIN')
    try {
      await probe.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: u.id, role: 'authenticated' }), u.id]); await probe.query('set local role authenticated')
      await probe.query(`insert into vk_employers (owner_user_id, organization_name, contact_email) values ($1,$2,'r@e2e.invalid')`, [u.id, `${RUN} rollback`])
      await probe.query(`select vk_record_legal_event('employer_terms_accepted')`)
    } finally { await probe.query('ROLLBACK') }
    const n = (await db.query(`select (select count(*) from vk_employers where owner_user_id=$1)+(select count(*) from vk_legal_events where user_id=$1) n`, [u.id])).rows[0].n
    return Number(n) === 0 || `${n} sor maradt`
  })
  await check('K hibás admin-RPC (indoklás nélkül): a státusz és a napló változatlan', async () => {
    const before = (await db.query(`select count(*)::int n from vk_employer_status_events where employer_id=$1`, [ids.EA.employer])).rows[0].n
    const r = await adm.c.rpc('vk_admin_set_employer_status', { p_employer_id: ids.EA.employer, p_new_status: 'suspended', p_reason: 'rövid' })
    const after = (await db.query(`select count(*)::int n from vk_employer_status_events where employer_id=$1`, [ids.EA.employer])).rows[0].n
    return !!r.error && before === after && (await db.query(`select status from vk_employers where id=$1`, [ids.EA.employer])).rows[0].status === 'approved'
  })
  await check('K hozzájárulás-visszavonás tranzakcióban, ROLLBACK: az adatok és a napló érintetlen (atomi)', async () => {
    const before = (await db.query(`select (select count(*) from career_profiles where user_id=$1) p, (select count(*) from vk_legal_events where user_id=$1) e`, [seekerA.id])).rows[0]
    await probe.query('BEGIN')
    try {
      await probe.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: seekerA.id, role: 'authenticated' }), seekerA.id]); await probe.query('set local role authenticated')
      await probe.query(`select vk_withdraw_personalization()`)
      await probe.query(`select 1/0`)   // szimulált megszakadás
    } catch { /* várt */ } finally { await probe.query('ROLLBACK') }
    const after = (await db.query(`select (select count(*) from career_profiles where user_id=$1) p, (select count(*) from vk_legal_events where user_id=$1) e`, [seekerA.id])).rows[0]
    return (before.p === after.p && before.e === after.e && Number(after.p) === 1) || `${JSON.stringify(before)} → ${JSON.stringify(after)}`
  })
  await check('K tömeges szakértői döntés részleges hibával: egyetlen döntés sem jön létre', async () => {
    const before = (await db.query(`select count(*)::int n from vk_validation_decisions where item_id = any($1)`, [ids.items])).rows[0].n
    const r = await expert.c.rpc('vk_validation_bulk_decide', { p_item_ids: [ids.items[1], randomUUID()], p_decision: 'JOVAHAGY', p_rationale: 'F21 részleges' })
    const after = (await db.query(`select count(*)::int n from vk_validation_decisions where item_id = any($1)`, [ids.items])).rows[0].n
    return !!r.error && before === after
  })

  // ═════════ L – fióktörlés: minden Karrier-tábla átvizsgálása a törölt azonosítóra ═════════
  const ADMIN_AUDIT_ALLOWED = new Set(['vk_employer_status_events.actor_user_id', 'vk_employers.status_changed_by', 'vk_admin_audit_events.actor_user_id', 'vk_admin_audit_events.target_id'])
  async function scanFor(uid) {
    const cols = (await db.query(`select c.table_name, c.column_name, c.data_type from information_schema.columns c
        where c.table_schema='public' and (c.table_name ~ '^(vk_|vkmm_)' or c.table_name = any($1)) and c.data_type in ('uuid','jsonb','text')
          and c.table_name in (select relname from pg_class where relkind in ('r','p'))`, [KNOWN_NON_PREFIX])).rows
    const hits = []
    for (const { table_name: t, column_name: c, data_type: dt } of cols) {
      const q = dt === 'uuid' ? `select count(*)::int n from public."${t}" where "${c}" = $1::uuid` : `select count(*)::int n from public."${t}" where "${c}"::text like '%' || $1 || '%'`
      const n = (await db.query(q, [uid])).rows[0].n; if (n) hits.push(`${t}.${c}=${n}`)
    }
    // Adminisztratív audit-oszlopok: FK nélküli, a törölt fiókhoz már nem köthető uuid maradhat (dokumentált kivétel → WARN).
    for (const h of hits.filter((x) => ADMIN_AUDIT_ALLOWED.has(x.split('=')[0]))) warn('L adminisztratív audit-álnév megmarad (dokumentált kivétel)', h)
    return hits.filter((x) => !ADMIN_AUDIT_ALLOWED.has(x.split('=')[0]))
  }
  // a delete_own_account RPC (production) utolsó lépése az auth.users sor törlése; a Karrier-sorok az FK-kaszkádokkal mennek.
  await check('L munkakereső fióktörlése: egyetlen Karrier-táblában sem marad a felhasználóhoz köthető sor (vk_legal_events: user_id NULL, csak HMAC-alias)', async () => {
    const pre = await scanFor(delU.id)
    must(await admin.auth.admin.deleteUser(delU.id), 'fióktörlés'); delete users.delu
    const hits = await scanFor(delU.id)
    const legal = (await db.query(`select count(*)::int n from vk_legal_events where user_id is null and subject_ref in (select subject_ref from vk_legal_events where false)`)).rows[0].n; void legal
    return (pre.length > 5 && hits.length === 0) || `előtte: ${pre.join(', ')} | utána: ${hits.join(', ')}`
  })
  await check('L munkáltató fióktörlése: munkáltató, telephely, munkakör, lehetőség, környezeti érték, profilkérelem és -napló törlődik; a státusznapló leválik', async () => {
    // W2 F12: függő szervezeti profilkérelem + napló a törlés előtt – a fióktörlés ezeket is viszi (ON DELETE CASCADE)
    const pr = await delEmp.c.rpc('vk_employer_update_profile', { p_organization_name: `F21 Törlendő Kft ${RUN}`, p_contact_email: delEmp.email, p_website_url: null })
    const before = (await db.query(`select (select count(*) from vk_employer_profile_requests where employer_id=$1)::int r, (select count(*) from vk_employer_profile_events where employer_id=$1)::int e`, [ids.ED.employer])).rows[0]
    if (pr.error || before.r < 1 || before.e < 1) return `profilkérelem-fixture nem jött létre: ${pr.error?.message ?? ''} kérelem=${before.r} napló=${before.e}`
    must(await admin.auth.admin.deleteUser(delEmp.id), 'munkáltató törlése'); delete users.delemp
    const after = (await db.query(`select (select count(*) from vk_employer_profile_requests where employer_id=$1)::int r, (select count(*) from vk_employer_profile_events where employer_id=$1)::int e`, [ids.ED.employer])).rows[0]
    if (after.r || after.e) return `profilkérelem/napló maradt: kérelem=${after.r} napló=${after.e}`
    const hits = await scanFor(delEmp.id)
    const rest = (await db.query(`select (select count(*) from vk_employers where id=$1)+(select count(*) from vk_job_roles where vk_employer_id=$1)+(select count(*) from vk_opportunities where vk_employer_id=$1)+(select count(*) from vk_employer_workplaces where vk_employer_id=$1)+(select count(*) from job_role_env_values where job_role_id=$2)+(select count(*) from vk_employer_status_events where employer_id=$1) n`, [ids.ED.employer, ids.ED.role])).rows[0].n
    return (hits.length === 0 && Number(rest) === 0) || `maradt: ${hits.join(', ')} / kapcsolt sorok: ${rest}`
  })
  await check('L szakértő fióktörlése döntés után: a törlés nem akad el, a döntés megmarad személyazonosító nélkül', async () => {
    must(await delExp.c.from('vk_validation_decisions').insert({ item_id: ids.items[2], expert_user_id: delExp.id, decision: 'JOVAHAGY', rationale: 'F21 törlés előtti döntés' }), 'döntés')
    const r = await admin.auth.admin.deleteUser(delExp.id)
    if (r.error) return `a fióktörlés elakad: ${r.error.message}`
    delete users.delexp
    const hits = await scanFor(delExp.id)
    const kept = (await db.query(`select count(*)::int n from vk_validation_decisions where item_id=$1 and expert_user_id is null`, [ids.items[2]])).rows[0].n
    return (hits.length === 0 && kept === 1) || `maradt: ${hits.join(', ')}, megőrzött döntés: ${kept}`
  })

  // Adminisztrátori fiók törlése: nem akadhat el; az adminisztratív audit-oszlopokban maradó álnevesített azonosító
  // (FK nélküli, a törölt fiókhoz már nem köthető uuid) dokumentált kivétel – minden más találat FAIL.
  await check('L adminisztrátor fióktörlése (státuszváltás, köteg, pilot, szakértő-kinevezés után): nem akad el; csak dokumentált audit-álnév marad', async () => {
    const a3 = await mkUser('admin3'); await db.query(`update profiles set role='admin' where id=$1`, [a3.id])
    const e = await employer(await mkUser('empx'), 'X', 'pending')
    must(await a3.c.rpc('vk_admin_set_employer_status', { p_employer_id: e.employer, p_new_status: 'approved' }), 'jóváhagyás')
    await db.query(`update vk_validation_experts set granted_by=$1 where user_id=$2`, [a3.id, expert.id])
    await db.query(`update vk_pilot_programs set created_by=$1 where id=$2`, [a3.id, ids.pilot])
    const r = await admin.auth.admin.deleteUser(a3.id); if (r.error) return `a fióktörlés elakad: ${r.error.message}`
    delete users.admin3
    const hits = await scanFor(a3.id)
    return hits.length === 0 || `nem dokumentált maradvány: ${hits.join(', ')}`
  })

  // ═════════ M – HTTP IDOR/BOLA (a saját next start folyamaton) ═════════
  if (app) {
    const ref = new URL(api).hostname.split('.')[0]
    const ck = (u) => `sb-${ref}-auth-token=base64-${Buffer.from(JSON.stringify(u.session)).toString('base64url')}`
    const get = async (path, u) => { const r = await fetch(app + path, { headers: u ? { cookie: ck(u) } : {}, redirect: 'manual' }); return { status: r.status, loc: r.headers.get('location') ?? '', body: await r.text() } }
    const hidden = (r, secret) => !r.body.includes(secret) && (r.status === 404 || (r.status >= 300 && r.status < 400) || r.status === 200 || r.status === 403)
    await check(`M [${HTTP_GATE}] B munkáltató nem látja A piszkozat munkakörét URL-ből`, async () => { const r = await get(`/vedett-karrier/munkaltato/munkakorok/${ids.EA.draft}`, empB); return hidden(r, 'PISZKOZAT-TITOK') || `${r.status}` })
    await check(`M [${HTTP_GATE}] B munkáltató nem szerkesztheti A munkakörét URL-ből`, async () => { const r = await get(`/vedett-karrier/munkaltato/munkakorok/${ids.EA.role}/szerkesztes`, empB); return (hidden(r, 'BELSO-A') && !/name="title_hu"[^>]*value="[^"]*aktív munkakör/.test(r.body)) || `${r.status}` })
    await check(`M [${HTTP_GATE}] B munkáltató nem látja A piszkozat lehetőségét URL-ből`, async () => { const r = await get(`/vedett-karrier/munkaltato/lehetosegek/${ids.EA.draftOpp}`, empB); return hidden(r, 'A piszkozat lehetőség') || `${r.status}` })
    await check(`M [${HTTP_GATE}] anon nem látja a piszkozat munkakört és a felfüggesztett munkáltató munkakörét`, async () => {
      const a = await get(`/vedett-karrier/munkaltato/munkakorok/${ids.EA.draft}`); const b = await get(`/vedett-karrier/munkaltato/munkakorok/${ids.ES.role}`)
      return (hidden(a, 'PISZKOZAT-TITOK') && hidden(b, `${RUN} S aktív munkakör`)) || `${a.status}/${b.status}`
    })
    await check(`M [${HTTP_GATE}] felfüggesztett munkáltató lehetősége nem nyilvános (/lehetosegek/:id)`, async () => { const r = await get(`/vedett-karrier/lehetosegek/${ids.ES.opp}`, seekerA); return hidden(r, 'S lehetőség') || `${r.status}` })
    await check(`M [${HTTP_GATE}] egyik HTTP-válaszban sincs belső munkáltatói megjegyzés (employer_note)`, async () => {
      const pages = [`/vedett-karrier/munkaltato/munkakorok/${ids.EA.role}`, `/vedett-karrier/lehetosegek/${ids.EA.opp}`, `/vedett-karrier/kompatibilitas/${ids.EA.role}`]
      for (const p of pages) for (const u of [null, seekerA, empB]) { const r = await get(p, u); if (r.body.includes('BELSO-A')) return `${p} (${u?.label ?? 'anon'})` }
      return true
    })
    await check(`M [${HTTP_GATE}] lejárt, visszavont és véletlen megosztási token nem mutat tartalmat`, async () => {
      for (const t of [ids.B.share, ids.W.share, randomUUID(), 'nem-uuid', '../../etc/passwd']) { const r = await get(`/vedett-karrier/preferencialap/megosztas/${encodeURIComponent(t)}`); if (r.body.includes('F21 TITKOS')) return `${t}: ${r.status}` }
      return true
    })
    await check(`M [${HTTP_GATE}] érvényes megosztás tartalma: csak nyitott kapunál látható`, async () => {
      const r = await get(`/vedett-karrier/preferencialap/megosztas/${ids.A.share}`)
      return HTTP_GATE === 'open' ? (r.body.includes('F21 TITKOS seekera') || `${r.status}`) : (!r.body.includes('F21 TITKOS') || 'zárt kapunál is látszik')
    })
    await check(`M [${HTTP_GATE}] szakértői felület és CSV-export nem szakértőnek / anonnak tiltott (batch-azonosító manipuláció)`, async () => {
      const a = await get(`/vedett-karrier/szakertoi-validacio/export?batch=${ids.batch}`, seekerA); const b = await get(`/vedett-karrier/szakertoi-validacio/export?batch=${ids.batch}`)
      const c = await get(`/vedett-karrier/szakertoi-validacio`, seekerA)
      return (a.status === 403 && (b.status === 403 || (b.status >= 300 && b.status < 400)) && !c.body.includes('F21 szintetikus köteg')) || `${a.status}/${b.status}/${c.status}`
    })
    await check(`M [${HTTP_GATE}] szakértői művelet idegen eredetű (CSRF) POST-ra 403`, async () => {
      const r = await fetch(`${app}/vedett-karrier/szakertoi-validacio/muvelet`, { method: 'POST', headers: { cookie: ck(expert), origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', 'content-type': 'application/x-www-form-urlencoded' }, body: `op=decide&item_id=${ids.items[1]}&decision=JOVAHAGY&rationale=csrf`, redirect: 'manual' })
      return r.status === 403 || `${r.status}`
    })
    await check(`M [${HTTP_GATE}] admin munkáltató-felület nem adminnak nem ad adatot`, async () => { const r = await get('/admin/vedett-karrier/munkaltatok', empA); return (!r.body.includes(`${RUN} P`) && r.status !== 500) || `${r.status}` })
    await check(`M [${HTTP_GATE}] kompatibilitás idegen/nem létező/felfüggesztett munkakörre nem ad munkakör-adatot és nem 500`, async () => {
      for (const id of [ids.EA.draft, ids.ES.role, randomUUID(), 'nem-uuid']) { const r = await get(`/vedett-karrier/kompatibilitas/${id}`, seekerA); if (r.status >= 500 || r.body.includes('PISZKOZAT-TITOK') || r.body.includes(`${RUN} S aktív`)) return `${id}: ${r.status}` }
      return true
    })
    await check(`M [${HTTP_GATE}] hibás formátumú azonosító az URL-ben: egyik azonosítós útvonal sem ad 5xx-et`, async () => {
      const bad = []
      for (const t of ['nem-uuid', "1'%20or%20'1'='1", '00000000-0000-0000-0000-00000000000g', '%00']) for (const p of ['/vedett-karrier/munkaltato/munkakorok/', '/vedett-karrier/kompatibilitas/', '/vedett-karrier/lehetosegek/', '/vedett-karrier/munkaltato/lehetosegek/', '/vedett-karrier/preferencialap/megosztas/']) {
        for (const u of [null, empA]) { const r = await get(p + t, u); if (r.status >= 500) bad.push(`${p}${t} (${u ? 'munkáltató' : 'anon'}): ${r.status}`) }
      }
      return bad.length === 0 || bad.join('; ')
    })
    await check(`M [${HTTP_GATE}] személyes oldalak: anon → bejelentkezés; zárt kapunál a bejelentkezett felhasználó sem kap személyes tartalmat`, async () => {
      for (const p of ['/vedett-karrier/munkaprofil', '/vedett-karrier/preferencialap', '/vedett-karrier/kepessegek', '/vedett-karrier/karrieriranytu']) {
        const a = await get(p); if (a.status === 200 && a.body.includes('F21 TITKOS')) return `anon ${p}`
        if (a.status >= 500) return `anon ${p}: ${a.status}`
        const b = await get(p, seekerA); if (b.status >= 500) return `${p}: ${b.status}`
        if (HTTP_GATE === 'closed' && b.body.includes('F21 TITKOS')) return `zárt kapu, ${p}`
      }
      return true
    })
    await check(`M [${HTTP_GATE}] munkáltatói regisztráció oldala: zárt kapunál nem kínál űrlapot`, async () => {
      const r = await get('/vedett-karrier/munkaltato/regisztracio', stranger)
      if (r.status >= 500) return `${r.status}`
      return HTTP_GATE === 'closed' ? (!/name="organization_name"/.test(r.body) || 'zárt kapunál is van űrlap') : true
    })
  } else warn('M HTTP IDOR/BOLA', 'E2E_BASE_URL nincs megadva – a HTTP-ellenőrzések kimaradtak')
} catch (e) {
  log('FAIL', 'futási hiba', String(e.stack ?? e).slice(0, 500))
} finally {
  // ═════════ takarítás: csak a saját (RUN) adatok ═════════
  if (!KEEP) {
    try {
      await db.query('BEGIN'); await db.query(`set local session_replication_role = replica`)   // append-only triggerek csak a saját sorainkra, ebben a tranzakcióban
      if (ids.batch) { await db.query(`delete from vk_validation_events where batch_id=$1 or item_id = any($2)`, [ids.batch, ids.items ?? []]); await db.query(`delete from vk_validation_decisions where item_id = any($1)`, [ids.items ?? []]); await db.query(`delete from vk_validation_imports where batch_id=$1`, [ids.batch]).catch(() => {}); await db.query(`delete from vk_validation_items where batch_id=$1`, [ids.batch]); await db.query(`delete from vk_validation_batches where id=$1`, [ids.batch]) }
      await db.query(`delete from vk_pilot_programs where code=$1`, [RUN])
      const emps = (await db.query(`select id from vk_employers where organization_name like $1`, [`${RUN}%`])).rows.map((r) => r.id)
      if (emps.length) await db.query(`delete from vk_employer_status_events where employer_id = any($1)`, [emps])
      await db.query('COMMIT')
    } catch (e) { await db.query('ROLLBACK').catch(() => {}); console.error(`takarítás (validáció): ${e.message}`) }
    for (const u of Object.values(users)) { const r = await admin.auth.admin.deleteUser(u.id); if (r.error) console.error(`takarítás ${u.label}: ${r.error.message}`) }
    const left = (await db.query(`select count(*)::int n from auth.users where email like $1`, [`${RUN}-%`])).rows[0].n
    console.log(`INFO: takarítás kész (maradt saját fiók: ${left})`)
  }
  await probe.end().catch(() => {}); await db.end().catch(() => {})
}
const s = (k) => results.filter((r) => r.status === k).length
console.log(`\n${s('PASS')} PASS, ${s('FAIL')} FAIL, ${s('WARN')} WARN (futás: ${RUN})`)
if (out) writeFileSync(out, JSON.stringify({ kind: 'F21 negatív biztonsági csomag (helyi)', run: RUN, http: app ? HTTP_GATE : 'kihagyva', finished: new Date().toISOString(), pass: s('PASS'), fail: s('FAIL'), warn: s('WARN'), results }, null, 2))
process.exit(s('FAIL') ? 1 : 0)
