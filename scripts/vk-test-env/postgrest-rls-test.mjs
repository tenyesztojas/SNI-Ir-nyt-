#!/usr/bin/env node
/**
 * Karrier tesztkörnyezet – PostgREST/RLS jogosultsági tesztek valódi Supabase API-n
 *
 *   node scripts/vk-test-env/postgrest-rls-test.mjs
 *
 * Előfeltétel: apply-db.mjs (a manifest minden lépése, ajánlottan --with-fixture) és
 * create-test-users.mjs lefutott. Csak az engedélyezett Karrier tesztprojekten fut (_guard.mjs).
 * Szintetikus adatokat hoz létre az RLS-teszt munkáltató nevében; meglévő állapotot újrahasznosít.
 * Kimenet: PASS/FAIL soronként; kilépési kód 0 csak akkor, ha minden ellenőrzés sikeres.
 *
 * Környezet: VK_TEST_PROJECT_REF, VK_TEST_SUPABASE_URL, VK_TEST_ANON_KEY
 *            (+ .vk-test-env/credentials.local.json a create-test-users.mjs-től)
 */
import { readFileSync } from 'node:fs'
import { assertKarrierTestTarget, need, main } from './_guard.mjs'

const results = []
const pass = (n) => { results.push(['PASS', n]); console.log(`PASS: ${n}`) }
const fail = (n, why) => { results.push(['FAIL', n]); console.log(`FAIL: ${n} – ${why}`) }
async function check(name, fn) { try { const r = await fn(); r === false ? fail(name, 'feltétel nem teljesült') : pass(name) } catch (e) { fail(name, e.message) } }
const denied = (res) => res.error && /42501|permission denied|row-level security|not_admin|does not belong|binding is closed/i.test(`${res.error.code} ${res.error.message}`)

