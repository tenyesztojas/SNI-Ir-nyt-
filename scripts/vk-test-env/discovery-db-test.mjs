#!/usr/bin/env node
/**
 * F17/F18 – valódi Postgres + PostgREST RLS-teszt (csak helyi Docker-Supabase): fejlődési terv (vk_development_steps)
 * és mentett lehetőségek (vk_saved_opportunities). Pozitív és NEGATÍV esetek: más felhasználó, anon, munkáltató,
 * hozzájárulás nélkül, visszavont hozzájárulás, fióktörlés-kaszkád, nem aktív lehetőség, tulajdonos-csere, felső korlát.
 *   VK_TEST_TARGET=local VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… VK_TEST_SERVICE_ROLE_KEY=… VK_TEST_DB_URL=… \
 *     node scripts/vk-test-env/discovery-db-test.mjs [--out=<json>]
 * Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { writeFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { makeFixtures } from './discovery-fixtures.mjs'
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)
const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const tag = `c2db-${Date.now()}`
const fx = makeFixtures({ api, anonKey, svc, db, tag, createClient })
const results = []; let fail = 0
const ok = (c, name, why = '') => { results.push({ name, pass: !!c }); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const count = async (sql, p) => Number((await db.query(sql, p)).rows[0].n)

try {
  const adm = await fx.adminUser()
  const { emp, opps } = await fx.employerWithOpportunities(adm)
  const A = await fx.seeker('a'), B = await fx.seeker('b')
  const anon = createClient(api, anonKey, { auth: { persistSession: false } })

  // ── fejlődési terv ──
  const ins = await A.c.from('vk_development_steps').insert({ user_id: A.id, title_hu: 'Szintetikus lépés', job_family_slug: 'admin-strukturalt' }).select('id').single()
  ok(!ins.error && ins.data?.id, 'terv: a tulajdonos létrehozhat lépést', ins.error?.message)
  const stepId = ins.data?.id
  const own = await A.c.from('vk_development_steps').select('id, title_hu')
  ok(own.data?.length === 1, 'terv: a tulajdonos olvassa a saját lépését')
  const upd = await A.c.from('vk_development_steps').update({ status: 'paused' }).eq('id', stepId).select('status')
  ok(upd.data?.[0]?.status === 'paused', 'terv: a tulajdonos szüneteltetheti (megszakítható)')
  const bRead = await B.c.from('vk_development_steps').select('id').eq('id', stepId)
  ok(!bRead.error && bRead.data.length === 0, 'NEGATÍV terv: más felhasználó nem látja a lépést')
  const bUpd = await B.c.from('vk_development_steps').update({ title_hu: 'feltört' }).eq('id', stepId).select('id')
  ok((bUpd.data ?? []).length === 0 && (await count(`select count(*) n from vk_development_steps where id=$1 and title_hu='Szintetikus lépés'`, [stepId])) === 1, 'NEGATÍV terv: más felhasználó nem módosíthatja')
  const bDel = await B.c.from('vk_development_steps').delete().eq('id', stepId).select('id')
  ok((bDel.data ?? []).length === 0 && (await count(`select count(*) n from vk_development_steps where id=$1`, [stepId])) === 1, 'NEGATÍV terv: más felhasználó nem törölheti')
  const bForge = await B.c.from('vk_development_steps').insert({ user_id: A.id, title_hu: 'hamis' })
  ok(!!bForge.error, 'NEGATÍV terv: más nevében nem szúrható be lépés', 'beszúrás sikerült')
  const steal = await A.c.from('vk_development_steps').update({ user_id: B.id }).eq('id', stepId)
  ok(!!steal.error && (await count(`select count(*) n from vk_development_steps where id=$1 and user_id=$2`, [stepId, A.id])) === 1, 'NEGATÍV terv: a tulajdonos nem adható át')
  const aRead = await anon.from('vk_development_steps').select('id')
  const aIns = await anon.from('vk_development_steps').insert({ user_id: A.id, title_hu: 'anon' })
  ok((aRead.data ?? []).length === 0 && !!aIns.error, 'NEGATÍV terv: anon nem olvas és nem ír')
  const empRead = await emp.c.from('vk_development_steps').select('id')
  ok((empRead.data ?? []).length === 0, 'NEGATÍV terv: a munkáltató nem látja')
  const tooLong = await A.c.from('vk_development_steps').insert({ user_id: A.id, title_hu: 'x'.repeat(201) })
  ok(!!tooLong.error, 'NEGATÍV terv: túl hosszú cím elutasítva')
  const badStatus = await A.c.from('vk_development_steps').insert({ user_id: A.id, title_hu: 'x', status: 'graded' })
  ok(!!badStatus.error, 'NEGATÍV terv: ismeretlen (minősítő) állapot elutasítva')
  const many = await A.c.from('vk_development_steps').insert(Array.from({ length: 29 }, (_, i) => ({ user_id: A.id, title_hu: `Lépés ${i}` })))
  const over = await A.c.from('vk_development_steps').insert({ user_id: A.id, title_hu: '31.' })
  ok(!many.error && !!over.error && /legfeljebb 30/.test(over.error.message), 'terv: felső korlát 30 lépés', `${many.error?.message} / ${over.error?.message}`)

  // ── mentett lehetőségek ──
  const sv = await A.c.from('vk_saved_opportunities').insert({ user_id: A.id, opportunity_id: opps.A.oppId }).select('id').single()
  ok(!sv.error, 'mentés: a tulajdonos menthet aktív, nyilvános lehetőséget', sv.error?.message)
  const dup = await A.c.from('vk_saved_opportunities').insert({ user_id: A.id, opportunity_id: opps.A.oppId })
  ok(dup.error?.code === '23505', 'mentés: ugyanaz a lehetőség csak egyszer', dup.error?.code)
  const note = await A.c.from('vk_saved_opportunities').update({ note_hu: 'saját jegyzet' }).eq('opportunity_id', opps.A.oppId).select('note_hu')
  ok(note.data?.[0]?.note_hu === 'saját jegyzet', 'mentés: saját megjegyzés módosítható')
  const swap = await A.c.from('vk_saved_opportunities').update({ opportunity_id: opps.B.oppId }).eq('opportunity_id', opps.A.oppId)
  ok(!!swap.error, 'NEGATÍV mentés: a lehetőség-hivatkozás nem cserélhető')
  ok(((await B.c.from('vk_saved_opportunities').select('id')).data ?? []).length === 0, 'NEGATÍV mentés: más felhasználó nem látja a mentést')
  ok(((await emp.c.from('vk_saved_opportunities').select('id')).data ?? []).length === 0, 'NEGATÍV mentés: a lehetőség munkáltatója sem látja, ki mentette')
  ok(((await anon.from('vk_saved_opportunities').select('id')).data ?? []).length === 0, 'NEGATÍV mentés: anon nem látja')
  const bDelS = await B.c.from('vk_saved_opportunities').delete().eq('opportunity_id', opps.A.oppId).select('id')
  ok((bDelS.data ?? []).length === 0 && (await count(`select count(*) n from vk_saved_opportunities where user_id=$1`, [A.id])) === 1, 'NEGATÍV mentés: más felhasználó nem törölheti')
  const forge = await B.c.from('vk_saved_opportunities').insert({ user_id: A.id, opportunity_id: opps.B.oppId })
  ok(!!forge.error, 'NEGATÍV mentés: más nevében nem menthető')
  await emp.c.from('vk_opportunities').update({ status: 'closed' }).eq('id', opps.C.oppId)
  const closed = await A.c.from('vk_saved_opportunities').insert({ user_id: A.id, opportunity_id: opps.C.oppId })
  ok(!!closed.error, 'NEGATÍV mentés: lezárt (nem nyilvános) lehetőség nem menthető')
  const draft = (await emp.c.from('vk_opportunities').insert({ vk_employer_id: (await db.query(`select vk_employer_id from vk_opportunities where id=$1`, [opps.A.oppId])).rows[0].vk_employer_id, job_role_id: opps.A.roleId, description_hu: 'piszkozat', application_method: 'EMAIL', application_email: 'x@e2e.invalid', status: 'draft' }).select('id').single()).data
  const dr = await A.c.from('vk_saved_opportunities').insert({ user_id: A.id, opportunity_id: draft.id })
  ok(!!dr.error, 'NEGATÍV mentés: piszkozat lehetőség nem menthető (nem is látható)')
  await B.c.from('vk_saved_opportunities').insert({ user_id: B.id, opportunity_id: opps.B.oppId })
  await B.c.from('vk_development_steps').insert({ user_id: B.id, title_hu: 'B lépése' })

  // ── hozzájárulás nélkül ──
  const C = await fx.mkUser('c')
  for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed']) await C.c.rpc('vk_record_legal_event', { p_event_type: e })
  const cIns = await C.c.from('vk_development_steps').insert({ user_id: C.id, title_hu: 'hozzájárulás nélkül' })
  const cSave = await C.c.from('vk_saved_opportunities').insert({ user_id: C.id, opportunity_id: opps.A.oppId })
  ok(!!cIns.error && !!cSave.error, 'NEGATÍV kapu: személyre szabási hozzájárulás nélkül nincs írás (RESTRICTIVE policy)')

  // ── visszavont hozzájárulás ──
  const before = await count(`select count(*) n from vk_development_steps where user_id=$1`, [A.id])
  const w = await A.c.rpc('vk_withdraw_personalization')
  ok(!w.error, 'visszavonás: a meglévő vk_withdraw_personalization() lefut', w.error?.message)
  const leftSteps = await count(`select count(*) n from vk_development_steps where user_id=$1`, [A.id])
  const leftSaved = await count(`select count(*) n from vk_saved_opportunities where user_id=$1`, [A.id])
  ok(before === 30 && leftSteps === 0 && leftSaved === 0, 'visszavonás: a fejlődési terv és a mentések TÖRLŐDNEK (adatbázis-szinten ellenőrizve)', `előtte ${before}, utána ${leftSteps}/${leftSaved}`)
  const afterIns = await A.c.from('vk_development_steps').insert({ user_id: A.id, title_hu: 'visszavonás után' })
  const afterRead = await A.c.from('vk_development_steps').select('id')
  ok(!!afterIns.error && (afterRead.data ?? []).length === 0, 'NEGATÍV visszavonás után: nincs írás és olvasás')
  ok((await count(`select count(*) n from vk_development_steps where user_id=$1`, [B.id])) === 1 && (await count(`select count(*) n from vk_saved_opportunities where user_id=$1`, [B.id])) === 1, 'visszavonás: más felhasználó adatai érintetlenek')

  // ── fióktörlés ──
  const del = await fx.admin.auth.admin.deleteUser(B.id)
  ok(!del.error, 'fióktörlés: az auth.users sor törölhető', del.error?.message)
  ok((await count(`select count(*) n from vk_development_steps where user_id=$1`, [B.id])) === 0 && (await count(`select count(*) n from vk_saved_opportunities where user_id=$1`, [B.id])) === 0, 'fióktörlés: nem marad fejlődési terv és mentés (ON DELETE CASCADE)')

  // ── a lehetőség törlése → a mentés is törlődik (nem marad árva hivatkozás) ──
  const D = await fx.seeker('d')
  await D.c.from('vk_saved_opportunities').insert({ user_id: D.id, opportunity_id: opps.B.oppId })
  await db.query(`delete from vk_opportunities where id=$1`, [opps.B.oppId])
  ok((await count(`select count(*) n from vk_saved_opportunities where opportunity_id=$1`, [opps.B.oppId])) === 0, 'lehetőség törlése: a mentések kaszkádban törlődnek')

  // ── jogosultságok ──
  const grants = (await db.query(`select grantee, privilege_type from information_schema.role_table_grants where table_name in ('vk_development_steps','vk_saved_opportunities') and grantee in ('anon','PUBLIC')`)).rows
  ok(grants.length === 0, 'jogosultság: anon/PUBLIC nem kap táblajogot', JSON.stringify(grants))
  const rls = (await db.query(`select relname, relrowsecurity from pg_class where relname in ('vk_development_steps','vk_saved_opportunities')`)).rows
  ok(rls.length === 2 && rls.every(r => r.relrowsecurity), 'RLS bekapcsolva mindkét táblán')
} catch (e) {
  ok(false, 'futás', e.stack ?? String(e))
} finally {
  await fx.cleanup()
  const left = await count(`select count(*) n from auth.users where email like $1`, [`${tag}-%`])
  ok(left === 0, 'takarítás: a saját szintetikus fiókok törölve')
  await db.end()
}
const passed = results.filter(r => r.pass).length
console.log(`\n${passed}/${results.length} PASS`)
if (out) writeFileSync(out, JSON.stringify({ kind: 'LINUX-LOCAL DB/RLS', tag, passed, total: results.length, results }, null, 2))
process.exit(fail ? 1 : 0)
