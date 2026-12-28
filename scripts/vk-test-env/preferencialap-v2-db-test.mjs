#!/usr/bin/env node
/**
 * F19 – Preferencialap 2.0 DB/RLS negatív tesztek a VALÓDI helyi Postgres + PostgREST ellen (csak helyi).
 *   VK_TEST_TARGET=local node scripts/vk-test-env/preferencialap-v2-db-test.mjs [--out=<json>]
 * Más felhasználó, anon, lejárt, visszavont, rotált token, visszavont hozzájárulás, közvetlen megosztási mező-írás,
 * idegen karrierprofil, tartalomváltozás megosztott lapon. Szintetikus fiókok (@e2e.invalid), a végén törlődnek.
 * Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { writeFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)
const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const admin = createClient(api, svc, { auth: { persistSession: false } })
const anon = createClient(api, anonKey, { auth: { persistSession: false } })
let fail = 0; const results = []
const ok = (c, name, why = '') => { results.push({ name, pass: !!c }); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const tag = `vkc1pl-${Date.now()}`, uids = []
async function mkUser(label, consent = true) {
  const email = `${tag}-${label}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error
  uids.push(data.user.id)
  const c = createClient(api, anonKey, { auth: { persistSession: false } })
  const si = await c.auth.signInWithPassword({ email, password }); if (si.error) throw si.error
  const evs = consent ? ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given'] : ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed']
  for (const e of evs) { const r = await c.rpc('vk_record_legal_event', { p_event_type: e }); if (r.error) throw new Error(e + ': ' + r.error.message) }
  let cp = null
  if (consent) cp = (await c.from('career_profiles').insert({ user_id: data.user.id }).select('id').single()).data
  return { id: data.user.id, c, cp: cp?.id }
}
const getShared = async tok => { const r = await anon.rpc('vk_get_shared_preference_document', { p_token: tok }); return r.error ? { err: r.error } : (r.data ?? [])[0] ?? null }
const V2 = (u, extra = {}) => ({ user_id: u.id, career_profile_id: u.cp, title_hu: 'Szintetikus lap', generated_text_hu: 'Szintetikus lap\n\nKommunikáció\n• Írásos kommunikáció: szívesen.', selected_dimension_codes: ['comm_written'], share_items: ['kommunikacio'], own_texts: { kommunikacio: 'Saját szöveg' }, template_version: 2, ...extra })

try {
  const a = await mkUser('a'), b = await mkUser('b'), noConsent = await mkUser('nc', false)

  // 1) mentés 2.0 mezőkkel
  const ins = await a.c.from('work_preference_documents').insert(V2(a)).select('id, share_items, own_texts, template_version, is_shared').single()
  ok(!ins.error && ins.data.template_version === 2 && ins.data.share_items[0] === 'kommunikacio' && ins.data.is_shared === false, 'tulajdonos: 2.0 lap mentése (share_items, own_texts, template_version), alapból privát', ins.error?.message)
  const docId = ins.data.id

  // 2–4) közvetlen megosztási mező-írás és idegen karrierprofil tiltva
  const u1 = await a.c.from('work_preference_documents').update({ is_shared: true, share_token: crypto.randomUUID(), share_expires_at: '2099-01-01T00:00:00Z' }).eq('id', docId).select('id')
  ok(!!u1.error && /share_fields_rpc_only/.test(u1.error.message), 'tulajdonos sem állíthat közvetlenül tokent/lejáratot (csak a naplózott RPC-n át)', u1.error?.message ?? 'nincs hiba')
  const u2 = await a.c.from('work_preference_documents').insert(V2(a, { is_shared: true, share_token: crypto.randomUUID() }))
  ok(!!u2.error && /share_fields_rpc_only/.test(u2.error.message), 'megosztott állapotú lap közvetlen beszúrása tiltva', u2.error?.message ?? 'nincs hiba')
  const u3 = await a.c.from('work_preference_documents').insert(V2(a, { career_profile_id: b.cp }))
  ok(!!u3.error, 'idegen karrierprofilhoz nem köthető lap', u3.error?.message ?? 'nincs hiba')
  const u4 = await a.c.from('work_preference_documents').insert(V2(a, { share_items: Array.from({ length: 11 }, (_, i) => `t${i}`) }))
  ok(!!u4.error, 'alakkorlát: legfeljebb 10 téma (CHECK)', u4.error?.message ?? 'nincs hiba')

  // 5) hozzájárulás nélkül nincs lap
  const nc = await noConsent.c.from('work_preference_documents').insert({ user_id: noConsent.id, career_profile_id: a.cp, title_hu: 'x', generated_text_hu: 'x' })
  ok(!!nc.error, 'személyre szabási hozzájárulás nélkül nem menthető lap', nc.error?.message ?? 'nincs hiba')

  // 6) más felhasználó
  const bSel = await b.c.from('work_preference_documents').select('id').eq('id', docId)
  ok(!bSel.error && bSel.data.length === 0, 'más felhasználó nem látja a lapot')
  const bUpd = await b.c.from('work_preference_documents').update({ title_hu: 'Feltört' }).eq('id', docId).select('id')
  ok((bUpd.data ?? []).length === 0, 'más felhasználó nem módosíthatja')
  const bShare = await b.c.rpc('vk_share_preference_document', { p_document_id: docId })
  ok(!!bShare.error, 'más felhasználó nem oszthatja meg (not_found)', bShare.error?.message ?? 'nincs hiba')
  const bDel = await b.c.from('work_preference_documents').delete().eq('id', docId).select('id')
  ok((bDel.data ?? []).length === 0, 'más felhasználó nem törölheti')

  // 7) anon
  const anSel = await anon.from('work_preference_documents').select('id').limit(5)
  ok((anSel.data ?? []).length === 0, 'anon közvetlenül semmit nem lát a táblából')
  const anShare = await anon.rpc('vk_share_preference_document', { p_document_id: docId })
  ok(!!anShare.error, 'anon nem hívhatja a megosztási RPC-t', anShare.error?.message ?? 'nincs hiba')

  // 8) megosztás + olvasás tokennel (csak a megjelenítéshez szükséges mezők)
  const s1 = await a.c.rpc('vk_share_preference_document', { p_document_id: docId })
  const tok1 = s1.data?.share_token
  const days = (new Date(s1.data?.share_expires_at) - Date.now()) / 86400000
  ok(!s1.error && tok1 && days > 6.9 && days <= 7.01, 'megosztás: új token, 7 napos szerveroldali lejárat', s1.error?.message)
  const r1 = await getShared(tok1)
  ok(r1 && r1.title_hu === 'Szintetikus lap' && !('user_id' in r1) && !('share_token' in r1) && !('own_texts' in r1), 'tokennel olvasható; tulajdonos-azonosító, token és nyers saját szöveg-mező nem kerül ki', JSON.stringify(r1))
  const bRev = await b.c.rpc('vk_revoke_preference_share', { p_document_id: docId })
  ok(!!(await getShared(tok1)), 'más felhasználó visszavonási kísérlete nem érinti a megosztást', bRev.error?.message)

  // 9) tokenrotáció
  const s2 = await a.c.rpc('vk_share_preference_document', { p_document_id: docId }); const tok2 = s2.data?.share_token
  ok(tok2 && tok2 !== tok1 && (await getShared(tok1)) === null && !!(await getShared(tok2)), 'új link: a régi token azonnal érvénytelen, az új működik')

  // 10) tartalomváltozás megosztott lapon → automatikus visszavonás + napló
  const before = (await db.query(`select count(*)::int n from vk_legal_events where user_id=$1 and event_type='share_revoked'`, [a.id])).rows[0].n
  const upd = await a.c.from('work_preference_documents').update({ generated_text_hu: 'Szintetikus lap\n\nMódosított tartalom' }).eq('id', docId).select('is_shared, share_token').single()
  const after = (await db.query(`select count(*)::int n from vk_legal_events where user_id=$1 and event_type='share_revoked'`, [a.id])).rows[0].n
  ok(!upd.error && upd.data.is_shared === false && upd.data.share_token === null && (await getShared(tok2)) === null && after === before + 1,
    'a megosztott tartalom módosításakor a link megszűnik (a hozzájárulás a korábbi előnézetre szólt), naplózva', upd.error?.message)

  // 11) visszavonás
  const s3 = await a.c.rpc('vk_share_preference_document', { p_document_id: docId }); const tok3 = s3.data?.share_token
  await a.c.rpc('vk_revoke_preference_share', { p_document_id: docId })
  ok((await getShared(tok3)) === null, 'visszavont link: nem olvasható')

  // 12) lejárt
  const s4 = await a.c.rpc('vk_share_preference_document', { p_document_id: docId }); const tok4 = s4.data?.share_token
  await db.query(`begin; set local vk.pref_share_rpc = 'on'; update work_preference_documents set share_expires_at = now() - interval '1 minute' where id = $1; commit;`.replace('$1', `'${docId}'`))
  ok(!!tok4 && (await getShared(tok4)) === null, 'lejárt link: nem olvasható')
  const bad = await getShared('00000000-0000-4000-8000-000000000000')
  ok(bad === null, 'nem létező token: üres eredmény (nincs megkülönböztethető hiba)')

  // 13) üres lap nem osztható meg
  const empty = await a.c.from('work_preference_documents').insert(V2(a, { generated_text_hu: '' })).select('id').single()
  const se = await a.c.rpc('vk_share_preference_document', { p_document_id: empty.data.id })
  ok(!!se.error, 'üres tartalmú lap nem osztható meg', se.error?.message ?? 'nincs hiba')

  // 14) visszavont hozzájárulás
  const s5 = await a.c.rpc('vk_share_preference_document', { p_document_id: docId }); const tok5 = s5.data?.share_token
  ok(!!(await getShared(tok5)), 'visszavonás előtt a friss link működik')
  const w = await a.c.rpc('vk_withdraw_personalization')
  const left = (await db.query(`select count(*)::int n from work_preference_documents where user_id=$1`, [a.id])).rows[0].n
  ok(!w.error && (await getShared(tok5)) === null && left === 0, 'visszavont hozzájárulás: a link nem működik, a lapok törlődtek', w.error?.message)
  const reshare = await a.c.rpc('vk_share_preference_document', { p_document_id: docId })
  ok(!!reshare.error, 'visszavont hozzájárulás után nem lehet megosztani', reshare.error?.message ?? 'nincs hiba')
} catch (e) {
  ok(false, 'futási hiba', e?.message ?? String(e))
} finally {
  for (const id of uids) await admin.auth.admin.deleteUser(id).catch(() => {})
  await db.end()
}
console.log(`\n${results.length - fail}/${results.length} PASS`)
if (out) writeFileSync(out, JSON.stringify({ tag, at: new Date().toISOString(), results }, null, 2))
process.exit(fail ? 1 : 0)