await main(async () => {
  const env = process.env
  const url = need(env, 'VK_TEST_SUPABASE_URL').replace(/\/$/, '')
  assertKarrierTestTarget({ env, urls: [url] })
  const anonKey = need(env, 'VK_TEST_ANON_KEY')
  const creds = JSON.parse(readFileSync('.vk-test-env/credentials.local.json', 'utf8'))
  const { createClient } = await import('@supabase/supabase-js')
  const mk = () => createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  async function as(key) {
    const c = mk()
    const { error } = await c.auth.signInWithPassword({ email: creds[`E2E_${key}_EMAIL`], password: creds[`E2E_${key}_PASSWORD`] })
    if (error) throw new Error(`bejelentkezés (${key}): ${error.message}`)
    return c
  }
  const anon = mk()
  const emp = await as('RLS')
  const other = await as('EMPLOYER2')
  const admin = await as('ADMIN')
  const legacy = await as('LEGACY')
  const empId = creds.E2E_RLS_ID

  // ── anon ──
  await check('anon: vk_employers nem olvasható', async () => denied(await anon.from('vk_employers').select('id')))
  await check('anon: employer_note nem olvasható', async () => denied(await anon.from('job_role_env_values').select('employer_note')))
  await check('anon: admin RPC tiltott', async () => !!(await anon.rpc('vk_admin_set_employer_status', { p_employer_id: '00000000-0000-0000-0000-000000000000', p_new_status: 'approved' })).error)

  // ── regisztráció / függő állapot ──
  let { data: mine } = await emp.from('vk_employers').select('id,status').eq('owner_user_id', empId).maybeSingle()
  if (!mine) {
    await check('munkáltató: approved státuszú regisztráció tiltott', async () => !!(await emp.from('vk_employers').insert({ owner_user_id: empId, organization_name: 'E2E-SZINTETIKUS RLS Kft', contact_email: creds.E2E_RLS_EMAIL, status: 'approved' })).error)
    await check('munkáltató: más nevében regisztráció tiltott', async () => denied(await emp.from('vk_employers').insert({ owner_user_id: creds.E2E_EMPLOYER_ID, organization_name: 'Idegen', contact_email: 'x@example.test' })))
    const ins = await emp.from('vk_employers').insert({ owner_user_id: empId, organization_name: 'E2E-SZINTETIKUS RLS Kft', contact_email: creds.E2E_RLS_EMAIL }).select('id,status').single()
    if (ins.error) throw new Error(`RLS-munkáltató regisztrációja: ${ins.error.message}`)
    mine = ins.data
  }
  if (mine.status === 'pending') {
    await check('függő munkáltató: munkakör tiltott', async () => denied(await emp.from('vk_job_roles').insert({ vk_employer_id: mine.id, title_hu: 'x' })))
    await check('függő munkáltató: saját státusz nem állítható', async () => !!(await emp.from('vk_employers').update({ status: 'approved' }).eq('id', mine.id)).error)
    await check('nem admin nem hagyhat jóvá', async () => denied(await other.rpc('vk_admin_set_employer_status', { p_employer_id: mine.id, p_new_status: 'approved' })))
    await check('admin jóváhagy (RPC)', async () => !(await admin.rpc('vk_admin_set_employer_status', { p_employer_id: mine.id, p_new_status: 'approved' })).error)
  } else if (mine.status === 'suspended') {
    await admin.rpc('vk_admin_set_employer_status', { p_employer_id: mine.id, p_new_status: 'approved' })
  }

  // ── jóváhagyott munkáltató ──
  const wp = await emp.from('vk_employer_workplaces').insert({ vk_employer_id: mine.id, name_hu: 'E2E-SZINTETIKUS RLS telephely' }).select('id').single()
  await check('jóváhagyott: telephely létrehozható', async () => !wp.error)
  const role = await emp.from('vk_job_roles').insert({ vk_employer_id: mine.id, workplace_id: wp.data?.id, title_hu: 'E2E-SZINTETIKUS RLS munkakör' }).select('id').single()
  await check('jóváhagyott: munkakör létrehozható', async () => !role.error)
  const { data: sub } = await anon.from('vkmm_sub_dimensions').select('code').eq('comparison_type', 'HIGHER_IS_MORE_DEMANDING').order('code').limit(1).single()
  const up = await emp.from('job_role_env_values').upsert({ job_role_id: role.data.id, sub_dimension_code: sub.code, ordinal_value: 3 }, { onConflict: 'job_role_id,sub_dimension_code' })
  await check('jóváhagyott: környezeti érték menthető (employer_note nélkül)', async () => !up.error)
  await check('jóváhagyott: belső megjegyzés külön UPDATE-tel menthető', async () => !(await emp.from('job_role_env_values').update({ employer_note: 'E2E-BELSO' }).eq('job_role_id', role.data.id)).error)
  await check('tulajdonos: saját megjegyzés RPC-vel olvasható', async () => {
    const r = await emp.rpc('vk_get_own_job_role_env_notes', { p_job_role_id: role.data.id })
    return !r.error && r.data?.[0]?.employer_note === 'E2E-BELSO'
  })
  await check('jóváhagyott: munkakör aktiválható', async () => !(await emp.from('vk_job_roles').update({ status: 'active', published_at: new Date().toISOString() }).eq('id', role.data.id)).error)

  // ── másik munkáltató ──
  await check('másik munkáltató: idegen fiókadat nem látszik', async () => ((await other.from('vk_employers').select('id').eq('id', mine.id)).data ?? []).length === 0)
  await check('másik munkáltató: idegen munkakör nem módosítható', async () => {
    const r = await other.from('vk_job_roles').update({ title_hu: 'Eltérítve' }).eq('id', role.data.id).select('id')
    return !r.error && (r.data ?? []).length === 0
  })
  await check('másik munkáltató: idegen azonosítóval nem írhat', async () => denied(await other.from('vk_job_roles').insert({ vk_employer_id: mine.id, title_hu: 'x' })))
  await check('másik munkáltató: idegen tulajdonosi RPC üres', async () => ((await other.rpc('vk_get_own_job_role_env_notes', { p_job_role_id: role.data.id })).data ?? []).length === 0)
  // employer_note – a teljes elérési lánc negatív esetei (valódi API): csak a tulajdonos RPC-je adhat vissza megjegyzést
  const noNote = r => !!r.error || (r.data ?? []).every(x => x.employer_note == null)
  await check('anon: tulajdonosi megjegyzés-RPC nem ad megjegyzést', async () => noNote(await anon.rpc('vk_get_own_job_role_env_notes', { p_job_role_id: role.data.id })))
  await check('anon: select(*) a környezeti értékeken tiltott (az employer_note oszlop miatt)', async () => denied(await anon.from('job_role_env_values').select('*').eq('job_role_id', role.data.id)))
  await check('másik munkáltató: employer_note közvetlenül nem olvasható', async () => denied(await other.from('job_role_env_values').select('employer_note').eq('job_role_id', role.data.id)))
  await check('admin (nem tulajdonos): employer_note közvetlenül nem olvasható', async () => denied(await admin.from('job_role_env_values').select('employer_note').eq('job_role_id', role.data.id)))
  await check('admin (nem tulajdonos): tulajdonosi RPC nem ad megjegyzést', async () => noNote(await admin.rpc('vk_get_own_job_role_env_notes', { p_job_role_id: role.data.id })))
  await check('anon: a publikus oszlopok olvashatók, megjegyzés nélkül', async () => {
    const r = await anon.from('job_role_env_values').select('id,job_role_id,sub_dimension_code,public_context_note').eq('job_role_id', role.data.id)
    return !r.error && (r.data ?? []).every(x => !('employer_note' in x))
  })
  await check('munkáltató: munkavállalói kompatibilitási adat nem látszik', async () => ((await other.from('vk_compatibility_results').select('id')).data ?? []).length === 0)

  // ── publikus + felfüggesztés ──
  await check('anon: jóváhagyott aktív munkakör látszik', async () => ((await anon.from('vk_job_roles').select('id').eq('id', role.data.id)).data ?? []).length === 1)
  await check('admin: felfüggesztés indoklás nélkül tiltott', async () => !!(await admin.rpc('vk_admin_set_employer_status', { p_employer_id: mine.id, p_new_status: 'suspended' })).error)
  await check('admin: felfüggesztés indoklással', async () => !(await admin.rpc('vk_admin_set_employer_status', { p_employer_id: mine.id, p_new_status: 'suspended', p_reason: 'E2E-SZINTETIKUS felfüggesztés.' })).error)
  await check('anon: felfüggesztett munkáltató munkaköre rejtett', async () => ((await anon.from('vk_job_roles').select('id').eq('id', role.data.id)).data ?? []).length === 0)
  await check('felfüggesztett: munkakör nem módosítható', async () => {
    const r = await emp.from('vk_job_roles').update({ title_hu: 'x' }).eq('id', role.data.id).select('id')
    return !r.error && (r.data ?? []).length === 0
  })
  await check('felfüggesztett: idegen és anon továbbra sem kap megjegyzést', async () =>
    noNote(await other.rpc('vk_get_own_job_role_env_notes', { p_job_role_id: role.data.id })) && noNote(await anon.rpc('vk_get_own_job_role_env_notes', { p_job_role_id: role.data.id })))
  await check('admin: visszaállítás', async () => !(await admin.rpc('vk_admin_set_employer_status', { p_employer_id: mine.id, p_new_status: 'approved' })).error)
  await check('anon: visszaállítás után ismét látszik', async () => ((await anon.from('vk_job_roles').select('id').eq('id', role.data.id)).data ?? []).length === 1)

  // ── régi rendszer (hotfix + leválasztás) ──
  let { data: legEmp } = await legacy.from('employers').select('id,status').eq('user_id', creds.E2E_LEGACY_ID).maybeSingle()
  if (!legEmp) {
    await check('régi: approved státuszú regisztráció tiltott (hotfix)', async () => !!(await legacy.from('employers').insert({ user_id: creds.E2E_LEGACY_ID, company_name: 'E2E-SZINTETIKUS régi', status: 'approved' })).error)
  } else {
    await check('régi: önjóváhagyás tiltott (hotfix)', async () => !!(await legacy.from('employers').update({ status: 'approved', admin_note: 'x' }).eq('id', legEmp.id)).error)
    await check('régi: archivált munkakör nem módosítható/nem látható (cutover)', async () => {
      const r = await legacy.from('vk_job_roles').update({ status: 'active' }).eq('id', 'e2e00000-0000-4000-8000-0000000000e3').select('id')
      return !r.error ? (r.data ?? []).length === 0 : denied(r)
    })
    await check('régi: régi kötésű új munkakör tiltott (cutover)', async () => denied(await legacy.from('vk_job_roles').insert({ employer_id: legEmp.id, title_hu: 'Kerülőút', status: 'active' })))
  }
  // ── F2: a régi VédettMunka táblái kliensről nem érhetők el (ha a lezárás telepítve van) ──
  if (process.env.VK_EXPECT_F2 === '1') {
    await check('F2: anon nem olvashatja a régi employers táblát', async () => denied(await anon.from('employers').select('id').limit(1)))
    await check('F2: bejelentkezett felhasználó nem olvashatja a saját régi sorát sem', async () => denied(await legacy.from('employers').select('id').limit(1)))
    await check('F2: régi regisztráció közvetlen API-val tiltott', async () => denied(await legacy.from('employers').insert({ user_id: creds.E2E_LEGACY_ID, company_name: 'x' })))
  }
  await check('anon: archivált régi munkakör nem publikus', async () => ((await anon.from('vk_job_roles').select('id').eq('id', 'e2e00000-0000-4000-8000-0000000000e3')).data ?? []).length === 0)

  const failed = results.filter(r => r[0] === 'FAIL').length
  console.log(`\n${results.length - failed} PASS, ${failed} FAIL`)
  process.exit(failed ? 1 : 0)
})
