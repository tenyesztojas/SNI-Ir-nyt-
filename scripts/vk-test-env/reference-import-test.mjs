#!/usr/bin/env node
/**
 * Referenciaadat-import – integrációs teszt a helyi Docker-Supabase-en (a run-local-docker.sh futtatja).
 * Szintetikus minta: supabase/tests/fixtures/vk-reference-synthetic.json. Hibás JSON, sémahiba, dry-run,
 * import, ismételt import (idempotens), szimulált hiba utáni teljes visszagörgetés.
 */
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { assertKarrierTestTarget, need, main } from './_guard.mjs'
import { runImport } from './import-reference-data.mjs'

let fail = 0
const ok = (c, n, why = '') => { console.log(`${c ? 'PASS' : 'FAIL'}: ${n}${c ? '' : ' – ' + why}`); if (!c) fail++ }

await main(async () => {
  const dbUrl = need(process.env, 'VK_TEST_DB_URL')
  if (process.env.VK_TEST_TARGET !== 'local') throw new Error('Csak helyi Docker-Supabase-en fut (VK_TEST_TARGET=local).')
  assertKarrierTestTarget({ env: process.env, urls: [dbUrl] })
  const pg = (await import('pg')).default
  const client = new pg.Client({ connectionString: dbUrl }); await client.connect()
  const dir = mkdtempSync(join(tmpdir(), 'vkref-'))
  const FIX = 'supabase/tests/fixtures/vk-reference-synthetic.json'
  const count = async () => (await client.query(`select (select count(*) from job_family_skills)::int s, (select count(*) from job_family_env_profile)::int e,
                                                       (select count(*) from vk_reference_import_log)::int l`)).rows[0]
  try {
    const before = await count()
    const bad = join(dir, 'bad.json'); writeFileSync(bad, '{ nem json')
    let r = await runImport({ file: bad, apply: true, client }); ok(!r.ok && /Érvénytelen JSON/.test(r.errors[0]), 'hibás JSON elutasítva')
    const d = JSON.parse(readFileSync(FIX, 'utf8')); d.job_family_skills[0].skill_code = 'nincs-ilyen'
    const fk = join(dir, 'fk.json'); writeFileSync(fk, JSON.stringify(d))
    r = await runImport({ file: fk, apply: true, client }); ok(!r.ok && r.errors.some(e => /ismeretlen képesség/.test(e)), 'idegen kulcs hiba elutasítva')
    r = await runImport({ file: FIX, apply: false, client }); ok(r.ok && r.dryRun, 'dry-run érvényes')
    ok(JSON.stringify(await count()) === JSON.stringify(before), 'dry-run és hibás import után semmi nem változott')
    r = await runImport({ file: FIX, apply: true, client, failAfterSkills: true }); ok(!r.ok && /visszagörgetve/.test(r.errors[0]), 'szimulált hiba → visszagörgetés')
    ok(JSON.stringify(await count()) === JSON.stringify(before), 'visszagörgetés után a részleges írás sem maradt meg')
    r = await runImport({ file: FIX, apply: true, client }); ok(r.ok, 'import sikeres', r.errors?.join('; '))
    const a = await count()
    r = await runImport({ file: FIX, apply: true, client }); ok(r.ok, 'ismételt import sikeres')
    ok(JSON.stringify(await count()) === JSON.stringify(a), 'ismételt import idempotens (nincs duplikáció)')
    const s = (await client.query(`select validation_status, dataset_version, provenance->>'kind' k from job_family_skills where dataset_id='vk-szintetikus-teszt' order by relevance`)).rows
    ok(s.length === 2 && s.some(x => x.validation_status === 'unvalidated') && s.every(x => x.dataset_version === '0.0.1' && x.k), 'forráskövetés és validációs státusz tárolva')
    const e = (await client.query(`select profile_entries from job_family_env_profile where dataset_id='vk-szintetikus-teszt'`)).rows[0]?.profile_entries ?? []
    ok(e.some(x => x.status === 'unknown' && x.typical_ordinal === undefined), 'ismeretlen érték érték nélkül tárolva (nem 0)')
    const anon = await client.query(`select has_table_privilege('anon','public.vk_reference_import_log','select') a`)
    ok(anon.rows[0].a === false, 'importnapló kliensről nem olvasható')
  } finally { await client.end() }
  console.log(`\nreferencia-import: ${11 + 2 - fail} PASS, ${fail} FAIL`)
  process.exit(fail ? 1 : 0)
})
