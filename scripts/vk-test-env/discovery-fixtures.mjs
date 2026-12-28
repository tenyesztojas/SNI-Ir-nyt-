/**
 * F17/F18 – közös szintetikus fixtúrák a helyi Docker-Supabase-hez (csak helyi; @e2e.invalid fiókok, egyedi előtag).
 * Csak a SAJÁT, előtaggal létrehozott fiókokat/adatokat törli (a munkáltatói adatok a fióktörlés kaszkádjával mennek).
 */
export function makeFixtures({ api, anonKey, svc, db, tag, createClient }) {
  const admin = createClient(api, svc, { auth: { persistSession: false } })
  const uids = []
  async function mkUser(label) {
    const email = `${tag}-${label}@e2e.invalid`, password = `T${tag}!aA1`
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error
    uids.push(data.user.id)
    const c = createClient(api, anonKey, { auth: { persistSession: false } })
    const si = await c.auth.signInWithPassword({ email, password }); if (si.error) throw si.error
    return { id: data.user.id, c, session: si.data.session, email }
  }
  async function consent(u) {
    for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given']) {
      const r = await u.c.rpc('vk_record_legal_event', { p_event_type: e }); if (r.error) throw new Error(`${e}: ${r.error.message}`)
    }
  }
  /** Kitöltött munkakereső: profil + néhány dimenzió (köztük „helyzettől függ”), képességek, érdeklődés. */
  async function seeker(label) {
    const u = await mkUser(label); await consent(u)
    const cp = (await u.c.from('career_profiles').insert({ user_id: u.id }).select('id').single()).data
    // egyenként: a többsoros PostgREST-beszúrás a hiányzó kulcsokat NULL-lal (nem alapértékkel) töltené ki
    const rows = [
      { sub_dimension_code: 'env_noise', preferred_max_value: 2, acceptable_max_value: 3, importance_level: 'high' },
      { sub_dimension_code: 'location_type', preferred_categories_json: ['remote', 'hybrid'], acceptable_categories_json: ['remote', 'hybrid', 'office'], importance_level: 'essential' },
      { sub_dimension_code: 'time_shift_work', preferred_boolean: false, acceptable_boolean_json: [false] },
      { sub_dimension_code: 'social_public_contact', is_unknown: true, unknown_reason: 'depends' },
    ]
    let dims = { error: null }
    for (const r of rows) { dims = await u.c.from('career_profile_dimensions').insert({ career_profile_id: cp.id, ...r }); if (dims.error) break }
    if (dims.error) throw new Error(`dims: ${dims.error.message}`)
    const skillIds = (await db.query(`select id, code from skills where code = any($1)`, [['data-entry', 'attention-to-detail', 'rule-following', 'file-management', 'word-processing', 'internet-search']])).rows
    const us = await u.c.from('user_skills').insert(skillIds.map((s, i) => ({ user_id: u.id, skill_id: s.id, proficiency: 'basic', is_confident: true, enjoys_it: i % 2 === 0 })))
    if (us.error) throw new Error(`skills: ${us.error.message}`)
    const fam = (await db.query(`select id from job_families where slug = any($1)`, [['admin-strukturalt', 'adatbevitel-adatkezeles']])).rows
    const ci = await u.c.from('career_interests').insert(fam.map(f => ({ user_id: u.id, job_family_id: f.id, interest_level: 'interested', has_experience: false })))
    if (ci.error) throw new Error(`interests: ${ci.error.message}`)
    return { ...u, profileId: cp.id }
  }
  /** Jóváhagyott szintetikus munkáltató + munkakörök + aktív lehetőségek (változatos környezeti adatokkal). */
  async function employerWithOpportunities(adminUser) {
    const emp = await mkUser('emp')
    await emp.c.rpc('vk_record_legal_event', { p_event_type: 'employer_terms_accepted' })
    const reg = (await emp.c.from('vk_employers').insert({ owner_user_id: emp.id, organization_name: `E2E-SZINTETIKUS ${tag} Kft`, contact_email: `${tag}-c@e2e.invalid` }).select('id').single())
    if (reg.error) throw new Error(`employer: ${reg.error.message}`)
    const st = await adminUser.c.rpc('vk_admin_set_employer_status', { p_employer_id: reg.data.id, p_new_status: 'approved' })
    if (st.error) throw new Error(`approve: ${st.error.message}`)
    const wp = (await emp.c.from('vk_employer_workplaces').insert({ vk_employer_id: reg.data.id, name_hu: 'Szintetikus telephely', city: 'Titkosváros-E2E' }).select('id').single()).data
    const specs = [
      { key: 'A', title: `${tag} Csendes adatrögzítő`, family: 'adatbevitel-adatkezeles', employment: 'part_time',
        env: { location_type: { categorical_value: 'remote' }, time_schedule_type: { categorical_value: 'flex' }, env_noise: { ordinal_value: 1 }, time_shift_work: { boolean_value: false }, env_crowding: { ordinal_value: 1 } },
        unknowns: { comm_customer: 'varies' } },
      { key: 'B', title: `${tag} Raktári összekészítő`, family: 'keszlet-logisztika', employment: 'full_time',
        env: { location_type: { categorical_value: 'on_site' }, time_schedule_type: { categorical_value: 'shift' }, env_noise: { ordinal_value: 4 }, time_shift_work: { boolean_value: true } },
        unknowns: {} },
      { key: 'C', title: `${tag} Irodai asszisztens`, family: 'admin-strukturalt', employment: null,
        env: { location_type: { categorical_value: 'hybrid' } },
        unknowns: { env_noise: 'dont_know' } },
    ]
    const out = {}
    for (const s of specs) {
      const role = (await emp.c.from('vk_job_roles').insert({ vk_employer_id: reg.data.id, workplace_id: wp.id, title_hu: s.title, job_family_slug: s.family, employment_type: s.employment }).select('id').single())
      if (role.error) throw new Error(`role: ${role.error.message}`)
      const rows = Object.entries(s.env).map(([code, v]) => ({ job_role_id: role.data.id, sub_dimension_code: code, data_source: 'SELF_REPORTED', ...v }))
      const ev = await emp.c.from('job_role_env_values').insert(rows); if (ev.error) throw new Error(`env: ${ev.error.message}`)
      await emp.c.from('job_role_env_values').update({ employer_note: 'BELSO-MEGJEGYZES-E2E' }).eq('job_role_id', role.data.id)
      const un = Object.entries(s.unknowns).map(([code, reason]) => ({ job_role_id: role.data.id, sub_dimension_code: code, reason }))
      if (un.length) { const r = await emp.c.from('vk_job_role_env_unknowns').insert(un); if (r.error) throw new Error(`unknowns: ${r.error.message}`) }
      const act = await emp.c.from('vk_job_roles').update({ status: 'active', published_at: new Date().toISOString() }).eq('id', role.data.id)
      if (act.error) throw new Error(`activate role: ${act.error.message}`)
      const opp = await emp.c.from('vk_opportunities').insert({ vk_employer_id: reg.data.id, job_role_id: role.data.id, description_hu: `Szintetikus lehetőség (${s.key}) ${tag}.`, application_method: 'EXTERNAL_URL', application_url: 'https://example.invalid/jelentkezes', status: 'draft' }).select('id').single()
      if (opp.error) throw new Error(`opp: ${opp.error.message}`)
      const oa = await emp.c.from('vk_opportunities').update({ status: 'active' }).eq('id', opp.data.id)
      if (oa.error) throw new Error(`opp activate: ${oa.error.message}`)
      out[s.key] = { roleId: role.data.id, oppId: opp.data.id, title: s.title }
    }
    return { emp, employerId: reg.data.id, opps: out }
  }
  async function adminUser() {
    const a = await mkUser('admin'); await db.query(`update profiles set role='admin' where id=$1`, [a.id]); return a
  }
  async function cleanup() {
    for (const id of uids) await admin.auth.admin.deleteUser(id).catch(() => {})
  }
  return { admin, mkUser, consent, seeker, employerWithOpportunities, adminUser, cleanup, uids }
}
