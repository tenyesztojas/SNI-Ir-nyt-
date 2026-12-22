#!/usr/bin/env node
/**
 * F9 – szakértői validációs rendszer: valódi DB + PostgREST (RLS) teszt, CSAK helyi Docker-Supabase.
 *   VK_TEST_TARGET=local … node scripts/vk-test-env/validation-db-test.mjs --package=<v0.6 json>
 * Szintetikus fiókok (admin / szakértő / kívülálló) a helyi GoTrue-ban; a végén törli őket és a tesztcsomagot.
 * Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { readFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { itemsFromPackage } from './validation-batch-import.mjs'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env
const dbUrl = need(env, 'VK_TEST_DB_URL'), api = need(env, 'VK_TEST_SUPABASE_URL'), anon = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY')
assertKarrierTestTarget({ env, urls: [dbUrl, api] })
const pkgFile = process.argv.find(a => a.startsWith('--package='))?.slice(10)
if (!pkgFile) { console.error('--package= kötelező'); process.exit(2) }
const { createClient } = await import('@supabase/supabase-js')
const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
let fail = 0, n = 0
const ok = (c, name, why = '') => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const denied = r => !!r.error && /42501|permission denied|row-level security|nincs szakértői|szerzője/i.test(`${r.error.code} ${r.error.message}`)
const p0001 = (r, re) => !!r.error && r.error.code === 'P0001' && (!re || re.test(r.error.message))
const admin = createClient(api, svc, { auth: { persistSession: false } })
const tag = `vkval-${Date.now()}`
const users = {}
async function mkUser(role) {
  const email = `${tag}-${role}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error
  const c = createClient(api, anon, { auth: { persistSession: false } })
  const si = await c.auth.signInWithPassword({ email, password }); if (si.error) throw si.error
  users[role] = { id: data.user.id, c }
}
let batchId
try {
  for (const r of ['admin', 'expert', 'outsider']) await mkUser(r)
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [users.admin.id])
  // tesztcsomag (a valódi importáló logikájával) + kiegészítő tételek a negatív esetekhez
  const data = JSON.parse(readFileSync(pkgFile, 'utf8'))
  const { VKMM_SUB_DIMENSIONS } = await import(new URL('../../lib/vedett-karrier/seed/vkmm-seed.ts', import.meta.url).href)
  const items = itemsFromPackage(data, VKMM_SUB_DIMENSIONS, () => 2)
  batchId = (await db.query(`insert into vk_validation_batches (code, title_hu, dataset_id, dataset_version, package_sha256) values ($1,'F9 teszt',$2,$3,$4) returning id`,
    [tag, data.dataset.id, data.dataset.version, '0'.repeat(64)])).rows[0].id
  for (const it of items) { const k = Object.keys(it); await db.query(`insert into vk_validation_items (batch_id, ${k.join(',')}) values ($1, ${k.map((_, i) => `$${i + 2}`).join(',')})`, [batchId, ...Object.values(it)]) }
  const extra = async (key, status, unc, kind, code = 'env_light') => (await db.query(`insert into vk_validation_items (batch_id,item_key,item_type,job_family_slug,sub_dimension_code,proposed_value,data_status,provenance_kind,uncertainty,row_checksum)
    values ($1,$2,'environment','szint',$7,$3,$4,$5,$6,'0123456789abcdef') returning id`, [batchId, key, status === 'value' ? '3' : null, status, kind, unc, code])).rows[0].id
  const unknownId = await extra('aaaaaaaaaaa1', 'unknown', null, 'unknown')
  const highId = await extra('aaaaaaaaaaa2', 'value', 'high', 'source_transformed')
  const ids = (await db.query(`select id, sub_dimension_code from vk_validation_items where batch_id=$1 and item_key ~ '^[0-9a-f]{12}$' and item_key not like 'aaaa%' and item_type = 'environment' order by item_key`, [batchId])).rows
  const anyId = ids[0].id
  ok(items.length > 0, `tesztcsomag betöltve (${items.length} tétel az importáló logikájával)`)

  // jogosultság
  const an = createClient(api, anon, { auth: { persistSession: false } })
  const ar = await an.from('vk_validation_items').select('id').limit(1)
  ok(!!ar.error || (ar.data ?? []).length === 0, 'anon: a tételek nem olvashatók')
  const o1 = await users.outsider.c.from('vk_validation_items').select('id').limit(5)
  ok(!o1.error && o1.data.length === 0, 'kívülálló bejelentkezett felhasználó: 0 tétel (fail-closed)')
  const o2 = await users.outsider.c.from('vk_validation_experts').insert({ user_id: users.outsider.id, granted_by: users.outsider.id })
  ok(denied(o2), 'kívülálló nem adhat magának szakértői jogot', JSON.stringify(o2.error))
  const o3 = await users.outsider.c.from('vk_validation_decisions').insert({ item_id: anyId, expert_user_id: users.outsider.id, decision: 'JOVAHAGY' })
  ok(denied(o3), 'kívülálló nem dönthet', JSON.stringify(o3.error))
  const e0 = await users.expert.c.from('vk_validation_items').select('id').limit(1)
  ok(!e0.error && e0.data.length === 0, 'jogosultság előtt a leendő szakértő sem lát semmit (nincs automatikus jog)')
  const g = await users.admin.c.from('vk_validation_experts').insert({ user_id: users.expert.id, granted_by: users.admin.id, competences: ['environment'] })
  ok(!g.error, 'admin explicit módon szakértői jogot ad', JSON.stringify(g.error))
  const e1 = await users.expert.c.from('vk_validation_items').select('id', { count: 'exact', head: true }).eq('batch_id', batchId)
  ok(!e1.error && e1.count === items.length + 2, `szakértő látja a csomag tételeit (${e1.count})`)

  // döntések
  const ins = (row, who = 'expert') => users[who].c.from('vk_validation_decisions').insert({ expert_user_id: users[who].id, ...row }).select('version').single()
  const d1 = await ins({ item_id: anyId, decision: 'JOVAHAGY' })
  ok(!d1.error && d1.data.version === 1, 'JOVAHAGY → 1. verzió', JSON.stringify(d1.error))
  const d2 = await ins({ item_id: anyId, decision: 'TOVABBI_INFO', rationale: 'a forrás horgonyait még ellenőrizni kell' })
  ok(!d2.error && d2.data.version === 2, 'új döntés = új verzió (2), a korábbi megmarad', JSON.stringify(d2.error))
  const cur = await users.expert.c.from('vk_validation_current_decisions').select('decision,version').eq('item_id', anyId).single()
  ok(!cur.error && cur.data.version === 2 && cur.data.decision === 'TOVABBI_INFO', 'aktuális döntés nézet: a legutóbbi verzió')
  const forged = await users.expert.c.from('vk_validation_decisions').insert({ item_id: anyId, expert_user_id: users.admin.id, decision: 'JOVAHAGY' })
  ok(denied(forged), 'más nevében nem lehet dönteni', JSON.stringify(forged.error))
  const up = await users.expert.c.from('vk_validation_decisions').update({ decision: 'ELUTASIT' }).eq('item_id', anyId).select('id')
  ok(!!up.error || up.data.length === 0, 'kliensről a döntés nem módosítható')
  let trig = null; try { await db.query(`update vk_validation_decisions set decision='ELUTASIT' where item_id=$1`, [anyId]) } catch (e) { trig = e.code }
  ok(trig === '42501', 'append-only: még adatbázis-tulajdonosként sem módosítható (trigger)', `kód: ${trig}`)
  let trig2 = null; try { await db.query(`delete from vk_validation_events where batch_id=$1`, [batchId]) } catch (e) { trig2 = e.code }
  ok(trig2 === '42501', 'eseménynapló append-only (törlés tiltva)', `kód: ${trig2}`)
  const ev = await users.expert.c.from('vk_validation_events').select('event_type').eq('item_id', anyId)
  ok(!ev.error && ev.data.length === 2 && ev.data.every(x => x.event_type === 'decision_created'), 'minden döntés naplózva (2 esemény)')

  // hibás / hiányos döntések
  ok(p0001(await ins({ item_id: anyId, decision: 'MODOSIT' }), /javasolt érték kötelező/), 'MODOSIT javasolt érték nélkül → elutasítva')
  ok(p0001(await ins({ item_id: anyId, decision: 'MODOSIT', proposed_value: 9, rationale: 'tartományon kívül' }), /értéktartomány/), 'MODOSIT tartományon kívüli értékkel → elutasítva')
  const mod = await ins({ item_id: ids.find(x => x.sub_dimension_code === 'env_noise').id, decision: 'MODOSIT', proposed_value: 2, rationale: 'csendesebb jellemző' })
  ok(!mod.error, 'MODOSIT érvényes értékkel és indoklással → elfogadva', JSON.stringify(mod.error))
  ok(p0001(await ins({ item_id: anyId, decision: 'ELUTASIT' }), /indoklás kötelező/), 'ELUTASIT indoklás nélkül → elutasítva')
  ok(p0001(await ins({ item_id: anyId, decision: 'JOVAHAGY', proposed_value: 3 }), /csak MODOSIT/), 'JOVAHAGY javasolt értékkel → elutasítva')
  ok(p0001(await ins({ item_id: unknownId, decision: 'JOVAHAGY' }), /ismeretlen/), 'érték nélküli (ismeretlen) tétel nem hagyható jóvá')
  ok(p0001(await ins({ item_id: highId, decision: 'JOVAHAGY' }), /forrásmegjegyzés/), 'magas bizonytalanságú tétel jóváhagyása forrásmegjegyzés nélkül → elutasítva')
  ok(!(await ins({ item_id: highId, decision: 'JOVAHAGY', source_note: 'helyszíni felmérés 2026' })).error, 'forrásmegjegyzéssel elfogadva')
  ok(!(await ins({ item_id: unknownId, decision: 'NEM_MEGHATAROZHATO', rationale: 'munkahelyfüggő' })).error, 'ismeretlen tétel: NEM_MEGHATAROZHATO indoklással')

  // tömeges döntés
  const bulk = (arr, dec = 'JOVAHAGY', why = 'azonos forrás és transzformáció, egyenként átnézve', who = 'expert') => users[who].c.rpc('vk_validation_bulk_decide', { p_item_ids: arr, p_decision: dec, p_rationale: why })
  const hetero = ids.slice(0, 2).map(x => x.id)
  ok(p0001(await bulk(hetero), /nem homogének/), 'tömeges döntés heterogén tételekre → elutasítva')
  ok(p0001(await bulk([anyId]), /2–200/), 'tömeges döntés 1 tételre → elutasítva')
  ok(p0001(await bulk(hetero, 'MODOSIT'), /tömegesen csak/), 'tömeges MODOSIT → elutasítva')
  ok(p0001(await bulk(hetero, 'JOVAHAGY', null), /indoklás/), 'tömeges döntés indoklás nélkül → elutasítva')
  const h2 = await extra('aaaaaaaaaaa3', 'value', 'medium', 'source_transformed', 'env_crowding'), h3 = await extra('aaaaaaaaaaa4', 'value', 'medium', 'source_transformed', 'env_crowding')
  const okb = await bulk([h2, h3])
  ok(!okb.error && okb.data === 2, 'homogén csoport (azonos aldimenzió, forráselem, transzformáció) → 2 döntés', JSON.stringify(okb.error))
  const bev = await users.expert.c.from('vk_validation_events').select('id').eq('event_type', 'bulk_decision').in('item_id', [h2, h3])
  ok(!bev.error && bev.data.length === 2, 'tömeges döntés tételenként naplózva')
  ok(!!(await bulk([h2, h3], 'JOVAHAGY', 'x x x', 'outsider')).error, 'kívülálló nem hívhat tömeges döntést')

  // lezárt csomag
  await db.query(`update vk_validation_batches set status='closed' where id=$1`, [batchId])
  ok(p0001(await ins({ item_id: anyId, decision: 'JOVAHAGY' }), /lezárva/), 'lezárt csomagra nem lehet dönteni')
  let itemUpd = null; try { await db.query(`update vk_validation_items set proposed_value='1' where id=$1`, [anyId]) } catch (e) { itemUpd = e.code }
  ok(itemUpd === '42501', 'a tétel forrásadata betöltés után nem írható át (csendes módosítás ellen)', `kód: ${itemUpd}`)
} catch (e) { ok(false, 'váratlan hiba', e.message) }
finally {
  // takarítás: csak a saját, szintetikus tesztadat (az append-only triggereket ideiglenesen, tranzakción belül kikapcsolva)
  try {
    await db.query('begin')
    await db.query('alter table vk_validation_decisions disable trigger trg_vk_validation_decisions_append_only')
    await db.query('alter table vk_validation_events disable trigger trg_vk_validation_events_append_only')
    if (batchId) {
      await db.query('delete from vk_validation_events where batch_id=$1', [batchId])
      await db.query('delete from vk_validation_decisions where item_id in (select id from vk_validation_items where batch_id=$1)', [batchId])
      await db.query('delete from vk_validation_items where batch_id=$1', [batchId]); await db.query('delete from vk_validation_batches where id=$1', [batchId])
    }
    await db.query('alter table vk_validation_decisions enable trigger trg_vk_validation_decisions_append_only')
    await db.query('alter table vk_validation_events enable trigger trg_vk_validation_events_append_only')
    await db.query('delete from vk_validation_experts where user_id = any($1::uuid[])', [Object.values(users).map(u => u.id)])
    await db.query('commit')
  } catch (e) { await db.query('rollback').catch(() => {}); console.error('takarítás:', e.message) }
  for (const u of Object.values(users)) await admin.auth.admin.deleteUser(u.id).catch(() => {})
  await db.end()
}
console.log(`\nVALIDÁCIÓS DB-TESZT: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})`)
process.exit(fail ? 1 : 0)
