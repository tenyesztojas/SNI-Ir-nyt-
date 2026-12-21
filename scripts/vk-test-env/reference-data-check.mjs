#!/usr/bin/env node
/**
 * Tényleges referenciacsomag (pl. v0.5) helyi importja és ellenőrzése – csak helyi Docker-Supabase.
 * Bemenet: VK_REFERENCE_DIR (alap: .vk-test-env/reference, gitignore-olt): vk-reference-data-v1.json,
 * vk-skills-description-hu.json. A csomag nem kerül a repóba (KSH/forrásfeltételek nyitottak).
 * Ellenőrzi: dry-run, import, ismételt import változatlansága, darabszámok az állomány szerint,
 * ismeretlen = érték nélkül, a nem validált kapcsolat nem jóváhagyott, 60 leírás, és hogy a nem validált
 * képességkapcsolatok nem lépnek a Karrieriránytű képességforrása helyébe.
 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { assertKarrierTestTarget, need, main } from './_guard.mjs'
import { runImport, runSkillDescriptionImport } from './import-reference-data.mjs'

let fail = 0
const ok = (c, n, why = '') => { console.log(`${c ? 'PASS' : 'FAIL'}: ${n}${c ? '' : ' – ' + why}`); if (!c) fail++ }
await main(async () => {
  if (process.env.VK_TEST_TARGET !== 'local') throw new Error('Csak helyi Docker-Supabase-en (VK_TEST_TARGET=local).')
  const dbUrl = need(process.env, 'VK_TEST_DB_URL'); assertKarrierTestTarget({ env: process.env, urls: [dbUrl] })
  const dir = process.env.VK_REFERENCE_DIR ?? '.vk-test-env/reference'
  const file = join(dir, 'vk-reference-data-v1.json'), desc = join(dir, 'vk-skills-description-hu.json')
  if (!existsSync(file) || !existsSync(desc)) { console.log(`SKIP: a referenciacsomag nincs a ${dir} mappában (nem jelölt sikeresnek).`); process.exit(3) }
  const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  const entries = data.job_family_env_profile.flatMap(f => f.entries)
  const exp = { skills: data.job_family_skills.length, fams: data.job_family_env_profile.length, entries: entries.length,
    value: entries.filter(e => e.status === 'value').length, unknown: entries.filter(e => e.status === 'unknown').length }
  console.log(`Állomány: ${data.dataset.id} ${data.dataset.version} · ${JSON.stringify(exp)}`)
  const pg = (await import('pg')).default
  const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
  const ds = [data.dataset.id, data.dataset.version]
  const snap = async () => JSON.stringify((await db.query(`select
      (select count(*) from job_family_skills where dataset_id=$1 and dataset_version=$2)::int s,
      (select count(*) from job_family_env_profile where dataset_id=$1 and dataset_version=$2)::int f,
      (select md5(string_agg(profile_entries::text, '|' order by job_family_id)) from job_family_env_profile where dataset_id=$1) h,
      (select count(*) from vk_reference_import_log where dataset_id=$1)::int l`, ds)).rows[0])
  try {
    let r = await runImport({ file, apply: false, client: db }); ok(r.ok, 'dry-run (séma, idegen kulcsok, tartományok, duplikáció)', r.errors?.slice(0, 5).join('; '))
    r = await runImport({ file, apply: true, client: db }); ok(r.ok, 'import', r.errors?.slice(0, 5).join('; '))
    const first = await snap()
    r = await runImport({ file, apply: true, client: db }); ok(r.ok && (await snap()) === first, 'ismételt import változatlan')
    const c = JSON.parse(first); ok(c.s === exp.skills && c.f === exp.fams, `rekordszám: ${c.s} képességkapcsolat, ${c.f} család`)
    const e = (await db.query(`select count(*) filter (where x->>'status'='value')::int v, count(*) filter (where x->>'status'='unknown')::int u,
        count(*) filter (where x->>'status'='unknown' and (x ? 'typical_ordinal' or x ? 'typical_category' or x ? 'typical_boolean' or x ? 'typical_frequency'))::int bad
      from job_family_env_profile, jsonb_array_elements(profile_entries) x where dataset_id=$1`, [ds[0]])).rows[0]
    ok(e.v === exp.value && e.u === exp.unknown, `környezeti bejegyzés: ${e.v} érték, ${e.u} ismeretlen`)
    ok(e.bad === 0, 'ismeretlen bejegyzés érték nélkül (nem nulla)')
    const v = (await db.query(`select validation_status, count(*)::int n from job_family_skills where dataset_id=$1 group by 1`, [ds[0]])).rows
    ok(!v.some(x => ['internally_reviewed', 'expert_validated'].includes(x.validation_status)) || data.job_family_skills.some(s => s.provenance.validation_status !== 'unvalidated'),
      `validációs státuszok az állomány szerint: ${JSON.stringify(v)}`)
    // csak ennek az állománynak a sorai (a szintetikus importteszt saját, jóváhagyott sora ugyanebben a helyi DB-ben nem számít bele)
    const approved = (await db.query(`select count(*)::int n from job_family_skills where dataset_id=$1 and validation_status in ('internally_reviewed','expert_validated')`, [ds[0]])).rows[0].n
    ok(approved === data.job_family_skills.filter(s => ['internally_reviewed', 'expert_validated'].includes(s.provenance.validation_status)).length,
      `jóváhagyott képességkapcsolat (Karrieriránytű forrás): ${approved} – nem validált nem lép a core_skills_json helyébe`)
    const prov = (await db.query(`select count(*)::int n from job_family_skills where dataset_id=$1 and (provenance->>'kind') is null`, [ds[0]])).rows[0].n
    ok(prov === 0, 'minden képességkapcsolat forráskövetett')
    r = await runSkillDescriptionImport({ file: desc, apply: true, client: db }); ok(r.ok, 'képességleírások importja', r.errors?.slice(0, 5).join('; '))
    const nd = JSON.parse(readFileSync(desc, 'utf8').replace(/^\uFEFF/, '')).length
    const d = (await db.query(`select count(*) filter (where description_hu is not null and description_hu <> '')::int n, count(*)::int t from skills`)).rows[0]
    ok(d.n === nd, `magyar képességleírás: ${d.n}/${d.t}`)
    r = await runSkillDescriptionImport({ file: desc, apply: true, client: db }); ok(r.ok, 'leírások ismételt importja')
  } finally { await db.end() }
  console.log(`\nreferenciacsomag: ${13 - fail} PASS, ${fail} FAIL`)
  process.exit(fail ? 1 : 0)
})
