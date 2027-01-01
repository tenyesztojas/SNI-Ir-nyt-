#!/usr/bin/env node
/**
 * Védett Karrier – tulajdonosi UAT előkészítése: SZINTETIKUS szerepkörök a HELYI Docker-Supabase-en.
 *   VK_TEST_TARGET=local VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… VK_TEST_SERVICE_ROLE_KEY=… VK_TEST_DB_URL=… \
 *     node --import ./scripts/vk-test-env/render/register.mjs scripts/vk-test-env/uat-setup.mjs [--package=<v0.6 json>] [--out=<md>]
 *
 * Fiókok (@uat.invalid, nem production, nem valódi személy):
 *   uat-uj-felhasznalo      – friss munkakereső: a hozzájárulási és bevezető folyamatot a tulajdonos maga járja végig
 *   uat-kitoltott           – munkakereső hozzájárulással, kitöltött munkaprofillal, képességekkel, érdeklődéssel, mentett lehetőséggel
 *   uat-munkaltato          – jóváhagyott munkáltató: 3 aktív munkakör aktív lehetőséggel, 1 piszkozat munkakör, 1 piszkozat
 *                             lehetőség, 1 moderációra visszatartott lehetőség (admin-indoklással)
 *   uat-munkaltato-fuggo    – jóváhagyásra VÁRÓ munkáltató (az admin a UAT-ban hagyja jóvá vagy utasítja el)
 *   uat-szakerto            – szintetikus szakértő; ha van --package, egy validálandó tétel-köteg is készül
 *   uat-admin               – adminisztrátor
 * F32: minden UAT-fiók megkapja a meglévő pilot-hozzáférést (profiles.pilot_access: vedettmunka, vedett_route_beta) – ettől
 * jelenik meg a fejlécben a „Védett Karrier” / „Védett Útvonal” menüpont (productionben ugyanez a mechanizmus, ott nem változik);
 * a helyi stacken a pilot-kapcsoló (vk_settings.pilot_enabled) is nyílik. Csak helyi cél (_guard), productionben tilos.
 * Idempotens: a korábbi uat-*@uat.invalid fiókokat (és csak azokat) újra létrehozza. A jelszavak véletlenszerűek, és
 * KIZÁRÓLAG a gitignore-olt .vk-test-env/uat-accounts.local.md fájlba kerülnek – konzolra, naplóba nem.
 * Kilépés: 0 kész, 1 hiba, 2 megtagadva (nem helyi cél).
 */
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { assertKarrierTestTarget, need } from './_guard.mjs'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
try { assertKarrierTestTarget({ env, urls: [api, dbUrl] }) } catch (e) { console.error(`MEGTAGADVA: ${e.message}`); process.exit(2) }
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const pkgFile = arg('package'), out = arg('out') ?? '.vk-test-env/uat-accounts.local.md'
if (!/(^|[\\/])\.vk-test-env[\\/]/.test(out)) { console.error('MEGTAGADVA: a jelszófájl csak a gitignore-olt .vk-test-env alá kerülhet'); process.exit(2) }

const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const { VKMM_SUB_DIMENSIONS } = await import('../../lib/vedett-karrier/seed/vkmm-seed.ts')
const SUBS = VKMM_SUB_DIMENSIONS.filter((s) => s.is_active)
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const admin = createClient(api, svc, { auth: { persistSession: false } })
const accounts = []
const must = (r, what) => { if (r?.error) throw new Error(`${what}: ${r.error.message}`); return r.data }

async function mkUser(label, role) {
  const email = `uat-${label}@uat.invalid`, password = `Uat-${randomBytes(9).toString('base64url')}-1a`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw new Error(`${label}: ${error.message}`)
  const c = createClient(api, anonKey, { auth: { persistSession: false } })
  must(await c.auth.signInWithPassword({ email, password }), `${label} bejelentkezés`)
  accounts.push({ role, email, password })
  return { id: data.user.id, c }
}

