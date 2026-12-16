#!/usr/bin/env node
/**
 * Karrier tesztkörnyezet – adatbázis-telepítés a manifest szerint (alapból csak terv)
 *
 *   node scripts/vk-test-env/apply-db.mjs                 → terv (semmit nem módosít)
 *   node scripts/vk-test-env/apply-db.mjs --apply         → alkalmazás
 *   node scripts/vk-test-env/apply-db.mjs --apply --with-fixture   → + szintetikus régi fixture
 *   node scripts/vk-test-env/apply-db.mjs --apply --stop-before=fixture-legacy  → csak az alap + VK + hotfix
 *
 * Környezeti változók (a titkok nem kerülnek naplóba):
 *   VK_TEST_PROJECT_REF   az ÚJ Karrier teszt-Supabase projekt azonosítója (kötelező)
 *   VK_TEST_DB_URL        adatbázis-kapcsolat (Session pooler vagy direct), jelszóval – TITOK
 *   VK_TEST_DB_CA_FILE    opcionális: a projekt SSL-tanúsítványa (Dashboard → Database → SSL)
 *   VK_TEST_LEGACY_USER_ID  a --with-fixture-hez: a legacy tesztfiók auth.users azonosítója
 *
 * Függőség: npm i --no-save pg@8
 * Biztonság: _guard.mjs (engedélyezett ref, tiltólista), manifest-hash ellenőrzés, idegen
 * modul tábláinak jelenlétekor leáll, minden lépés naplózva a vk_test_env.applied táblában.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assertKarrierTestTarget, need, main, maskUrl, GuardError } from './_guard.mjs'
import { loadManifest } from './manifest.mjs'

const args = new Set(process.argv.slice(2))
const APPLY = args.has('--apply')
const WITH_FIXTURE = args.has('--with-fixture')
const LOCAL_SCRATCH = args.has('--local-scratch')   // csak a fejlesztői önellenőrzéshez (helyi Postgres)

const ALLOWED_PUBLIC_TABLES = /^(profiles|employers|vk_[a-z_]+|job_[a-z_]+|vkmm_[a-z_]+|career_[a-z_]+|skills|industries|user_skills|work_preference_documents)$/

await main(async () => {
  const env = process.env
  const dbUrl = need(env, 'VK_TEST_DB_URL')
  if (LOCAL_SCRATCH) {
    const u = new URL(dbUrl)
    const isLocal = ['localhost', '127.0.0.1', ''].includes(u.hostname) || u.hostname.startsWith('%2F') || u.searchParams.get('host')?.startsWith('/')
    if (!isLocal || !/scratch/.test(u.pathname)) throw new GuardError('--local-scratch csak helyi, „scratch” nevű adatbázison engedélyezett.')
    console.log('FIGYELEM: helyi önellenőrző mód (nem hosztolt projekt).')
  } else {
    assertKarrierTestTarget({ env, urls: [dbUrl, need(env, 'VK_TEST_SUPABASE_URL')] })
  }
  const { manifest, root } = loadManifest()
  let steps = manifest.order.filter(s => !s.optional || (s.id === 'fixture-legacy' && WITH_FIXTURE))
  // --stop-before=<id>: csak az adott lépés ELŐTTI lépések (pl. a tesztfiókok létrehozása előtt)
  const stopArg = process.argv.find(a => a.startsWith('--stop-before='))
  if (stopArg) {
    const id = stopArg.split('=')[1]
    const idx = manifest.order.findIndex(s => s.id === id)
    if (idx < 0) throw new GuardError(`Ismeretlen lépés: ${id}`)
    steps = steps.filter(s => manifest.order.indexOf(s) < idx)
  }

  console.log(`Cél: ${maskUrl(dbUrl)}`)
  console.log(`Mód: ${APPLY ? 'ALKALMAZÁS' : 'csak terv (--apply nélkül semmi nem módosul)'}`)
  steps.forEach(s => console.log(`  ${String(s.order).padStart(2)}. ${s.id.padEnd(22)} ${s.path}`))

  let pg
  try { pg = (await import('pg')).default } catch { throw new Error('A pg csomag hiányzik: npm i --no-save pg@8') }
  const ssl = (LOCAL_SCRATCH || env.VK_TEST_TARGET === 'local') ? false
    : env.VK_TEST_DB_CA_FILE ? { ca: readFileSync(env.VK_TEST_DB_CA_FILE, 'utf8'), rejectUnauthorized: true }
    : { rejectUnauthorized: true }
  const client = new pg.Client({ connectionString: dbUrl, ssl })
  await client.connect()
  try {
    // Idegen modul tábláinak jelenléte → nem az üres Karrier tesztprojekt
    const { rows: tables } = await client.query(
      "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
    const foreign = tables.map(r => r.table_name).filter(t => !ALLOWED_PUBLIC_TABLES.test(t))
    if (foreign.length) throw new GuardError(`A célban más modul táblái vannak (${foreign.slice(0, 5).join(', ')}…) – ez nem az üres Karrier tesztprojekt.`)

    if (!APPLY) { console.log('Terv kész. Alkalmazáshoz: --apply'); return }

    await client.query(`create schema if not exists vk_test_env;
      create table if not exists vk_test_env.applied(step_id text primary key, path text not null, sha256 text not null, applied_at timestamptz not null default now());
      revoke all on schema vk_test_env from public, anon, authenticated;`)
    // Supabase migrációs napló – a hosztolt/éles projekttel azonos szerkezet (a CLI saját DDL-je).
    // Csak 14 jegyű verziójú supabase/migrations fájl kerül bele, és csak SIKERES alkalmazás után,
    // ugyanabban a tranzakcióban, mint maga a migráció. Fiktív bejegyzés nincs.
    await client.query(`create schema if not exists supabase_migrations;
      create table if not exists supabase_migrations.schema_migrations(version text not null primary key, statements text[], name text);`)
    const { rows: done } = await client.query('select step_id, sha256 from vk_test_env.applied')
    const doneBy = new Map(done.map(r => [r.step_id, r.sha256]))
    const logInsert = async (s, sql) => {
      const m = /^supabase\/migrations\/(\d{14})_([a-z0-9_]+)\.sql$/.exec(s.path)
      if (!m) return
      await client.query(`insert into supabase_migrations.schema_migrations(version, statements, name) values ($1, $2, $3)
        on conflict (version) do nothing`, [m[1], [sql], m[2]])
    }

    for (const s of steps) {
      if (doneBy.has(s.id)) {
        if (doneBy.get(s.id) !== s.sha256) throw new GuardError(`${s.id}: korábban más tartalommal alkalmazva – kézi vizsgálat szükséges.`)
        // Pótlás: csak a vk_test_env.applied szerint igazoltan, azonos hash-sel alkalmazott lépés
        await logInsert(s, readFileSync(join(root, s.path), 'utf8'))
        console.log(`  KIHAGYVA ${s.id} (már alkalmazva)`)
        continue
      }
      let sql = readFileSync(join(root, s.path), 'utf8')
      if (s.params?.includes('legacy_user_id')) {
        const id = need(env, 'VK_TEST_LEGACY_USER_ID')
        if (!/^[0-9a-f-]{36}$/i.test(id)) throw new GuardError('VK_TEST_LEGACY_USER_ID nem UUID.')
        sql = sql.replaceAll(":'legacy_user_id'", `'${id}'`)
      }
      const selfTransactional = /^\s*BEGIN\s*;/im.test(sql)
      try {
        if (selfTransactional) {
          await client.query(sql)                              // a fájl saját BEGIN/COMMIT-tal fut (atomi F1)
        } else {
          await client.query('BEGIN'); await client.query(sql)
        }
        if (selfTransactional) await client.query('BEGIN')   // a saját COMMIT után: nyilvántartás külön tranzakcióban
        await client.query('insert into vk_test_env.applied(step_id, path, sha256) values ($1,$2,$3)', [s.id, s.path, s.sha256])
        await logInsert(s, sql)
        await client.query('COMMIT')
        console.log(`  OK      ${s.id}`)
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {})
        throw new Error(`${s.id} sikertelen, visszagörgetve: ${e.message}`)
      }
    }
    console.log('Minden lépés alkalmazva.')
  } finally {
    await client.end()
  }
})
