#!/usr/bin/env node
/**
 * F8 – integrációs teszt a helyi Docker-Supabase-en: v0.6 csomag (SZINTETIKUS bemenet, valódi pipeline) → import (valódi
 * importáló, valódi táblák és kódlisták) → validációs köteg (valódi betöltő logika) → az F9 tételekben a forrásérték mellett
 * a fő jelölt és a rangsor nélküli alternatívák; RLS: szakértő látja, kívülálló nem; licencszűrt (KSH) adat nincs a DB-ben.
 *   VK_TEST_TARGET=local … node scripts/vk-test-env/reference-alternatives-db-test.mjs
 * IZOLÁCIÓ a közös stacken: minden írás EGY külső tranzakcióban történik, amely a végén ROLLBACK – az importáló saját
 * BEGIN/COMMIT-ja mentési ponttá alakul (más agent semmit nem lát, a megosztott referenciatáblák változatlanok maradnak).
 * Az RLS-ellenőrzés ugyanebben a tranzakcióban SET LOCAL ROLE authenticated + request.jwt.claims mellett fut. A két
 * szintetikus fiók (egyedi előtag, @e2e.invalid) a végén törlődik. Kilépés: 0 PASS · 1 FAIL · 2 megtagadva.
 */
import { writeFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { buildV06, parseOnetTable } from './reference-pipeline-v06.mjs'
import { runImport } from './import-reference-data.mjs'
import { itemsFromPackage } from './validation-batch-import.mjs'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en (VK_TEST_TARGET=local).'); process.exit(2) }
const env = process.env
const dbUrl = need(env, 'VK_TEST_DB_URL'), api = need(env, 'VK_TEST_SUPABASE_URL'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY')
assertKarrierTestTarget({ env, urls: [dbUrl, api] })
const pg = (await import('pg')).default
const { createClient } = await import('@supabase/supabase-js')
const { VKMM_SUB_DIMENSIONS } = await import(new URL('../../lib/vedett-karrier/seed/vkmm-seed.ts', import.meta.url).href)
const methodology = JSON.parse(readFileSync(new URL('../../docs/vedett-karrier/reference/v06-methodology.json', import.meta.url), 'utf8'))
const srcMapping = JSON.parse(readFileSync(new URL('../../docs/vedett-karrier/reference/v06-source-mapping.json', import.meta.url), 'utf8'))

let fail = 0, n = 0
const ok = (c, name, why = '') => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const tag = `vkf8alt-${Date.now()}-${process.pid}`
const KSH_SECRET = `KSH-NYERS-${tag}`

// ── SZINTETIKUS bemenet (O*NET-formátum, kitalált SYN.* azonosítók; valódi családslugok a kódlista-ellenőrzéshez) ──
const HEAD = 'O*NET-SOC Code\tElement ID\tElement Name\tScale ID\tCategory\tData Value\tN\tRecommend Suppress'
const WC = ['Sounds, Noise Levels Are Distracting or Uncomfortable', 'Physical Proximity', 'Telephone Conversations', 'Face-to-Face Discussions', 'E-Mail',
  'Letters and Memos', 'Deal With External Customers', 'Work With Work Group or Team', 'Contact With Others', 'Importance of Repeating Same Tasks',
  'Time Pressure', 'Freedom to Make Decisions', 'Spend Time Making Repetitive Motions', 'Outdoors, Exposed to Weather', 'Outdoors, Under Cover']
const AB = ['Finger Dexterity', 'Manual Dexterity']
const SOCS = ['11-1111.00', '22-2222.00']
const rows = (names, p, scale) => SOCS.flatMap(s => names.map((nm, i) => `${s}\tSYN.${p}${i}\t${nm}\t${scale}\tn/a\t2.2\t20\tN`))
const tables = { work_context: parseOnetTable([HEAD, ...rows(WC, 'W', 'CX')].join('\n')), abilities: parseOnetTable([HEAD, ...rows(AB, 'A', 'IM')].join('\n')) }
const base = {
  dataset: { id: 'vk-f8-alt-szintetikus', version: '0.5.0', created_at: '2026-12-01', methodology_ref: 'SZINTETIKUS',
    sources: [{ source_id: 'synthetic', name: 'Szintetikus', version: '0', license: 'szintetikus – teszt', url: 'https://example.test' },
      { source_id: 'ksh', name: 'KSH', version: 'FEOR-08', license: 'KSH – korlátozott', url: 'https://example.test/ksh' }] },
  job_family_skills: [{ job_family_slug: 'admin-strukturalt', skill_code: 'data-entry', relevance: 'core', provenance: { kind: 'professional_inference', source_id: 'ksh', source_value: KSH_SECRET, validation_status: 'unvalidated' } }],
  job_family_env_profile: [{ job_family_slug: 'admin-strukturalt', notes_hu: null, entries: [] }, { job_family_slug: 'novenyek-kornyezet', notes_hu: null, entries: [] }],
}
const crosswalk = {
  'admin-strukturalt': { primary: { onet_soc: SOCS, isco08: ['4110'], feor08: ['4131'] }, uncertainty: 'medium', rationale_hu: 'SZINTETIKUS fő jelölt (teszt).',
    alternatives: [{ system: 'onet_soc', code: '33-3333.00', rationale_hu: 'SZINTETIKUS alternatíva.', uncertainty: 'high' },
      { system: 'isco08', code: '4132', rationale_hu: 'SZINTETIKUS ISCO-alternatíva.', uncertainty: 'low' },
      { system: 'feor08', code: '4131', rationale_hu: 'KSH – nem kerülhet ki.', uncertainty: 'low' }] },
}
const { data } = buildV06({ base, methodology, mapping: srcMapping, subDims: VKMM_SUB_DIMENSIONS, tables, crosswalk, synthetic: true, version: '0.6.0', date: '2026-12-28', onetVersion: '31.0' })
const dir = mkdtempSync(join(tmpdir(), 'vkf8alt-')), file = join(dir, 'pkg.json'); writeFileSync(file, JSON.stringify(data))

const admin = createClient(api, svc, { auth: { persistSession: false } })
const users = {}
for (const role of ['expert', 'outsider']) {
  const { data: u, error } = await admin.auth.admin.createUser({ email: `${tag}-${role}@e2e.invalid`, password: `T${tag}!aA1`, email_confirm: true })
  if (error) { console.error(error.message); process.exit(1) }
  users[role] = u.user.id
}
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
// az importáló BEGIN/COMMIT/ROLLBACK-je mentési pont a külső (végül visszagörgetett) tranzakción belül
const sp = { query: (q, p) => db.query(/^\s*BEGIN\s*$/i.test(q) ? 'SAVEPOINT vk_import' : /^\s*COMMIT\s*$/i.test(q) ? 'RELEASE SAVEPOINT vk_import' : /^\s*ROLLBACK\s*$/i.test(q) ? 'ROLLBACK TO SAVEPOINT vk_import' : q, p) }
const snap = async () => (await db.query(`select (select count(*) from job_family_env_profile)::int e, (select count(*) from job_family_skills)::int s,
  (select coalesce(md5(string_agg(job_family_id::text || dataset_id || dataset_version, ',' order by job_family_id)), '') from job_family_env_profile) h,
  (select count(*) from vk_validation_batches where code = $1)::int b`, [tag])).rows[0]
try {
  const before = await snap()
  await db.query('begin')
  // 1. import (valódi importáló, valódi kódlisták) – dry-run, majd alkalmazás a tranzakción belül
  let r = await runImport({ file, apply: false, client: sp }); ok(r.ok && r.dryRun, 'import dry-run: séma + megfeleltetés-kapu + kódlisták rendben', r.errors?.join('; '))
  const bad = structuredClone(data); bad.job_family_occupation_mapping[0].alternatives.reverse(); writeFileSync(join(dir, 'bad.json'), JSON.stringify(bad))
  r = await runImport({ file: join(dir, 'bad.json'), apply: false, client: sp }); ok(!r.ok && r.errors.some(e => /nem kanonikus/.test(e)), 'import: nem kanonikus (rangsort sugalló) alternatíva-sorrend elutasítva')
  const bad2 = structuredClone(data); bad2.job_family_occupation_mapping[0].alternatives[0].rank = 1; writeFileSync(join(dir, 'bad2.json'), JSON.stringify(bad2))
  r = await runImport({ file: join(dir, 'bad2.json'), apply: false, client: sp }); ok(!r.ok && r.errors.some(e => /ismeretlen mező: rank/.test(e)), 'import: rangsormező az alternatíván elutasítva (sémakapu)')
  r = await runImport({ file, apply: true, client: sp }); ok(r.ok && !r.dryRun, 'import alkalmazva (tranzakción belül)', r.errors?.join('; '))
  const env = (await db.query(`select p.dataset_version, p.profile_entries from job_family_env_profile p join job_families f on f.id = p.job_family_id where f.slug = 'admin-strukturalt'`)).rows[0]
  ok(env?.dataset_version === '0.6.0' && env.profile_entries.length === 14, `importált környezeti profil (${env?.profile_entries?.length} bejegyzés)`)
  const sk = (await db.query(`select s.provenance from job_family_skills s join job_families f on f.id = s.job_family_id join skills k on k.id = s.skill_id where f.slug = 'admin-strukturalt' and k.code = 'data-entry'`)).rows[0]
  ok(sk && sk.provenance.source_value === undefined && /licenc/.test(sk.provenance.notes ?? ''), 'licencszűrés: a KSH nyers érték nem került a DB-be (csak a kihagyás ténye)')

  // 2. validációs köteg (a valódi betöltő logikájával)
  const items = itemsFromPackage(data, VKMM_SUB_DIMENSIONS, () => 2)
  const batchId = (await db.query(`insert into vk_validation_batches (code, title_hu, dataset_id, dataset_version, package_sha256) values ($1,'F8 alternatívák (szintetikus)',$2,$3,$4) returning id`,
    [tag, data.dataset.id, data.dataset.version, '0'.repeat(64)])).rows[0].id
  for (const it of items) { const k = Object.keys(it); await db.query(`insert into vk_validation_items (batch_id, ${k.join(',')}) values ($1, ${k.map((_, i) => `$${i + 2}`).join(',')})`, [batchId, ...Object.values(it)]) }
  const inDb = (await db.query(`select item_type, job_family_slug, source_value from vk_validation_items where batch_id = $1`, [batchId])).rows
  ok(inDb.length === items.length && items.length === 29, `köteg: ${inDb.length} tétel (28 környezeti + 1 képesség)`)
  const adm = inDb.filter(i => i.job_family_slug === 'admin-strukturalt')
  ok(adm.every(i => i.source_value?.megfeleltetes?.alternativ_jeloltek?.length === 2), 'minden admin-strukturalt tételben 2 alternatív jelölt a forrásérték mellett')
  const one = adm.find(i => i.item_type === 'environment').source_value
  ok(JSON.stringify(one.megfeleltetes.alternativ_jeloltek.map(a => a.kod)) === '["4132","33-3333.00"]' && one.megfeleltetes.alternativ_jeloltek.every(a => a.indoklas && a.bizonytalansag),
    'alternatívák: kanonikus sorrend, indoklás és bizonytalanság', JSON.stringify(one.megfeleltetes))
  ok(one.forrasertek && Object.keys(one.forrasertek).join() === SOCS.join(), 'az eredeti forrásérték változatlanul megmaradt (forrasertek)')
  ok(inDb.filter(i => i.job_family_slug === 'novenyek-kornyezet').every(i => i.source_value?.megfeleltetes?.alap === 'nincs megfeleltetés' && i.source_value.megfeleltetes.alternativ_jeloltek.length === 0),
    'megfeleltetés nélküli család: „nincs megfeleltetés”, alternatíva nem kitalált')
  const leak = (await db.query(`select count(*)::int c from vk_validation_items where batch_id = $1 and (source_value::text like '%4131%' or source_value::text like '%feor%' or source_value::text like $2)`, [batchId, `%${KSH_SECRET}%`])).rows[0].c
  ok(leak === 0, 'licencszűrés: KSH FEOR-08 kód / nyers érték nincs a validációs tételekben')
  ok(!JSON.stringify(inDb.map(i => i.source_value)).match(/rangsor|pontsz|"rank"|"score"/i), 'nincs rangsor/pontszám a tételekben')

  // 3. RLS (ugyanebben a tranzakcióban): szakértő látja az alternatívákat, kívülálló semmit
  await db.query(`insert into vk_validation_experts (user_id, granted_by, competences) values ($1, $1, '{environment}')`, [users.expert])
  const asUser = async (uid, q, p) => { await db.query('savepoint rls'); try { await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid, role: 'authenticated' })]); await db.query('set local role authenticated'); return (await db.query(q, p)).rows } finally { await db.query('rollback to savepoint rls') } }
  const ex = await asUser(users.expert, `select source_value from vk_validation_items where batch_id = $1 and job_family_slug = 'admin-strukturalt'`, [batchId])
  ok(ex.length === adm.length && ex.every(i => i.source_value.megfeleltetes.alternativ_jeloltek.length === 2), `szakértő (RLS): ${ex.length} tétel, alternatívák láthatók`)
  const out = await asUser(users.outsider, `select id from vk_validation_items where batch_id = $1`, [batchId])
  ok(out.length === 0, 'kívülálló bejelentkezett felhasználó (RLS): 0 tétel')
  await db.query('rollback')
  // 4. izoláció: a közös stacken semmi nem maradt
  const after = await snap()
  ok(JSON.stringify(after) === JSON.stringify(before), 'izoláció: ROLLBACK után a megosztott referenciatáblák és a kötegek változatlanok', `${JSON.stringify(before)} → ${JSON.stringify(after)}`)
} catch (e) { await db.query('rollback').catch(() => {}); ok(false, 'futás', e.stack ?? e.message) }
finally {
  await db.end()
  for (const id of Object.values(users)) await admin.auth.admin.deleteUser(id).catch(() => {})
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\nF8 ALTERNATÍVÁK DB-TESZT: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})`)
process.exit(fail ? 1 : 0)
