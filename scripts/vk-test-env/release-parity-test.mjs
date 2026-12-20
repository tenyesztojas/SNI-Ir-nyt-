#!/usr/bin/env node
/**
 * Védett Karrier – paritásos release-teszt a helyi Docker-Supabase-en (run-local-docker.sh --parity hívja,
 * a „alap + VK + hotfix” lépés után, az F1 előtt).
 *
 * A TÉNYLEGES release-fájlt (supabase/deploy/vk_karrier_release_single_tx.sql) futtatja a production
 * verziójához igazított Supabase-image-en (PG 17.6, supabase_vault 0.3.1), nem superuser `postgres` szerepkörrel,
 * szintetikus F1-átállási adatokkal. Egyetlen eltérés a production-futástól: a záró COMMIT helyett ROLLBACK,
 * így a beépített utóellenőrzés lefut, az adatbázis pedig a következő runner-lépésekhez érintetlen marad.
 * Negatív próbák: hibainjektálás → teljes visszagörgetés; részleges állapot → preflight STOP.
 * Bizonyítékkategória: ALT-DOCKER-PARITY (helyi; NEM hosztolt tesztkapu).
 */
import { pathToFileURL } from 'node:url'   // Windows-biztos főmodul-ellenőrzés
import { readFileSync } from 'node:fs'
import { assertKarrierTestTarget, need, main } from './_guard.mjs'
import { collectFacts, evaluate, releaseState } from '../vk-release/preflight-lib.mjs'

const TX = 'supabase/deploy/vk_karrier_release_single_tx.sql'
const FIXTURE = 'supabase/test-env/karrier/90_synthetic_legacy_fixture.sql'
const SYN_USER = 'e2e00000-0000-4000-8000-00000000f1a0'   // szintetikus, csak a tranzakción belül létezik
let fail = 0
const ok = (c, n, why = '') => { console.log(`${c ? 'PASS' : 'FAIL'}: ${n}${c ? '' : ' – ' + why}`); if (!c) fail++ }

/** A release-fájl átalakítása próbafuttatáshoz: szintetikus adat a BEGIN után, ROLLBACK a COMMIT helyett. */
export function dryRunSql(tx, fixture, { inject = '', userId = '' } = {}) {
  const lines = tx.split('\n').filter(l => !l.startsWith('\\'))
  const b = lines.indexOf('BEGIN;'), c = lines.lastIndexOf('COMMIT;')
  if (b < 0 || c < b || lines.filter(l => l === 'BEGIN;').length !== 1 || lines.filter(l => l === 'COMMIT;').length !== 1)
    throw new Error('a release-fájl szerkezete nem a várt (egy BEGIN; / egy COMMIT;)')
  // userId: a helyi GoTrue-val létrehozott szintetikus legacy fiók (Windows-futtató); nélküle tranzakción belüli auth.users-csonk
  if (userId && !/^[0-9a-f-]{36}$/.test(userId)) throw new Error('érvénytelen userId')
  const uid = userId || SYN_USER
  const seed = [...(userId ? [] : [`INSERT INTO auth.users(id, email) VALUES ('${SYN_USER}', 'f1-legacy-syn@e2e.invalid') ON CONFLICT DO NOTHING;`]),
    fixture.split('\n').filter(l => !l.startsWith('\\')).join('\n').replaceAll(":'legacy_user_id'", `'${uid}'`)]
  return [...lines.slice(0, b + 1), ...seed, ...lines.slice(b + 1, c), inject, 'ROLLBACK;', ...lines.slice(c + 1)].join('\n')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(async () => {
  if (process.env.VK_TEST_TARGET !== 'local') throw new Error('Csak helyi Docker-Supabase-en (VK_TEST_TARGET=local).')
  const dbUrl = need(process.env, 'VK_TEST_DB_URL'); assertKarrierTestTarget({ env: process.env, urls: [dbUrl] })
  const pg = (await import('pg')).default
  const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
  try {
    const pre = evaluate(await collectFacts(db), { env: 'local', phase: 'pre', parity: true, dbUrl })
    for (const c of pre.checks.filter(c => c.status === 'FAIL')) console.log(`  preflight FAIL ${c.id}: ${c.detail}`)
    ok(pre.result !== 'FAIL', 'paritásos preflight (PG 17.6, Vault 0.3.1, nem superuser, hotfix a naplóban, állapot: none)')
    const lf = p => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')   // Windows autocrlf-tűrő
    const tx = lf(TX), fx = lf(FIXTURE)
    const userId = process.env.VK_TEST_LEGACY_USER_ID ?? ''
    try { await db.query(dryRunSql(tx, fx, { userId })); ok(true, 'tényleges release-fájl szintetikus F1-adatokkal: lefutott, beépített utóellenőrzés PASS (ROLLBACK)') }
    catch (e) { await db.query('ROLLBACK').catch(() => {}); ok(false, 'release-fájl próbafuttatás', `${e.code ?? ''} ${e.message}`) }
    ok(releaseState(await collectFacts(db)) === 'none', 'próbafuttatás után az adatbázis érintetlen (állapot: none)')
    try { await db.query(dryRunSql(tx, fx, { inject: 'SELECT 1/0;', userId })); ok(false, 'hibainjektálás', 'nem állt le') }
    catch { await db.query('ROLLBACK').catch(() => {}); ok(releaseState(await collectFacts(db)) === 'none', 'hibainjektálás: leállt, teljes visszagörgetés') }
    await db.query('BEGIN')
    await db.query(`INSERT INTO supabase_migrations.schema_migrations(version, name) VALUES ('20261213000000', 'paritas-proba')`)
    ok(releaseState(await collectFacts(db, { inTransaction: true })) === 'partial', 'részleges állapot észlelve → STOP (funkciókapu nem nyitható)')
    await db.query('ROLLBACK')
  } finally { await db.end() }
  if (fail) throw new Error(`${fail} paritásos ellenőrzés sikertelen`)
})
