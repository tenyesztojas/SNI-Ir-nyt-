#!/usr/bin/env node
/**
 * A tesztfixture-preferenciák a VALÓDI triggerrel (validate_career_profile_dimension_type) – csak helyi Docker-Supabase.
 * Egyetlen tranzakcióban, a végén ROLLBACK (nem marad adat): mind az 51 aldimenzióra beszúr; negatív kontroll: a régi,
 * értéktípus-alapú fixture RANGE_PREFERENCE aldimenzióra P0001-et kell kapjon (a trigger nincs megkerülve/lazítva).
 * Kilépés: 0 PASS, 1 FAIL.
 */
import { readFileSync } from 'node:fs'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { preferenceColumns } from '../e2e/_vkmm-preference-fixture.mjs'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const dbUrl = need(process.env, 'VK_TEST_DB_URL'); assertKarrierTestTarget({ env: process.env, urls: [dbUrl] })
const { VKMM_SUB_DIMENSIONS } = await import(new URL('../../lib/vedett-karrier/seed/vkmm-seed.ts', import.meta.url).href)
const uid = JSON.parse(readFileSync('.vk-test-env/credentials.local.json', 'utf8')).E2E_RLS_ID
const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
let fail = 0
const ok = (c, n, why = '') => { console.log(`${c ? 'PASS' : 'FAIL'}: ${n}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const ins = (cp, code, cols) => { const k = Object.keys(cols)
  return db.query(`insert into career_profile_dimensions (career_profile_id, sub_dimension_code, ${k.join(',')}) values ($1,$2,${k.map((_, i) => `$${i + 3}`).join(',')})`, [cp, code, ...Object.values(cols)]) }
try {
  await db.query('begin')
  // a (user_id, is_active) egyedi: a tesztfiók korábbi (más csomagok által létrehozott) profiljait a tranzakción belül eltávolítjuk (ROLLBACK visszaállítja)
  await db.query(`delete from career_profiles where user_id=$1`, [uid])
  const cp = (await db.query(`insert into career_profiles (user_id, is_active) values ($1, true) returning id`, [uid])).rows[0].id
  const bad = []
  for (const s of VKMM_SUB_DIMENSIONS) {
    await db.query('savepoint s')
    try { await ins(cp, s.code, preferenceColumns(s)); await db.query('release savepoint s') }
    catch (e) { bad.push(`${s.code} (${s.comparison_type}): ${e.message}`); await db.query('rollback to savepoint s') }
  }
  ok(bad.length === 0, `mind a ${VKMM_SUB_DIMENSIONS.length} aldimenzió fixture-je átmegy a valódi triggeren (5 összehasonlítási típus)`, bad.slice(0, 3).join('; '))
  const rp = VKMM_SUB_DIMENSIONS.find(s => s.comparison_type === 'RANGE_PREFERENCE')
  const cp2 = (await db.query(`insert into career_profiles (user_id, is_active) values ($1, false) returning id`, [uid])).rows[0].id
  await db.query('savepoint n')
  let code = null
  try { await ins(cp2, rp.code, { preferred_max_value: 2, acceptable_max_value: 3 }) } catch (e) { code = e.code }
  await db.query('rollback to savepoint n')
  ok(code === 'P0001', `negatív kontroll: hiányos RANGE_PREFERENCE (${rp.code}) → P0001 (a trigger érvényes)`, `kapott: ${code}`)
} finally { await db.query('rollback').catch(() => {}); await db.end() }
console.log(`\npreferencia-fixture DB-teszt: ${fail ? 'FAIL' : 'PASS'} (tranzakció visszagörgetve)`)
process.exit(fail ? 1 : 0)
