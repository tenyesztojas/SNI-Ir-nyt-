#!/usr/bin/env node
/**
 * W2 – F12 szervezeti profil szerkesztése + F9 adatbázis-oldali szűrés és tömeges „további vizsgálat”:
 * valódi Postgres + PostgREST (RLS) teszt. CSAK helyi Docker-Supabase.
 *   VK_TEST_TARGET=local … node scripts/vk-test-env/w2-f12-f9-db-test.mjs [--perf]
 *
 * F12: a jóváhagyott munkáltató a kapcsolattartót azonnal, a nevet/weboldalt adminisztrátori ellenőrzéssel módosíthatja;
 *   negatív: közvetlen PostgREST-UPDATE (név, státusz, owner, status_reason, status_changed_by), más munkáltató adatai,
 *   felfüggesztett / függő munkáltató, a kérelem- és naplótábla közvetlen írása, nem admin döntés, saját kérelemről döntés,
 *   indoklás nélküli elutasítás; napló append-only; fióktörléskor a kérelmek és a napló törlődnek (kaszkád).
 * F9: vk_validation_search_items szűrés/keresés/lapozás = a korábbi memóriabeli applyFilter eredménye; RLS (nem szakértő 0
 *   tétel); tömeges TOVABBI_INFO: indoklás kötelező (≥10), heterogén kijelölés is, más csomag tétele nem; a többi tömeges
 *   döntés homogenitási szabálya változatlan. --perf: 5000 tételes szintetikus kötegen mérés (memóriabeli vs. DB-oldali).
 * Szintetikus fiókok (@e2e.invalid), saját egyedi előtag; a végén csak a saját adatát törli. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { register } from 'node:module'
import { writeFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
register('./render/tsx-loader.mjs', import.meta.url)

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env
const dbUrl = need(env, 'VK_TEST_DB_URL'), api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY')
assertKarrierTestTarget({ env, urls: [dbUrl, api] })
const PERF = process.argv.includes('--perf')
const OUT = process.argv.find(a => a.startsWith('--out='))?.slice(6)
const { createClient } = await import('@supabase/supabase-js')
const pg = (await import('pg')).default
const { applyFilter, paginate, FilterInput } = await import('../../lib/vedett-karrier/validation/model.ts')
const { VKMM_SUB_DIMENSIONS } = await import('../../lib/vedett-karrier/seed/vkmm-seed.ts')
const SUBM = new Map(VKMM_SUB_DIMENSIONS.map(s => [s.code, s]))
const CTX = { dimOf: c => (c ? SUBM.get(c)?.dimension_code : undefined) ?? '', nameOf: i => (i.sub_dimension_code ? SUBM.get(i.sub_dimension_code)?.name_user_hu : undefined) ?? '' }

const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
let fail = 0, n = 0; const results = []
const ok = (c, name, why = '') => { n++; results.push({ name, pass: !!c }); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + String(why).slice(0, 400)}`); if (!c) fail++ }
const err = (r, re) => !!r.error && (!re || re.test(`${r.error.code} ${r.error.message}`))
const admin = createClient(api, svc, { auth: { persistSession: false } })
const tag = `vkw2db-${Date.now()}`
const U = {}
async function mkUser(role) {
  const email = `${tag}-${role}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error
  const c = createClient(api, anonKey, { auth: { persistSession: false } })
  const si = await c.auth.signInWithPassword({ email, password }); if (si.error) throw si.error
  U[role] = { id: data.user.id, c, email }
}
const empOf = async role => (await db.query('select * from vk_employers where owner_user_id=$1', [U[role].id])).rows[0]
const batchIds = []
const perf = {}

try {
  for (const r of ['admin', 'admin2', 'empA', 'empB', 'empS', 'empP', 'expert', 'outsider']) await mkUser(r)
  await db.query(`update public.profiles set role='admin' where id = any($1::uuid[])`, [[U.admin.id, U.admin2.id]])
  for (const r of ['empA', 'empB', 'empS', 'empP'])
    await db.query(`insert into vk_employers (owner_user_id, organization_name, contact_email, website_url) values ($1,$2,$3,'https://regi.e2e.invalid')`, [U[r].id, `E2E-SZINTETIKUS ${tag} ${r}`, `${tag}-${r}-c@e2e.invalid`])
  for (const r of ['empA', 'empB', 'empS']) { const e = await empOf(r); const x = await U.admin.c.rpc('vk_admin_set_employer_status', { p_employer_id: e.id, p_new_status: 'approved' }); if (x.error) throw new Error(x.error.message) }
  { const e = await empOf('empS'); const x = await U.admin.c.rpc('vk_admin_set_employer_status', { p_employer_id: e.id, p_new_status: 'suspended', p_reason: 'E2E szintetikus felfüggesztés' }); if (x.error) throw new Error(x.error.message) }
  const A0 = await empOf('empA'), B0 = await empOf('empB')

  // ── F12: közvetlen írás PostgREST-en (jóváhagyott állapotban) hatástalan / tiltott ──
  for (const [col, val] of [['organization_name', 'Feltört név'], ['contact_email', 'x@e2e.invalid'], ['website_url', 'https://tamado.invalid']]) {
    const r = await U.empA.c.from('vk_employers').update({ [col]: val }).eq('id', A0.id).select('id')
    ok((!!r.error || r.data.length === 0) && (await empOf('empA'))[col] === A0[col], `F12 jóváhagyott: közvetlen PostgREST-UPDATE (${col}) hatástalan – csak az RPC módosíthat`, JSON.stringify(r))
  }
  for (const [col, val] of [['status', 'approved'], ['owner_user_id', U.empB.id], ['status_reason', 'x'], ['status_changed_by', U.empA.id], ['created_at', '2000-01-01T00:00:00Z']]) {
    const r = await U.empA.c.from('vk_employers').update({ [col]: val }).eq('id', A0.id).select('id')
    ok(err(r, /42501|permission denied/), `F12: státusz-/admin-/owner-mező (${col}) PostgREST-en nem írható (oszlopszintű jog)`, JSON.stringify(r))
  }
  { const r = await U.empA.c.from('vk_employers').update({ organization_name: 'Idegen' }).eq('id', B0.id).select('id')
    ok((!!r.error || r.data.length === 0) && (await empOf('empB')).organization_name === B0.organization_name, 'F12: más munkáltató adatai nem írhatók') }
  { const r = await U.empA.c.from('vk_employers').select('id').eq('id', B0.id)
    ok(!r.error && r.data.length === 0, 'F12: más munkáltató adatai nem olvashatók') }

  // ── F12: RPC – kapcsolattartó azonnal, név/weboldal ellenőrzési kérelem ──
  const newMail = `${tag}-empa-uj@e2e.invalid`
  let r = await U.empA.c.rpc('vk_employer_update_profile', { p_organization_name: A0.organization_name, p_contact_email: newMail.toUpperCase(), p_website_url: A0.website_url })
  let e = await empOf('empA')
  ok(!r.error && r.data.contact_updated === true && r.data.review_requested === false && e.contact_email === newMail, 'F12: kapcsolattartó e-mail azonnal módosul (normalizálva)', JSON.stringify(r.error ?? r.data))
  const newName = `${A0.organization_name} Kft. (új)`
  r = await U.empA.c.rpc('vk_employer_update_profile', { p_organization_name: newName, p_contact_email: newMail, p_website_url: 'https://uj.e2e.invalid' })
  e = await empOf('empA')
  ok(!r.error && r.data.review_requested === true && e.organization_name === A0.organization_name && e.website_url === A0.website_url && e.status === 'approved',
    'F12: név + weboldal módosítása → ellenőrzési kérelem; addig a régi adatok érvényesek, a státusz jóváhagyott marad', JSON.stringify(r.error ?? r.data))
  const req1 = r.data?.request_id
  r = await U.empA.c.rpc('vk_employer_update_profile', { p_organization_name: newName, p_contact_email: newMail, p_website_url: 'https://uj.e2e.invalid' })
  ok(err(r, /no_changes/), 'F12: azonos javaslat ismételt beküldése nem hoz létre új kérelmet (no_changes)')
  r = await U.empA.c.rpc('vk_employer_update_profile', { p_organization_name: 'x', p_contact_email: newMail, p_website_url: null })
  ok(err(r, /invalid_organization_name/), 'F12: érvénytelen név (1 karakter) elutasítva')
  r = await U.empA.c.rpc('vk_employer_update_profile', { p_organization_name: newName, p_contact_email: newMail, p_website_url: 'http://nem-https.invalid' })
  ok(err(r, /invalid_website_url/), 'F12: nem https weboldal elutasítva')
  r = await U.empA.c.rpc('vk_employer_update_profile', { p_organization_name: newName, p_contact_email: 'nem-email', p_website_url: null })
  ok(err(r, /invalid_contact_email/), 'F12: érvénytelen e-mail elutasítva')
  { const q = await U.empA.c.from('vk_employer_profile_requests').select('id, status, proposed_organization_name').eq('status', 'pending')
    ok(!q.error && q.data.length === 1 && q.data[0].id === req1 && q.data[0].proposed_organization_name === newName, 'F12: a tulajdonos látja a saját függő kérelmét (egy darab)') }
  { const q = await U.empB.c.from('vk_employer_profile_requests').select('id'); const q2 = await U.empB.c.from('vk_employer_profile_events').select('id')
    ok(!q.error && q.data.length === 0 && !q2.error && q2.data.length === 0, 'F12: más munkáltató nem látja a kérelmet és a naplót') }
  { const an = createClient(api, anonKey, { auth: { persistSession: false } }); const q = await an.from('vk_employer_profile_requests').select('id'); const q2 = await an.from('vk_employer_profile_events').select('id')
    ok((!!q.error || q.data.length === 0) && (!!q2.error || q2.data.length === 0), 'F12: anon nem lát kérelmet és naplót') }

  // közvetlen írás a kérelem- és naplótáblába
  { const ins = await U.empA.c.from('vk_employer_profile_requests').insert({ employer_id: A0.id, previous_organization_name: 'x', proposed_organization_name: 'Kerülőút Kft.' })
    const upd = await U.empA.c.from('vk_employer_profile_requests').update({ status: 'approved' }).eq('id', req1).select('id')
    const evi = await U.empA.c.from('vk_employer_profile_events').insert({ employer_id: A0.id, actor_kind: 'admin', event: 'review_approved' })
    ok(err(ins, /42501|permission/) && (err(upd, /42501|permission/) || upd.data?.length === 0) && err(evi, /42501|permission/), 'F12: a kérelem és a napló kliensről nem írható (önjóváhagyás nem lehetséges)') }
  { let code = null; try { await db.query(`update vk_employer_profile_events set reason='x' where employer_id=$1`, [A0.id]) } catch (x) { code = x.code }
    let code2 = null; try { await db.query(`update vk_employer_profile_requests set status='approved', decided_at=now() where id=$1`, [req1]) } catch (x) { code2 = x.code }
    ok(code === '42501' && code2 === '42501', 'F12: napló append-only, kérelem csak a dedikált függvénnyel változik (még közvetlen SQL-lel sem)', `${code} ${code2}`) }

  // admin döntés
  r = await U.empB.c.rpc('vk_admin_review_employer_profile_request', { p_request_id: req1, p_approve: true })
  ok(err(r, /not_admin/), 'F12: nem admin nem hagyhat jóvá kérelmet')
  r = await U.admin.c.rpc('vk_admin_review_employer_profile_request', { p_request_id: req1, p_approve: false, p_reason: 'rövid' })
  ok(err(r, /reason_required/), 'F12: elutasítás 10 karakteres indoklás nélkül nem lehetséges')
  r = await U.admin.c.rpc('vk_admin_review_employer_profile_request', { p_request_id: req1, p_approve: true })
  e = await empOf('empA')
  ok(!r.error && e.organization_name === newName && e.website_url === 'https://uj.e2e.invalid' && e.status === 'approved', 'F12: admin jóváhagyás után az új név és weboldal érvényes', JSON.stringify(r.error))
  r = await U.admin.c.rpc('vk_admin_review_employer_profile_request', { p_request_id: req1, p_approve: true })
  ok(err(r, /invalid_transition/), 'F12: lezárt kérelemről nem lehet újra dönteni')
  // elutasítás + visszavonás
  r = await U.empA.c.rpc('vk_employer_update_profile', { p_organization_name: 'Megtévesztő Állami Hivatal', p_contact_email: newMail, p_website_url: 'https://uj.e2e.invalid' })
  const req2 = r.data?.request_id
  r = await U.admin.c.rpc('vk_admin_review_employer_profile_request', { p_request_id: req2, p_approve: false, p_reason: 'A név nem egyezik a cégjegyzékkel.' })
  ok(!r.error && (await empOf('empA')).organization_name === newName, 'F12: elutasított kérelem után a korábbi név marad')
  r = await U.empA.c.rpc('vk_employer_update_profile', { p_organization_name: `${newName} 2`, p_contact_email: newMail, p_website_url: 'https://uj.e2e.invalid' })
  const req3 = r.data?.request_id
  r = await U.empA.c.rpc('vk_employer_update_profile', { p_organization_name: `${newName} 3`, p_contact_email: newMail, p_website_url: 'https://uj.e2e.invalid' })
  const st3 = (await db.query('select status, decision_reason from vk_employer_profile_requests where id=$1', [req3])).rows[0]
  ok(!r.error && st3.status === 'withdrawn' && st3.decision_reason === 'superseded', 'F12: új javaslat a korábbi függő kérelmet visszavonja (superseded)')
  r = await U.empA.c.rpc('vk_employer_withdraw_profile_request')
  ok(!r.error && r.data === true && (await db.query(`select count(*)::int n from vk_employer_profile_requests where employer_id=$1 and status='pending'`, [A0.id])).rows[0].n === 0, 'F12: a tulajdonos visszavonhatja a függő kérelmet')
  // saját kérelemről döntés (admin2 saját munkáltatója)
  await db.query(`insert into vk_employers (owner_user_id, organization_name, contact_email) values ($1,$2,$3)`, [U.admin2.id, `E2E-SZINTETIKUS ${tag} admin2`, `${tag}-a2@e2e.invalid`])
  { const e2 = (await db.query('select id from vk_employers where owner_user_id=$1', [U.admin2.id])).rows[0]
    await U.admin.c.rpc('vk_admin_set_employer_status', { p_employer_id: e2.id, p_new_status: 'approved' })
    const rr = await U.admin2.c.rpc('vk_employer_update_profile', { p_organization_name: `E2E-SZINTETIKUS ${tag} admin2 új`, p_contact_email: `${tag}-a2@e2e.invalid`, p_website_url: null })
    const self = await U.admin2.c.rpc('vk_admin_review_employer_profile_request', { p_request_id: rr.data?.request_id, p_approve: true })
    ok(!rr.error && err(self, /self_review_forbidden/), 'F12: admin a saját munkáltatói kérelméről nem dönthet') }
  // felfüggesztett és függő
  { const S0 = await empOf('empS')
    const rr = await U.empS.c.rpc('vk_employer_update_profile', { p_organization_name: 'Felfüggesztett új név', p_contact_email: `${tag}-s2@e2e.invalid`, p_website_url: null })
    const d = await U.empS.c.from('vk_employers').update({ contact_email: `${tag}-s3@e2e.invalid` }).eq('id', S0.id).select('id')
    const S1 = await empOf('empS')
    ok(err(rr, /employer_suspended/) && (!!d.error || d.data.length === 0) && S1.contact_email === S0.contact_email && S1.organization_name === S0.organization_name, 'F12: felfüggesztett munkáltató nem szerkeszthet (RPC + PostgREST)') }
  { const rr = await U.empP.c.rpc('vk_employer_update_profile', { p_organization_name: 'Függő új név', p_contact_email: `${tag}-p2@e2e.invalid`, p_website_url: null })
    ok(err(rr, /profile_edit_requires_approved/), 'F12: függő munkáltató az RPC-t nem használhatja (a meglévő függő szerkesztés változatlan)') }
  // kérelem jóváhagyása felfüggesztés után
  { const rr = await U.empB.c.rpc('vk_employer_update_profile', { p_organization_name: `${B0.organization_name} új`, p_contact_email: B0.contact_email, p_website_url: null })
    await U.admin.c.rpc('vk_admin_set_employer_status', { p_employer_id: B0.id, p_new_status: 'suspended', p_reason: 'E2E szintetikus felfüggesztés' })
    const ap = await U.admin.c.rpc('vk_admin_review_employer_profile_request', { p_request_id: rr.data?.request_id, p_approve: true })
    ok(!rr.error && err(ap, /employer_not_approved/) && (await empOf('empB')).organization_name === B0.organization_name, 'F12: felfüggesztett munkáltató függő kérelme nem hagyható jóvá') }
  // napló
  { const ev = await U.empA.c.from('vk_employer_profile_events').select('event, actor_kind, changed_fields').order('id')
    const kinds = ev.data?.map(x => x.event) ?? []
    ok(!ev.error && ['contact_updated', 'review_requested', 'review_approved', 'review_rejected', 'review_withdrawn'].every(k => kinds.includes(k)) && ev.data.some(x => x.actor_kind === 'admin'),
      'F12: minden módosítás és döntés naplózva (tulajdonos és admin látja)', JSON.stringify(kinds)) }
  { const ev = await U.admin.c.from('vk_employer_profile_events').select('id').eq('employer_id', A0.id)
    ok(!ev.error && ev.data.length >= 6, 'F12: admin olvassa a naplót') }
  // a meglévő státusz-guard változatlan
  { let code = null; try { await db.query(`update vk_employers set status='pending' where id=$1`, [A0.id]) } catch (x) { code = x.code }
    ok(code === '42501', 'F12: a vk_employers státusz-guard változatlanul érvényes (közvetlen SQL státuszváltás tiltott)', code) }
  // fióktörlés → kaszkád
  { const before = (await db.query('select (select count(*) from vk_employer_profile_events where employer_id=$1)::int ev, (select count(*) from vk_employer_profile_requests where employer_id=$1)::int rq', [A0.id])).rows[0]
    const del = await admin.auth.admin.deleteUser(U.empA.id)
    const after = (await db.query('select (select count(*) from vk_employer_profile_events where employer_id=$1)::int ev, (select count(*) from vk_employer_profile_requests where employer_id=$1)::int rq, (select count(*) from vk_employers where id=$1)::int em', [A0.id])).rows[0]
    ok(!del.error && before.ev > 0 && before.rq > 0 && after.ev === 0 && after.rq === 0 && after.em === 0, 'F12: fióktörléskor a munkáltató, a kérelmek és a napló (személyes adat: e-mail) törlődik', JSON.stringify({ before, after, e: del.error?.message }))
    if (!del.error) U.empA.deleted = true }
  { const del = await admin.auth.admin.deleteUser(U.admin2.id)
    const left = (await db.query('select count(*)::int n from vk_employer_profile_events where actor_user_id=$1', [U.admin2.id])).rows[0].n
    ok(!del.error && left === 0, 'F12: admin fiókjának törlése nem akad el; a szereplő azonosítója NULL lesz', del.error?.message)
    if (!del.error) U.admin2.deleted = true }

  // ── F9: DB-oldali szűrés = memóriabeli szűrés ──
  await db.query(`insert into vk_validation_experts (user_id, competences, granted_by) values ($1,'{environment}',$2)`, [U.expert.id, U.admin.id])
  const mkBatch = async (code, nItems) => {
    const id = (await db.query(`insert into vk_validation_batches (code,title_hu,dataset_id,dataset_version,package_sha256) values ($1,'W2 DB-teszt (szintetikus)','vk-szint','0.6.0',$2) returning id`, [code, 'e'.repeat(64)])).rows[0].id
    batchIds.push(id)
    const FAMS = ['szint-irodai', 'szint-raktar', 'szint-kert', 'szint-konyha'], SUBS = ['env_noise', 'env_light', 'env_crowding', 'env_temperature', 'comm_written'], SRCS = ['onet', 'esco-szint', null], UNCS = ['low', 'medium', 'high', null]
    const tempOpt = (await db.query(`select categorical_options_json from vkmm_sub_dimensions where code='env_temperature'`)).rows[0].categorical_options_json[0]
    const rows = []
    for (let k = 0; k < nItems; k++) {
      const sub = SUBS[k % 5], unknown = k % 17 === 0
      rows.push([id, (0x100000 + k).toString(16).padStart(12, '0'), FAMS[(k >> 2) % 4], sub,
        unknown ? null : sub === 'env_temperature' ? JSON.stringify(tempOpt) : sub === 'comm_written' ? 'true' : '3', unknown ? 'unknown' : 'value',
        SRCS[k % 3], `elem-${sub}`, k % 7 ? 'szint_band_v1' : 'szint_band_v2', UNCS[k % 4], k % 11 === 0 ? `Megjegyzés Ékezetes Árvíztűrő ${k}` : null,
        (0xc0ffee00000 + k).toString(16).padStart(16, '0')])
    }
    for (let k = 0; k < rows.length; k += 500) {
      const chunk = rows.slice(k, k + 500)
      const vals = chunk.map((_, j) => `(${Array.from({ length: 12 }, (_, c) => `$${j * 12 + c + 1}`).join(',')})`).join(',')
      await db.query(`insert into vk_validation_items (batch_id,item_key,job_family_slug,sub_dimension_code,proposed_value,data_status,source_id,source_element,transformation,uncertainty,notes,row_checksum,item_type,provenance_kind)
        select b::uuid,k,f,s,v::jsonb,ds,src,se,tr,u,nt,cs,'environment','source_transformed' from (values ${vals}) t(b,k,f,s,v,ds,src,se,tr,u,nt,cs)`, chunk.flat())
    }
    return id
  }
  const B1 = await mkBatch(`${tag}-f9`, 240)
  const itemsAll = (await U.expert.c.from('vk_validation_items').select('id, item_key, item_type, job_family_slug, sub_dimension_code, skill_code, proposed_value, data_status, provenance_kind, source_id, source_element, source_value, transformation, uncertainty, method_category, notes, row_checksum').eq('batch_id', B1).order('item_key').range(0, 999)).data
  // néhány saját döntés
  const pick = k => itemsAll[k].id
  for (const [k, d, why] of [[1, 'JOVAHAGY', null], [2, 'ELUTASIT', 'E2E elutasítás'], [3, 'TOVABBI_INFO', 'E2E további vizsgálat'], [5, 'NEM_MEGHATAROZHATO', 'E2E ismeretlen']]) {
    const x = await U.expert.c.from('vk_validation_decisions').insert({ item_id: pick(k), expert_user_id: U.expert.id, decision: d, rationale: why }); if (x.error) throw new Error(x.error.message)
  }
  const mine = new Map((await U.expert.c.from('vk_validation_current_decisions').select('item_id, decision, version, created_at').eq('expert_user_id', U.expert.id).in('item_id', [pick(1), pick(2), pick(3), pick(5)])).data.map(d => [d.item_id, d]))
  const cases = [
    { status: 'all' }, { status: 'pending' }, { status: 'accepted' }, { status: 'review' }, { status: 'all', family: 'szint-kert' },
    { status: 'all', sub: 'env_light', unc: 'high' }, { status: 'all', dimension: 'comm' }, { status: 'all', source: '__nincs', sort: 'family' },
    { status: 'all', q: 'arvizturo' }, { status: 'all', q: 'MEGVILAGITAS', sort: 'dimension' }, { status: 'pending', unc: 'none', sort: 'dimension' }, { status: 'all', q: 'szint_band_v2' },
  ]
  for (const c of cases) {
    const f = FilterInput.parse(c)
    const exp = applyFilter(itemsAll, mine, f, CTX)
    for (const p of [0, 1]) {
      const r2 = await U.expert.c.rpc('vk_validation_search_items', { p_batch_id: B1, p_q: f.q ?? null, p_family: f.family ?? null, p_sub: f.sub ?? null, p_dimension: f.dimension ?? null,
        p_source: f.source ?? null, p_status: f.status, p_unc: f.unc, p_sort: f.sort, p_limit: 50, p_offset: p * 50 })
      const pgExp = paginate(exp, p, 50)
      const got = r2.data?.items?.map(i => i.id) ?? []
      ok(!r2.error && r2.data.total === exp.length && JSON.stringify(got) === JSON.stringify(pgExp.items.map(i => i.id)) && r2.data.offset === pgExp.page * 50,
        `F9 DB-oldali szűrés = memóriabeli (${JSON.stringify(c)}, ${p + 1}. oldal: ${exp.length} találat)`, JSON.stringify({ e: r2.error, total: r2.data?.total, exp: exp.length, off: r2.data?.offset }))
    }
  }
  { const r2 = await U.expert.c.rpc('vk_validation_search_items', { p_batch_id: B1, p_status: 'accepted' })
    ok(!r2.error && r2.data.items[0]?.mine?.decision === 'JOVAHAGY' && r2.data.items[0]?.state === 'accepted', 'F9: a találat a saját döntést és állapotot is visszaadja') }
  { const r2 = await U.outsider.c.rpc('vk_validation_search_items', { p_batch_id: B1, p_status: 'all' }); const f2 = await U.outsider.c.rpc('vk_validation_facets', { p_batch_id: B1 }); const p2 = await U.outsider.c.rpc('vk_validation_progress', { p_batch_ids: [B1] })
    ok(!r2.error && r2.data.total === 0 && f2.data?.families?.length === 0 && JSON.stringify(p2.data) === '{}', 'F9: nem szakértő 0 tételt, üres szűrőlistát és előrehaladást kap (RLS)', JSON.stringify(r2.error ?? r2.data?.total)) }
  { const an = createClient(api, anonKey, { auth: { persistSession: false } }); const r2 = await an.rpc('vk_validation_search_items', { p_batch_id: B1 })
    ok(!!r2.error, 'F9: anon nem hívhatja a keresőfüggvényt') }
  { const r2 = await U.expert.c.rpc('vk_validation_search_items', { p_batch_id: B1, p_status: "pending' or 1=1 --" })
    ok(err(r2, /22023|érvénytelen/), 'F9: érvénytelen szűrőérték hibát ad (nincs SQL-befecskendezés, nincs csendes üres lista)') }
  { const p2 = await U.expert.c.rpc('vk_validation_progress', { p_batch_ids: [B1] }); const c = p2.data?.[B1]
    ok(!p2.error && c.total === 240 && c.accepted === 1 && c.rejected === 1 && c.review === 1 && c.unknown_kept === 1 && c.pending === 236, 'F9: DB-oldali előrehaladás állapotonként', JSON.stringify(c)) }
  { const f2 = await U.expert.c.rpc('vk_validation_facets', { p_batch_id: B1 })
    ok(!f2.error && f2.data.families.length === 4 && f2.data.subs.length === 5 && f2.data.sources.includes('__nincs'), 'F9: szűrőlisták a DB-ből') }

  // ── F9: tömeges TOVABBI_INFO ──
  const het = [pick(10), pick(11), pick(12)]
  r = await U.expert.c.rpc('vk_validation_bulk_decide', { p_item_ids: het, p_decision: 'TOVABBI_INFO', p_rationale: 'rövid' })
  ok(err(r, /10 karakteres/), 'F9 tömeges TOVABBI_INFO: rövid indoklás elutasítva')
  r = await U.expert.c.rpc('vk_validation_bulk_decide', { p_item_ids: het, p_decision: 'TOVABBI_INFO', p_rationale: null })
  ok(err(r, /indoklás/), 'F9 tömeges TOVABBI_INFO: indoklás nélkül elutasítva')
  r = await U.expert.c.rpc('vk_validation_bulk_decide', { p_item_ids: het, p_decision: 'ELUTASIT', p_rationale: 'E2E heterogén elutasítás' })
  ok(err(r, /nem homogének/), 'F9: tömeges ELUTASIT heterogén kijelölésre továbbra is tiltott')
  r = await U.expert.c.rpc('vk_validation_bulk_decide', { p_item_ids: het, p_decision: 'TOVABBI_INFO', p_rationale: 'A forrás horgonyait helyszíni adattal ellenőrizni kell.' })
  const tv = (await db.query(`select count(*)::int n from vk_validation_decisions where expert_user_id=$1 and via_bulk and decision='TOVABBI_INFO' and item_id = any($2::uuid[])`, [U.expert.id, het])).rows[0].n
  ok(!r.error && r.data === 3 && tv === 3, 'F9: tömeges TOVABBI_INFO heterogén kijelölésre indoklással → 3 döntés (via_bulk)', JSON.stringify(r.error))
  { const ev = (await db.query(`select count(*)::int n from vk_validation_events where event_type='bulk_decision' and item_id = any($1::uuid[])`, [het])).rows[0].n
    ok(ev === 3, 'F9: tömeges TOVABBI_INFO tételenként naplózva') }
  r = await U.expert.c.rpc('vk_validation_bulk_decide', { p_item_ids: [pick(10), pick(10)], p_decision: 'TOVABBI_INFO', p_rationale: 'Ismétlődő tétel próbája.' })
  ok(err(r, /ismétlődő/), 'F9: ismétlődő azonosító a tömeges listában elutasítva')
  const B2 = await mkBatch(`${tag}-f9b`, 3)
  const other = (await db.query('select id from vk_validation_items where batch_id=$1 limit 1', [B2])).rows[0].id
  r = await U.expert.c.rpc('vk_validation_bulk_decide', { p_item_ids: [pick(20), other], p_decision: 'TOVABBI_INFO', p_rationale: 'Két csomagot vegyítő próba.' })
  ok(err(r, /egy csomagból/), 'F9: tömeges TOVABBI_INFO csak egy csomagon belül')
  r = await U.outsider.c.rpc('vk_validation_bulk_decide', { p_item_ids: [pick(20), pick(21)], p_decision: 'TOVABBI_INFO', p_rationale: 'Kívülálló próbája.' })
  ok(!!r.error, 'F9: nem szakértő nem adhat tömeges TOVABBI_INFO döntést')
  r = await U.expert.c.rpc('vk_validation_bulk_decide', { p_item_ids: [pick(20), pick(21)], p_decision: 'MODOSIT', p_rationale: 'Tömeges módosítás próbája.' })
  ok(err(r, /tömegesen csak/), 'F9: tömeges MODOSIT továbbra is tiltott')

  // ── F9 mérés: 5000 tétel ──
  if (PERF) {
    const B5 = await mkBatch(`${tag}-perf`, 5000)
    const t = async fn => { const t0 = performance.now(); await fn(); return Math.round(performance.now() - t0) }
    const memOnce = async () => {                   // a korábbi út: a csomag összes tétele + saját döntései 1000-es lapokban, majd applyFilter
      const all = []
      for (let from = 0; ; from += 1000) { const { data } = await U.expert.c.from('vk_validation_items').select('id, item_key, item_type, job_family_slug, sub_dimension_code, skill_code, proposed_value, data_status, provenance_kind, source_id, source_element, source_value, transformation, uncertainty, method_category, notes, row_checksum').eq('batch_id', B5).order('item_key').range(from, from + 999); all.push(...data); if (data.length < 1000) break }
      const m = new Map()
      for (let from = 0; ; from += 1000) { const { data } = await U.expert.c.from('vk_validation_current_decisions').select('item_id, decision, version, created_at, vk_validation_items!inner(batch_id)').eq('expert_user_id', U.expert.id).eq('vk_validation_items.batch_id', B5).order('item_id').range(from, from + 999); for (const d of data) m.set(d.item_id, d); if (data.length < 1000) break }
      return paginate(applyFilter(all, m, { status: 'all', q: 'arvizturo', sort: 'family' }, CTX), 0, 50)
    }
    const dbOnce = () => U.expert.c.rpc('vk_validation_search_items', { p_batch_id: B5, p_status: 'all', p_q: 'arvizturo', p_sort: 'family', p_limit: 50, p_offset: 0 })
    const runs = 5, mem = [], dbt = [], dbAll = []
    await memOnce(); await dbOnce()
    for (let k = 0; k < runs; k++) { mem.push(await t(memOnce)); dbt.push(await t(dbOnce)); dbAll.push(await t(() => U.expert.c.rpc('vk_validation_search_items', { p_batch_id: B5, p_status: 'pending', p_limit: 50, p_offset: 2000 }))) }
    const med = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
    const memRes = await memOnce(), dbRes = await dbOnce()
    Object.assign(perf, { items: 5000, runs, before_inmemory_ms_median: med(mem), after_db_ms_median: med(dbt), after_db_pending_page41_ms_median: med(dbAll), before_inmemory_ms: mem, after_db_ms: dbt,
      before_payload_rows: 5000, after_payload_rows: dbRes.data.items.length })
    console.log('MÉRÉS', JSON.stringify(perf))
    ok(JSON.stringify(memRes.items.map(i => i.id)) === JSON.stringify(dbRes.data.items.map(i => i.id)) && memRes.total === dbRes.data.total, 'F9 mérés: 5000 tételnél azonos találat (előtte/utána)')
    ok(med(dbt) < med(mem), `F9 mérés: DB-oldali szűrés gyorsabb (medián ${med(dbt)} ms vs. ${med(mem)} ms)`)
  }
} catch (x) { ok(false, 'váratlan hiba', x.stack ?? x.message) }
finally {
  try {
    await db.query('begin')
    for (const t of ['vk_validation_decisions:trg_vk_validation_decisions_append_only', 'vk_validation_events:trg_vk_validation_events_append_only']) { const [tb, tr] = t.split(':'); await db.query(`alter table ${tb} disable trigger ${tr}`) }
    for (const b of batchIds) {
      await db.query('delete from vk_validation_events where batch_id=$1', [b])
      await db.query('delete from vk_validation_decisions where item_id in (select id from vk_validation_items where batch_id=$1)', [b])
      await db.query('delete from vk_validation_items where batch_id=$1', [b]); await db.query('delete from vk_validation_batches where id=$1', [b])
    }
    for (const t of ['vk_validation_decisions:trg_vk_validation_decisions_append_only', 'vk_validation_events:trg_vk_validation_events_append_only']) { const [tb, tr] = t.split(':'); await db.query(`alter table ${tb} enable trigger ${tr}`) }
    await db.query('delete from vk_validation_experts where user_id=$1', [U.expert?.id ?? '00000000-0000-0000-0000-000000000000'])
    await db.query('commit')
  } catch (x) { await db.query('rollback').catch(() => {}); console.error('takarítás:', x.message) }
  for (const u of Object.values(U)) if (!u.deleted) { const d = await admin.auth.admin.deleteUser(u.id); if (d.error) console.error('fióktörlés:', d.error.message) }
  await db.end()
}
if (OUT) writeFileSync(OUT, JSON.stringify({ suite: 'W2 F12+F9 DB/RLS', at: new Date().toISOString(), pass: n - fail, total: n, perf, results }, null, 2))
console.log(`\nW2 F12 + F9 DB/RLS: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})`)
process.exit(fail ? 1 : 0)