try {
  // csak a korábbi UAT-fiókok törlése (a kaszkád a saját, szintetikus soraikat viszi)
  const old = (await db.query(`select id from auth.users where email like 'uat-%@uat.invalid'`)).rows
  for (const { id } of old) { await db.query(`delete from vk_validation_experts where user_id=$1`, [id]).catch(() => {}); must(await admin.auth.admin.deleteUser(id), 'régi UAT-fiók törlése') }
  const ob = (await db.query(`select id from vk_validation_batches where code like 'uat-%'`)).rows.map((r) => r.id)
  if (ob.length) {   // a korábbi UAT-köteg tételei (és döntései) előbb – hibát nem nyelünk el
    await db.query(`delete from vk_validation_decisions where item_id in (select id from vk_validation_items where batch_id = any($1))`, [ob])
    await db.query(`delete from vk_validation_items where batch_id = any($1)`, [ob]); await db.query(`delete from vk_validation_batches where id = any($1)`, [ob])
  }

  const adm = await mkUser('admin', 'Adminisztrátor'); await db.query(`update profiles set role='admin' where id=$1`, [adm.id])

  // F32: több állapotú, egyértelműen szintetikus munkáltatói adat (a discovery-fixtures.mjs mintái szerint)
  const emp = await mkUser('munkaltato', 'Munkáltató (jóváhagyott)')
  must(await emp.c.rpc('vk_record_legal_event', { p_event_type: 'employer_terms_accepted' }), 'munkáltatói feltételek')
  const reg = must(await emp.c.from('vk_employers').insert({ owner_user_id: emp.id, organization_name: 'UAT Szintetikus Kft.', contact_email: 'kapcsolat@uat.invalid' }).select('id').single(), 'munkáltató')
  must(await adm.c.rpc('vk_admin_set_employer_status', { p_employer_id: reg.id, p_new_status: 'approved' }), 'jóváhagyás')
  const wp = must(await emp.c.from('vk_employer_workplaces').insert({ vk_employer_id: reg.id, name_hu: 'UAT telephely – iroda', city: 'Szintetikusváros' }).select('id').single(), 'telephely')
  const valOf = (s, i) => s.value_type === 'ordinal' ? { ordinal_value: 1 + (i % 5) } : s.value_type === 'categorical' ? { categorical_value: s.categorical_options[i % s.categorical_options.length] }
    : s.value_type === 'boolean' ? { boolean_value: i % 2 === 0 } : { frequency_value: s.frequency_options[i % s.frequency_options.length] }
  const ROLES = [
    { title: 'UAT adminisztratív munkatárs (szintetikus)', family: 'admin-strukturalt', employment: 'part_time', from: 0, n: 40, shift: 0 },
    { title: 'UAT csendes adatrögzítő (szintetikus)', family: 'adatbevitel-adatkezeles', employment: 'part_time', from: 0, n: 30, shift: 3 },
    { title: 'UAT raktári összekészítő (szintetikus)', family: 'keszlet-logisztika', employment: 'full_time', from: 5, n: 35, shift: 1 },
  ]
  const opps = []
  for (const [k, r] of ROLES.entries()) {
    const id = must(await emp.c.from('vk_job_roles').insert({ vk_employer_id: reg.id, workplace_id: wp.id, title_hu: r.title, job_family_slug: r.family, employment_type: r.employment }).select('id').single(), 'munkakör').id
    must(await emp.c.from('job_role_env_values').insert(SUBS.slice(r.from, r.from + r.n).map((s, i) => ({ job_role_id: id, sub_dimension_code: s.code, data_source: 'SELF_REPORTED', ...valOf(s, i + r.shift) }))), 'környezeti adatok')
    must(await emp.c.from('vk_job_role_env_unknowns').insert(SUBS.slice(44, 47).map((s, i) => ({ job_role_id: id, sub_dimension_code: s.code, reason: i % 2 ? 'varies' : 'dont_know' }))), 'bizonytalan válaszok')
    must(await emp.c.from('vk_job_roles').update({ status: 'active', published_at: new Date().toISOString() }).eq('id', id), 'aktiválás')
    const o = must(await emp.c.from('vk_opportunities').insert({ vk_employer_id: reg.id, job_role_id: id, description_hu: `Szintetikus UAT-lehetőség ${k + 1} – nem valódi állás.`, application_method: 'EXTERNAL_URL', application_url: 'https://example.invalid/uat' }).select('id').single(), 'lehetőség')
    must(await emp.c.from('vk_opportunities').update({ status: 'active' }).eq('id', o.id), 'lehetőség aktiválása'); opps.push({ id: o.id, roleId: id })
  }
  must(await emp.c.from('vk_job_roles').insert({ vk_employer_id: reg.id, workplace_id: wp.id, title_hu: 'UAT ügyfélszolgálati munkatárs (piszkozat, szintetikus)' }).select('id').single(), 'piszkozat munkakör')
  must(await emp.c.from('vk_opportunities').insert({ vk_employer_id: reg.id, job_role_id: opps[0].roleId, title_override_hu: 'UAT piszkozat lehetőség (szintetikus)', description_hu: 'Szintetikus piszkozat – a munkáltató közzéteheti.', application_method: 'EMAIL', application_email: 'jelentkezes@uat.invalid' }).select('id').single(), 'piszkozat lehetőség')
  must(await adm.c.rpc('vk_admin_moderation_hold', { p_kind: 'opportunity', p_target: opps[2].id, p_reason: 'UAT: a leírásból hiányzik a munkaidő – kérjük, egészítsd ki (szintetikus moderációs példa).' }), 'moderációs visszatartás')

  const pend = await mkUser('munkaltato-fuggo', 'Munkáltató (jóváhagyásra vár)')
  must(await pend.c.rpc('vk_record_legal_event', { p_event_type: 'employer_terms_accepted' }), 'függő: feltételek')
  must(await pend.c.from('vk_employers').insert({ owner_user_id: pend.id, organization_name: 'UAT Várakozó Bt. (szintetikus)', contact_email: 'varakozo@uat.invalid' }).select('id').single(), 'függő munkáltató')

  await mkUser('uj-felhasznalo', 'Munkakereső – friss fiók (bevezetés, hozzájárulás)')
  const user = await mkUser('kitoltott', 'Munkakereső – hozzájárulással, kitöltött profillal')
  for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given']) must(await user.c.rpc('vk_record_legal_event', { p_event_type: e }), e)
  const cp = must(await user.c.from('career_profiles').insert({ user_id: user.id }).select('id').single(), 'munkaprofil')
  const hi = SUBS.filter((s) => s.comparison_type === 'HIGHER_IS_MORE_DEMANDING').slice(0, 8)
  must(await user.c.from('career_profile_dimensions').insert(hi.map((s, i) => ({ career_profile_id: cp.id, sub_dimension_code: s.code, preferred_max_value: 2 + (i % 2), acceptable_max_value: 4, importance_level: i % 3 ? 'medium' : 'high' }))), 'profil-dimenziók')
  const skillIds = (await db.query(`select id from skills where code = any($1)`, [['data-entry', 'attention-to-detail', 'rule-following', 'file-management', 'word-processing', 'internet-search']])).rows
  if (skillIds.length) must(await user.c.from('user_skills').insert(skillIds.map((s, i) => ({ user_id: user.id, skill_id: s.id, proficiency: 'basic', is_confident: true, enjoys_it: i % 2 === 0 }))), 'képességek')
  const fam = (await db.query(`select id from job_families where slug = any($1)`, [['admin-strukturalt', 'adatbevitel-adatkezeles']])).rows
  if (fam.length) must(await user.c.from('career_interests').insert(fam.map((f) => ({ user_id: user.id, job_family_id: f.id, interest_level: 'interested', has_experience: false }))), 'érdeklődés')
  must(await user.c.from('vk_saved_opportunities').insert({ user_id: user.id, opportunity_id: opps[0].id }), 'mentett lehetőség')

  // F32: pilot-hozzáférés a fejléc-menüpontokhoz (meglévő mechanizmus) + helyi pilot-kapcsoló; csak a saját UAT-fiókok
  await db.query(`update profiles set pilot_access = array['vedettmunka','vedett_route_beta'] where id in (select id from auth.users where email like 'uat-%@uat.invalid')`)
  await db.query(`update vk_settings set enabled = true where key = 'pilot_enabled'`)
  const expert = await mkUser('szakerto', 'Szakértő (szintetikus)')
  await db.query(`insert into vk_validation_experts (user_id, competences) values ($1,'{environment}')`, [expert.id])
  await db.query(`update profiles set pilot_access = array['vedettmunka','vedett_route_beta'] where id = $1`, [expert.id])
  let batch = 'nincs (nem volt v0.6 csomag)'
  if (pkgFile && existsSync(pkgFile)) {
    const { itemsFromPackage } = await import('./validation-batch-import.mjs')
    const data = JSON.parse(readFileSync(pkgFile, 'utf8'))
    const items = itemsFromPackage(data, VKMM_SUB_DIMENSIONS, () => 2).slice(0, 60)
    const id = (await db.query(`insert into vk_validation_batches (code,title_hu,dataset_id,dataset_version,package_sha256) values ($1,'UAT – szintetikus validálandó köteg',$2,$3,$4) returning id`,
      [`uat-${Date.now()}`, data.dataset.id, data.dataset.version, '0'.repeat(64)])).rows[0].id
    for (const it of items) { const k = Object.keys(it); await db.query(`insert into vk_validation_items (batch_id, ${k.join(',')}) values ($1, ${k.map((_, i) => `$${i + 2}`).join(',')})`, [id, ...Object.values(it)]) }
    batch = `${items.length} szintetikus tétel (nem valódi szakértői adat)`
  }

  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, ['# UAT-fiókok – CSAK helyi, szintetikus (nem production, ne oszd meg)', '',
    `Létrehozva: ${new Date().toISOString()} · szakértői köteg: ${batch}`, '', '| Szerepkör | E-mail | Jelszó |', '|---|---|---|',
    ...accounts.map((a) => `| ${a.role} | ${a.email} | ${a.password} |`), ''].join('\n'), { encoding: 'utf8', mode: 0o600 })
  console.log(`UAT-fiókok kész (${accounts.length}): ${accounts.map((a) => a.email).join(', ')}`)
  console.log(`Jelszavak: ${out} (gitignore-olt, helyi)`)
  process.exitCode = 0
} catch (e) {
  console.error(`HIBA: ${e.message}`); process.exitCode = 1
} finally { await db.end() }
