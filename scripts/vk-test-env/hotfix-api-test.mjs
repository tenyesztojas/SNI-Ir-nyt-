#!/usr/bin/env node
/**
 * Önálló biztonsági hotfix – valódi Auth + PostgREST negatív tesztek, F1/F2 NÉLKÜLI állapotban.
 *
 * Előfeltétel: apply-db.mjs --apply --stop-before=fixture-legacy (alap + VK + 3 hotfix-migráció; F1 nincs)
 * és create-test-users.mjs. A run-local-docker.sh ebben a sorrendben futtatja.
 * Az RLS-teszt fiókot használja régi munkáltatóként (szintetikus adat).
 */
import { readFileSync } from 'node:fs'
import { assertKarrierTestTarget, need, main } from './_guard.mjs'

const results = []
const rec = (ok, n, why = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}: ${n}${ok ? '' : ' – ' + why}`) }
async function check(n, fn) { try { const r = await fn(); rec(r !== false, n, 'feltétel nem teljesült') } catch (e) { rec(false, n, e.message) } }

await main(async () => {
  const env = process.env
  const url = need(env, 'VK_TEST_SUPABASE_URL').replace(/\/$/, '')
  assertKarrierTestTarget({ env, urls: [url] })
  const anonKey = need(env, 'VK_TEST_ANON_KEY')
  const creds = JSON.parse(readFileSync('.vk-test-env/credentials.local.json', 'utf8'))
  const { createClient } = await import('@supabase/supabase-js')
  const mk = () => createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const anon = mk()
  const user = mk()
  const { error: le } = await user.auth.signInWithPassword({ email: creds.E2E_RLS_EMAIL, password: creds.E2E_RLS_PASSWORD })
  if (le) throw new Error(`bejelentkezés: ${le.message}`)
  const uid = creds.E2E_RLS_ID

  // Állapot: hotfix igen, F1 nem
  const { error: f1 } = await anon.from('vk_employers').select('id').limit(1)
  if (!f1 || !/vk_employers|does not exist|schema cache/i.test(f1.message)) throw new Error('Ez a teszt csak F1 nélküli (hotfix-only) állapotban értelmes.')

  const base = { user_id: uid, company_name: 'E2E-SZINTETIKUS hotfix Kft', address: 'Teszt utca 1', contact_name: 'Teszt', contact_email: creds.E2E_RLS_EMAIL }
  let { data: emp } = await user.from('employers').select('id,status').eq('user_id', uid).maybeSingle()
  if (!emp) {
    await check('regisztráció jóváhagyott státusszal tiltott', async () => !!(await user.from('employers').insert({ ...base, status: 'approved' })).error)
    await check('regisztráció admin megjegyzéssel tiltott', async () => !!(await user.from('employers').insert({ ...base, admin_note: 'x' })).error)
    const ins = await user.from('employers').insert(base).select('id,status').single()
    await check('legitim regisztráció (pending_review) működik', async () => !ins.error && ins.data.status === 'pending_review')
    emp = ins.data
  }
  await check('önjóváhagyás közvetlen PostgREST-hívással tiltott', async () => !!(await user.from('employers').update({ status: 'approved' }).eq('id', emp.id)).error)
  await check('saját admin megjegyzés írása tiltott', async () => !!(await user.from('employers').update({ admin_note: 'x' }).eq('id', emp.id)).error)
  await check('legitim adatmódosítás (cégnév) működik', async () => !(await user.from('employers').update({ company_name: 'E2E-SZINTETIKUS hotfix Kft 2' }).eq('id', emp.id)).error)
  await check('státusz változatlan (pending_review)', async () => (await user.from('employers').select('status').eq('id', emp.id).single()).data?.status === 'pending_review')
  await check('függő régi munkáltató nem írhat VK-telephelyet', async () => {
    const r = await user.from('vk_employer_workplaces').insert({ employer_id: emp.id, name_hu: 'Kerülőút' })
    return !!r.error && /row-level security|42501/i.test(`${r.error.code} ${r.error.message}`)
  })
  await check('anon: employer_note nem olvasható', async () => !!(await anon.from('job_role_env_values').select('employer_note').limit(1)).error)
  await check('authenticated: employer_note nem olvasható', async () => !!(await user.from('job_role_env_values').select('employer_note').limit(1)).error)
  await check('publikus oszlopok olvashatók', async () => !(await anon.from('job_role_env_values').select('job_role_id,sub_dimension_code').limit(1)).error)
  await check('tulajdonosi megjegyzés-RPC létezik, idegen munkakörre üres', async () => {
    const r = await user.rpc('vk_get_own_job_role_env_notes', { p_job_role_id: '00000000-0000-4000-8000-000000000000' })
    return !r.error && (r.data ?? []).length === 0
  })

  const failed = results.filter(x => !x).length
  console.log(`\nhotfix API: ${results.length - failed} PASS, ${failed} FAIL`)
  process.exit(failed ? 1 : 0)
})
