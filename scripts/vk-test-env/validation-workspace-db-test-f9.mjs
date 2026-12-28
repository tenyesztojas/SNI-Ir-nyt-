#!/usr/bin/env node
/**
 * F9 szakértői munkafelület – valódi Postgres + PostgREST (RLS) teszt az ellenőrzött CSV-importhoz és a hozzáférési határokhoz.
 * CSAK helyi Docker-Supabase.   VK_TEST_TARGET=local … node scripts/vk-test-env/validation-workspace-db-test-f9.mjs
 * Lefedi: nem szakértő nem lát/ír importot és döntést; más szakértő importja nem látható és nem alkalmazható; az import tartalma
 * nem írható át, nem törölhető; alkalmazás egy tranzakcióban; ismételt import (azonos fájl-hash) elutasítva; megszakított import
 * (hibás sor a közepén) nem hagy félkész állapotot; hibás sort tartalmazó / lezárt / elvetett előnézet nem alkalmazható;
 * döntések append-only; a szakértő NEM fér hozzá felhasználói személyes profilokhoz (negatív teszt).
 * Szintetikus fiókok (@e2e.invalid) és saját csomag; a végén csak a saját adatát törli. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { assertKarrierTestTarget, need } from './_guard.mjs'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env
const dbUrl = need(env, 'VK_TEST_DB_URL'), api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY')
assertKarrierTestTarget({ env, urls: [dbUrl, api] })
const { createClient } = await import('@supabase/supabase-js')
const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
let fail = 0, n = 0
const ok = (c, name, why = '') => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const denied = r => !!r.error && /42501|permission denied|row-level security|nincs szakértői|nem található/i.test(`${r.error.code} ${r.error.message}`)
const p0001 = (r, re) => !!r.error && r.error.code === 'P0001' && (!re || re.test(r.error.message))
const admin = createClient(api, svc, { auth: { persistSession: false } })
const tag = `vkf9ws-${Date.now()}`
const users = {}
async function mkUser(role) {
  const email = `${tag}-${role}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error
  const c = createClient(api, anonKey, { auth: { persistSession: false } })
  const si = await c.auth.signInWithPassword({ email, password }); if (si.error) throw si.error
  users[role] = { id: data.user.id, c }
}
const sha = ch => ch.repeat(64)
const batchIds = []
async function mkBatch(code, nItems) {
  const id = (await db.query(`insert into vk_validation_batches (code, title_hu, dataset_id, dataset_version, package_sha256) values ($1,'F9 munkafelület DB-teszt','vk-szint','0.6.0',$2) returning id`, [code, sha('0')])).rows[0].id
  batchIds.push(id)
  const ids = []
  for (let k = 0; k < nItems; k++) {
    ids.push((await db.query(`insert into vk_validation_items (batch_id,item_key,item_type,job_family_slug,sub_dimension_code,proposed_value,data_status,provenance_kind,source_id,source_element,transformation,uncertainty,row_checksum)
      values ($1,$2,'environment',$3,'env_noise','3','value','source_transformed','onet','4.C.2.a.1.a','onet_cx_band_v1','low',$4) returning id`,
      [id, (0xf9000 + k).toString(16).padStart(12, '0'), k % 2 ? 'szint-irodai' : 'szint-raktar', (0xabc00 + k).toString(16).padStart(16, '0')])).rows[0].id)
  }
  return { id, ids }
}
const decisionsOf = async (itemIds) => Number((await db.query('select count(*) from vk_validation_decisions where item_id = any($1::uuid[])', [itemIds])).rows[0].count)
const row = (item_id, decision, extra = {}) => ({ item_id, item_key: 'x', decision, proposed_value: null, rationale: null, source_note: null, ...extra })

try {
  for (const r of ['admin', 'expert', 'expert2', 'outsider', 'person']) await mkUser(r)
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [users.admin.id])
  await db.query(`insert into vk_validation_experts (user_id, competences, granted_by) values ($1,'{environment}',$3), ($2,'{environment}',$3)`, [users.expert.id, users.expert2.id, users.admin.id])
  const A = await mkBatch(`${tag}-a`, 8), B = await mkBatch(`${tag}-b`, 2)
  const insImport = (who, o) => users[who].c.from('vk_validation_imports').insert({ batch_id: A.id, expert_user_id: users[who].id, file_sha256: sha('1'), file_name: 'teszt.csv', rows: [], ...o }).select('id, status').single()

  // ── hozzáférés: nem szakértő / anon ──
  const an = createClient(api, anonKey, { auth: { persistSession: false } })
  const a1 = await an.from('vk_validation_imports').select('id').limit(1)
  ok(!!a1.error || a1.data.length === 0, 'anon: importnapló nem olvasható')
  const a2 = await an.rpc('vk_validation_apply_import', { p_import_id: '00000000-0000-4000-8000-000000000000' })
  ok(!!a2.error, 'anon: az alkalmazó függvény nem hívható', JSON.stringify(a2.error))
  const o1 = await insImport('outsider', { file_sha256: sha('2') })
  ok(denied(o1), 'nem szakértő nem hozhat létre importelőnézetet', JSON.stringify(o1.error))
  const o2 = await users.outsider.c.from('vk_validation_items').select('id').eq('batch_id', A.id)
  ok(!o2.error && o2.data.length === 0, 'nem szakértő: 0 tétel látható')
  const o3 = await users.outsider.c.from('vk_validation_decisions').insert({ item_id: A.ids[0], expert_user_id: users.outsider.id, decision: 'JOVAHAGY' })
  ok(denied(o3), 'nem szakértő nem írhat döntést', JSON.stringify(o3.error))
  const o4 = await users.outsider.c.rpc('vk_validation_bulk_decide', { p_item_ids: [A.ids[0], A.ids[1]], p_decision: 'ELUTASIT', p_rationale: 'kívülálló próbája' })
  ok(!!o4.error && (await decisionsOf(A.ids)) === 0, 'nem szakértő tömeges döntése elutasítva, nincs döntés')

  // ── előnézet létrehozása: csak saját néven, csak preview állapotban ──
  const forged = await users.expert.c.from('vk_validation_imports').insert({ batch_id: A.id, expert_user_id: users.expert2.id, file_sha256: sha('3'), rows: [] })
  ok(denied(forged), 'szakértő nem hozhat létre importot más szakértő nevében', JSON.stringify(forged.error))
  const preApplied = await insImport('expert', { file_sha256: sha('4'), status: 'applied', applied_at: new Date().toISOString(), applied_count: 1 })
  ok(denied(preApplied) || (preApplied.data?.status === 'preview' && (await db.query('select applied_count, applied_at from vk_validation_imports where id=$1', [preApplied.data.id])).rows[0].applied_count === null),
    'előnézet nem hozható létre közvetlenül „applied” állapotban (a szerver preview-ra kényszeríti)', JSON.stringify(preApplied))

  // ── sikeres, tranzakciós alkalmazás ──
  const good = await insImport('expert', { rows: [row(A.ids[0], 'JOVAHAGY'), row(A.ids[1], 'MODOSIT', { proposed_value: 2, rationale: 'csendesebb a jellemző munkahely' }), row(A.ids[2], 'NEM_MEGHATAROZHATO', { rationale: 'munkahelyfüggő' }), row(A.ids[3], 'TOVABBI_INFO', { rationale: 'forrás horgonyait ellenőrizni' })] })
  ok(!good.error && good.data.status === 'preview', 'szakértő: saját előnézet létrehozva (preview)', JSON.stringify(good.error))
  ok((await decisionsOf(A.ids)) === 0, 'előnézet után még SEMMI nem mentődött')
  const other = await users.expert2.c.from('vk_validation_imports').select('id').eq('id', good.data.id)
  ok(!other.error && other.data.length === 0, 'másik szakértő nem látja az előnézetet')
  const otherApply = await users.expert2.c.rpc('vk_validation_apply_import', { p_import_id: good.data.id })
  ok(denied(otherApply) && (await decisionsOf(A.ids)) === 0, 'másik szakértő nem alkalmazhatja', JSON.stringify(otherApply.error))
  const adminSees = await users.admin.c.from('vk_validation_imports').select('id').eq('id', good.data.id)
  ok(!adminSees.error && adminSees.data.length === 1, 'admin olvashatja az importnaplót (felügyelet)')
  const upd = await users.expert.c.from('vk_validation_imports').update({ status: 'applied' }).eq('id', good.data.id).select('id')
  ok(!!upd.error || upd.data.length === 0, 'kliensről az import állapota nem írható át')
  const del = await users.expert.c.from('vk_validation_imports').delete().eq('id', good.data.id).select('id')
  ok(!!del.error || del.data.length === 0, 'kliensről az import nem törölhető')
  let tamper = null; try { await db.query(`update vk_validation_imports set rows='[]' where id=$1`, [good.data.id]) } catch (e) { tamper = e.code }
  ok(tamper === '42501', 'az előnézet tartalma még DB-tulajdonosként sem írható át (trigger)', `kód: ${tamper}`)
  const ap = await users.expert.c.rpc('vk_validation_apply_import', { p_import_id: good.data.id })
  ok(!ap.error && ap.data === 4, 'alkalmazás megerősítés után: 4 döntés egy lépésben', JSON.stringify(ap.error))
  const dec = (await db.query('select decision, proposed_value, via_bulk, version from vk_validation_decisions where item_id = any($1::uuid[]) and expert_user_id=$2 order by decision', [A.ids, users.expert.id])).rows
  ok(dec.length === 4 && dec.find(d => d.decision === 'MODOSIT')?.proposed_value === 2 && dec.every(d => !d.via_bulk && d.version === 1), 'a mentett döntések tartalma helyes (MODOSIT új értékkel, v1)', JSON.stringify(dec))
  const ev = (await db.query(`select count(*) from vk_validation_events where item_id = any($1::uuid[]) and event_type='decision_created'`, [A.ids])).rows[0].count
  ok(Number(ev) === 4, 'minden importált döntés naplózva az eseménynaplóban')
  const st = (await db.query('select status, applied_count, applied_at is not null as at from vk_validation_imports where id=$1', [good.data.id])).rows[0]
  ok(st.status === 'applied' && st.applied_count === 4 && st.at, 'az import állapota: applied, 4 döntés')
  const du = await users.expert.c.from('vk_validation_decisions').update({ decision: 'ELUTASIT' }).eq('item_id', A.ids[0]).select('id')
  ok(!!du.error || du.data.length === 0, 'a döntések append-only maradnak (kliensről nem módosíthatók)')

  // ── ismételt alkalmazás / ismételt import ──
  ok(p0001(await users.expert.c.rpc('vk_validation_apply_import', { p_import_id: good.data.id }), /már le van zárva/), 'ugyanaz az előnézet másodszor nem alkalmazható')
  const again = await insImport('expert', { rows: [row(A.ids[4], 'JOVAHAGY')] })
  ok(!again.error, 'azonos hash-sel új előnézet létrehozható (a felület ezt már előbb jelzi), de…')
  ok(p0001(await users.expert.c.rpc('vk_validation_apply_import', { p_import_id: again.data.id }), /már betöltötted/) && (await decisionsOf([A.ids[4]])) === 0, '…ismételt import (azonos fájl-hash) alkalmazása elutasítva, semmi nem mentődött')
  const e2same = await insImport('expert2', { rows: [row(A.ids[5], 'JOVAHAGY')] })
  ok(!e2same.error && !(await users.expert2.c.rpc('vk_validation_apply_import', { p_import_id: e2same.data.id })).error, 'ugyanaz a fájl-hash másik szakértőnél független (a védelem szakértőnkénti)')

  // ── megszakított import: hiba a közepén → semmi nem marad ──
  const before = await decisionsOf(A.ids)
  const broken = await insImport('expert', { file_sha256: sha('5'), rows: [row(A.ids[6], 'JOVAHAGY'), row(A.ids[7], 'ELUTASIT' /* indoklás nélkül → guard hiba */), row(A.ids[5], 'JOVAHAGY')] })
  const br = await users.expert.c.rpc('vk_validation_apply_import', { p_import_id: broken.data.id })
  ok(p0001(br, /indoklás kötelező/), 'megszakított import: a 2. sor hibája megszakítja az alkalmazást', JSON.stringify(br.error))
  ok((await decisionsOf(A.ids)) === before, 'megszakított import: az 1. (érvényes) sor sem mentődött – nincs félkész állapot')
  ok((await db.query('select status from vk_validation_imports where id=$1', [broken.data.id])).rows[0].status === 'preview', 'megszakított import: az előnézet változatlanul preview (nem jelölt alkalmazottnak)')
  const foreign = await insImport('expert', { file_sha256: sha('6'), rows: [row(A.ids[6], 'JOVAHAGY'), row(B.ids[0], 'JOVAHAGY')] })
  ok(p0001(await users.expert.c.rpc('vk_validation_apply_import', { p_import_id: foreign.data.id }), /más csomaghoz/) && (await decisionsOf([A.ids[6], B.ids[0]])) === 0, 'más csomag tétele az importban → teljes elutasítás, semmi nem mentődött')
  const withErr = await insImport('expert', { file_sha256: sha('7'), rows: [row(A.ids[6], 'JOVAHAGY')], errors: [{ line: 3, itemKey: 'x', message: 'hibás' }], error_count: 1 })
  ok(p0001(await users.expert.c.rpc('vk_validation_apply_import', { p_import_id: withErr.data.id }), /hibás sort/), 'hibás sort tartalmazó előnézet nem alkalmazható')
  const backdated = await insImport('expert', { file_sha256: sha('b'), rows: [], created_at: '2020-01-01T00:00:00Z' })
  const bd = (await db.query('select created_at > now() - interval \'1 minute\' as fresh from vk_validation_imports where id=$1', [backdated.data.id])).rows[0]
  ok(bd?.fresh === true, 'a kliens nem állíthatja be az előnézet időbélyegét (a szerver now()-t ír)')
  const staleId = (await db.query(`insert into vk_validation_imports (batch_id, expert_user_id, file_sha256, rows, created_at) values ($1,$2,$3,$4,now() - interval '3 hours') returning id`,
    [A.id, users.expert.id, sha('8'), JSON.stringify([row(A.ids[6], 'JOVAHAGY')])])).rows[0].id
  ok(p0001(await users.expert.c.rpc('vk_validation_apply_import', { p_import_id: staleId }), /elavult/), '2 óránál régebbi előnézet nem alkalmazható')

  // ── elvetés ──
  const cx = await insImport('expert', { file_sha256: sha('9'), rows: [row(A.ids[6], 'JOVAHAGY')] })
  ok((await users.expert2.c.rpc('vk_validation_cancel_import', { p_import_id: cx.data.id })).data === false, 'másik szakértő nem vetheti el az előnézetet')
  ok((await users.expert.c.rpc('vk_validation_cancel_import', { p_import_id: cx.data.id })).data === true, 'saját előnézet elvethető')
  ok(p0001(await users.expert.c.rpc('vk_validation_apply_import', { p_import_id: cx.data.id }), /le van zárva/) && (await decisionsOf([A.ids[6]])) === 0, 'elvetett előnézet nem alkalmazható')

  // ── lezárt csomag ──
  const lateImp = await insImport('expert', { file_sha256: sha('a'), rows: [row(A.ids[6], 'JOVAHAGY')] })
  await db.query(`update vk_validation_batches set status='closed' where id=$1`, [A.id])
  ok(p0001(await users.expert.c.rpc('vk_validation_apply_import', { p_import_id: lateImp.data.id }), /lezárva/), 'lezárt csomagba nem lehet importot alkalmazni')
  await db.query(`update vk_validation_batches set status='open' where id=$1`, [A.id])

  // ── szakértő ≠ hozzáférés személyes profilokhoz (negatív teszt) ──
  const p = users.person
  for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given']) { const r = await p.c.rpc('vk_record_legal_event', { p_event_type: e }); if (r.error) throw new Error(`${e}: ${r.error.message}`) }
  const cp = await p.c.from('career_profiles').insert({ user_id: p.id }).select('id').single(); if (cp.error) throw new Error(`career_profiles: ${cp.error.message}`)
  const cpd = await p.c.from('career_profile_dimensions').insert({ career_profile_id: cp.data.id, sub_dimension_code: 'env_noise', preferred_max_value: 2, acceptable_max_value: 3 }); if (cpd.error) throw new Error(`cpd: ${cpd.error.message}`)
  const ownCheck = await p.c.from('career_profiles').select('id').eq('user_id', p.id)
  ok(!ownCheck.error && ownCheck.data.length === 1, 'kontroll: a felhasználó a saját profilját látja (a negatív teszt nem üres táblán fut)')
  const personal = [
    ['profiles', q => q.select('id').eq('id', p.id)],
    ['career_profiles', q => q.select('id').eq('user_id', p.id)],
    ['career_profile_dimensions', q => q.select('career_profile_id').eq('career_profile_id', cp.data.id)],
    ['career_interests', q => q.select('id').eq('user_id', p.id)],
    ['vk_compatibility_results', q => q.select('id').eq('user_id', p.id)],
    ['vk_consent_state', q => q.select('user_id').eq('user_id', p.id)],
    ['vk_legal_events', q => q.select('user_id').eq('user_id', p.id)],
    ['vk_pilot_participants', q => q.select('user_id').eq('user_id', p.id)],
    ['vk_pilot_feedback', q => q.select('user_id').eq('user_id', p.id)],
  ]
  for (const [t, f] of personal) {
    const r = await f(users.expert.c.from(t))
    ok(!!r.error || r.data.length === 0, `szakértő: ${t} – más felhasználó személyes adata nem olvasható`, JSON.stringify(r.error ?? r.data))
  }
  const w = await users.expert.c.from('career_profiles').update({ updated_at: new Date().toISOString() }).eq('user_id', p.id).select('id')
  ok(!!w.error || w.data.length === 0, 'szakértő: más felhasználó profilja nem írható')
  const ex = await users.expert.c.from('vk_validation_experts').select('user_id')
  ok(!ex.error && ex.data.length === 1 && ex.data[0].user_id === users.expert.id, 'szakértő: a többi szakértő jogosultsági rekordját sem látja (csak a sajátját)')
  const itemCols = await users.expert.c.from('vk_validation_items').select('*').eq('batch_id', A.id).limit(1)
  ok(!itemCols.error && !Object.keys(itemCols.data[0] ?? {}).some(k => /user|email|name|phone/i.test(k) && k !== 'created_at'), 'validációs tétel nem tartalmaz felhasználói személyes mezőt')
} catch (e) { ok(false, 'váratlan hiba', e.stack ?? e.message) }
finally {
  // takarítás: csak a saját, szintetikus adat (append-only triggerek tranzakción belül, ideiglenesen kikapcsolva)
  try {
    await db.query('begin')
    for (const t of ['vk_validation_decisions:trg_vk_validation_decisions_append_only', 'vk_validation_events:trg_vk_validation_events_append_only', 'vk_validation_imports:trg_vk_validation_import_guard']) { const [tb, tr] = t.split(':'); await db.query(`alter table ${tb} disable trigger ${tr}`) }
    for (const b of batchIds) {
      await db.query('delete from vk_validation_imports where batch_id=$1', [b])
      await db.query('delete from vk_validation_events where batch_id=$1', [b])
      await db.query('delete from vk_validation_decisions where item_id in (select id from vk_validation_items where batch_id=$1)', [b])
      await db.query('delete from vk_validation_items where batch_id=$1', [b]); await db.query('delete from vk_validation_batches where id=$1', [b])
    }
    for (const t of ['vk_validation_decisions:trg_vk_validation_decisions_append_only', 'vk_validation_events:trg_vk_validation_events_append_only', 'vk_validation_imports:trg_vk_validation_import_guard']) { const [tb, tr] = t.split(':'); await db.query(`alter table ${tb} enable trigger ${tr}`) }
    await db.query('delete from vk_validation_experts where user_id = any($1::uuid[])', [Object.values(users).map(u => u.id)])
    await db.query('commit')
  } catch (e) { await db.query('rollback').catch(() => {}); console.error('takarítás:', e.message) }
  for (const u of Object.values(users)) await admin.auth.admin.deleteUser(u.id).catch(() => {})
  await db.end()
}
console.log(`\nF9 MUNKAFELÜLET DB/RLS-TESZT: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})`)
process.exit(fail ? 1 : 0)
