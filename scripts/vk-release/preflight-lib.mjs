/**
 * Védett Karrier – read-only preflight: tények gyűjtése és kiértékelése (közös könyvtár).
 * A gyűjtés kizárólag READ ONLY tranzakcióban fut; titkos értéket (Vault-titok, jelszó, kulcs) nem olvas:
 * a vault.secrets táblából csak a VK-kulcsnevek DARABSZÁMA kerül a jelentésbe.
 * Használja: scripts/vk-release/preflight-readonly.mjs (CLI) és scripts/vk-test-env/release-parity-test.mjs.
 */
export const PROD_REF = 'swrhxhbjkrbjrhlcepjb'
export const EXPECT = Object.freeze({ pg: '17.6', vault: '0.3.1' })   // production read-only preflight, 2026-12-16
export const HOTFIX_VERSIONS = ['20261211000000', '20261211000050', '20261211000060']
export const KARRIER_VERSIONS = ['20261212000000', '20261212000100', '20261212000200', '20261213000000', '20261214000000', '20261215000000']
export const LEGACY_EMPLOYER_STATUSES = ['pending_review', 'approved', 'rejected', 'suspended']
export const FORBIDDEN_PROD_ENV = ['VK_EMPLOYER_REGISTRATION_OPEN', 'VK_PERSONAL_FEATURES_OPEN']
export const EXPLAIN_COST_LIMIT = 10000

const lit = a => a.map(v => `'${v}'`).join(',')
export const LOG_SQL = `select coalesce(json_agg(json_build_object('v', version, 'named', coalesce(name, '') <> '') order by version), '[]') as log
  from supabase_migrations.schema_migrations where version in (${lit([...HOTFIX_VERSIONS, ...KARRIER_VERSIONS])})`
export const FACTS_SQL = `select json_build_object(
 'pg', current_setting('server_version'),
 'ext', (select coalesce(json_object_agg(extname, extversion), '{}') from pg_extension where extname in ('pgcrypto','supabase_vault')),
 'role', (select json_build_object('name', rolname, 'super', rolsuper, 'createrole', rolcreaterole) from pg_roles where rolname = current_user),
 'pub_create', has_schema_privilege(current_user, 'public', 'CREATE'),
 'vault_create', coalesce((select bool_or(has_function_privilege(current_user, p.oid, 'EXECUTE')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'vault' and p.proname = 'create_secret'), false),
 'vault_dec_select', to_regclass('vault.decrypted_secrets') is not null and has_table_privilege(current_user, 'vault.decrypted_secrets', 'SELECT'),
 'gen_random_bytes', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'extensions' and p.proname = 'gen_random_bytes')::int,
 'has_vault_secrets', to_regclass('vault.secrets') is not null,
 'objs', json_build_object('employers', to_regclass('public.employers') is not null, 'vk_job_roles', to_regclass('public.vk_job_roles') is not null,
          'vk_employers', to_regclass('public.vk_employers') is not null, 'vk_settings', to_regclass('public.vk_settings') is not null),
 'has_log', to_regclass('supabase_migrations.schema_migrations') is not null,
 'hotfix', json_build_object(
    'trigger', (select count(*) from pg_trigger where tgname = 'trg_vm_employers_status_guard')::int = 1,
    'note_private', to_regclass('public.job_role_env_values') is not null
                    and not has_column_privilege('anon', 'public.job_role_env_values', 'employer_note', 'SELECT'),
    'owner_rpc', (select count(*) from pg_proc where proname = 'vk_get_own_job_role_env_notes')::int > 0),
 'conn', json_build_object('used', (select count(*) from pg_stat_activity)::int, 'max', current_setting('max_connections')::int)
) as facts`

/** Gyűjtés: egy READ ONLY tranzakció, a végén ROLLBACK. `client`: pg.Client (csatlakoztatva). */
export async function collectFacts(client, { inTransaction = false } = {}) {
  if (!inTransaction) await client.query('BEGIN TRANSACTION READ ONLY')
  try {
    const f = (await client.query(FACTS_SQL)).rows[0].facts
    // A migrációs napló külön lekérdezés: hiányzó táblánál a hivatkozás már elemzéskor 42P01-et adna (CASE nem véd).
    // Hiányzó napló → f.log = null → log.table és log.hotfix FAIL (nincs enyhítés).
    f.hmac_keys = f.has_vault_secrets   // ugyanaz az elemzési idejű ok: külön lekérdezés; csak darabszám, titok nem
      ? (await client.query(`select count(*)::int n from vault.secrets where name ~ '^vk_legal_hmac_v[0-9]+$'`)).rows[0].n : 0
    f.log = f.has_log ? (await client.query(LOG_SQL)).rows[0].log : null
    if (f.objs.employers) {
      const ph = LEGACY_EMPLOYER_STATUSES.map((_, i) => `$${i + 1}`).join(',')
      f.f1 = (await client.query(`select (select count(*) from public.employers)::int employers,
          (select count(*) from public.employers where status is null or status not in (${ph}))::int invalid_status
          ${f.objs.vk_job_roles ? `, (select count(*) from public.vk_job_roles where employer_id is not null)::int legacy_job_roles,
          (select count(*) from public.vk_job_roles jr join public.employers e on e.id = jr.employer_id where e.status <> 'approved')::int nonapproved_owned` : ''}`,
        LEGACY_EMPLOYER_STATUSES)).rows[0]
    }
    if (f.objs.vk_settings) f.flags_open = (await client.query(`select count(*)::int n from public.vk_settings where enabled`)).rows[0].n
    if (f.objs.vk_job_roles) {   // RLS-költség az anon szerepkör szemszögéből (EXPLAIN, ANALYZE nélkül: nem futtatja a lekérdezést)
      await client.query('SAVEPOINT vk_explain')
      try {
        await client.query('SET LOCAL ROLE anon')
        const plan = (await client.query('EXPLAIN (FORMAT JSON) select 1 from public.vk_job_roles limit 50')).rows[0]['QUERY PLAN']
        f.explain_cost = plan[0].Plan['Total Cost']
      } catch (e) { f.explain_error = String(e.code ?? 'error') }
      await client.query('ROLLBACK TO SAVEPOINT vk_explain')
    }
    return f
  } finally { if (!inTransaction) await client.query('ROLLBACK') }
}

/** A Karrier telepítési állapota: none | complete | partial (részleges = STOP, a funkciókapuk zárva maradnak). */
export function releaseState(f) {
  const logged = new Set((f.log ?? []).map(r => r.v))
  const k = KARRIER_VERSIONS.filter(v => logged.has(v)).length
  const signals = [k > 0, f.objs.vk_employers, f.objs.vk_settings, f.hmac_keys > 0]
  if (signals.every(s => !s)) return 'none'
  if (k === KARRIER_VERSIONS.length && f.objs.vk_employers && f.objs.vk_settings && f.hmac_keys > 0) return 'complete'
  return 'partial'
}

/**
 * Kiértékelés. opts: { env: 'production'|'local', phase: 'pre'|'post', parity: bool, dbUrl, vercelEnvNames: string[]|null }
 * Státuszok: PASS | FAIL | MANUAL (emberi/külső ellenőrzés kell; nem PASS) | INFO.
 */
export function evaluate(f, opts) {
  const checks = []
  const add = (id, status, detail) => checks.push({ id, status, detail })
  const strict = opts.env === 'production' || opts.parity
  const pgOk = f.pg.startsWith(EXPECT.pg + '.') || f.pg === EXPECT.pg || f.pg.startsWith(EXPECT.pg + ' ')
  add('version.postgres', pgOk ? 'PASS' : strict ? 'FAIL' : 'INFO', `${f.pg} (elvárt ${EXPECT.pg})`)
  add('version.vault', f.ext.supabase_vault === EXPECT.vault ? 'PASS' : strict ? 'FAIL' : 'INFO', `${f.ext.supabase_vault ?? 'nincs'} (elvárt ${EXPECT.vault})`)
  add('ext.pgcrypto', f.ext.pgcrypto ? 'PASS' : 'FAIL', f.ext.pgcrypto ?? 'nincs')
  add('role.non_superuser', !f.role.super ? 'PASS' : 'FAIL', `${f.role.name}: superuser=${f.role.super}`)
  add('role.ddl_public', f.pub_create ? 'PASS' : 'FAIL', `CREATE a public sémán: ${f.pub_create}`)
  add('vault.create_secret', f.vault_create ? 'PASS' : 'FAIL', 'EXECUTE jog (csak jogosultság, titok nem olvasva)')
  add('vault.decrypted_secrets', f.vault_dec_select ? 'PASS' : 'FAIL', 'SELECT jog (csak jogosultság, titok nem olvasva)')
  add('vault.gen_random_bytes', f.gen_random_bytes > 0 ? 'PASS' : 'FAIL', 'extensions.gen_random_bytes')
  add('schema.base', f.objs.employers && f.objs.vk_job_roles ? 'PASS' : 'FAIL', 'employers, vk_job_roles')
  add('hotfix.objects', f.hotfix.trigger && f.hotfix.note_private && f.hotfix.owner_rpc ? 'PASS' : 'FAIL', JSON.stringify(f.hotfix))
  const logged = new Map((f.log ?? []).map(r => [r.v, r.named]))
  add('log.table', f.log ? 'PASS' : 'FAIL', 'supabase_migrations.schema_migrations megléte')
  add('log.hotfix', f.log && HOTFIX_VERSIONS.every(v => logged.has(v)) ? 'PASS' : 'FAIL', 'a hotfix NEM fut újra; a naplóban kell lennie')
  const state = releaseState(f)
  if (opts.phase === 'pre') {
    add('release.state', state === 'none' ? 'PASS' : state === 'complete' ? 'INFO' : 'FAIL',
      state === 'complete' ? 'már telepítve – a DB-lépés kimarad (újraindítás)' : state === 'partial' ? 'RÉSZLEGES állapot – STOP, kézi vizsgálat; funkciókapu nem nyitható' : 'nincs telepítve')
    add('hmac.keys', f.hmac_keys === 0 || state === 'complete' ? 'PASS' : 'FAIL', `VK-kulcsnevek száma: ${f.hmac_keys}`)
  } else {
    add('release.state', state === 'complete' ? 'PASS' : 'FAIL', state)
    add('hmac.keys', f.hmac_keys > 0 ? 'PASS' : 'FAIL', `VK-kulcsnevek száma: ${f.hmac_keys}`)
    add('log.karrier_named', KARRIER_VERSIONS.every(v => logged.get(v) === true) ? 'PASS' : 'FAIL', 'minden Karrier-verzió névvel a naplóban')
    add('gates.closed', f.flags_open === 0 ? 'PASS' : 'FAIL', `nyitott vk_settings kapcsoló: ${f.flags_open ?? 'n/a'}`)
  }
  if (f.f1) {
    add('f1.legacy_status_values', f.f1.invalid_status === 0 ? 'PASS' : 'FAIL', `ismeretlen státuszú employers sor: ${f.f1.invalid_status}`)
    add('f1.legacy_rows', 'INFO', `employers=${f.f1.employers}, régi kötésű munkakör=${f.f1.legacy_job_roles ?? 'n/a'}, nem jóváhagyott tulajdonos=${f.f1.nonapproved_owned ?? 'n/a'}`)
  }
  if (f.explain_cost !== undefined) add('rls.explain_anon', f.explain_cost < EXPLAIN_COST_LIMIT ? 'PASS' : 'FAIL', `cost=${f.explain_cost} (< ${EXPLAIN_COST_LIMIT})`)
  else if (f.explain_error) add('rls.explain_anon', 'FAIL', `EXPLAIN hiba: ${f.explain_error}`)
  add('conn.headroom', f.conn.used < f.conn.max * 0.8 ? 'PASS' : 'FAIL', `${f.conn.used}/${f.conn.max}`)
  // Pooler: a release psql-je session-kapcsolatot igényel (tranzakciós pooler: 6543 – nem megengedett)
  if (opts.dbUrl) {
    const u = new URL(opts.dbUrl)
    add('conn.session_mode', u.port === '6543' ? 'FAIL' : 'PASS', u.hostname.endsWith('pooler.supabase.com') ? `pooler:${u.port || 5432}` : `direct:${u.port || 5432}`)
  }
  if (opts.env === 'production') {
    if (!opts.vercelEnvNames) add('vercel.env_gates', 'MANUAL', 'add meg a production környezeti változók NEVEIT (--vercel-env-names=<fájl>)')
    else {
      const bad = FORBIDDEN_PROD_ENV.filter(n => opts.vercelEnvNames.includes(n))
      add('vercel.env_gates', bad.length ? 'FAIL' : 'PASS', bad.length ? `tiltott nyitó változó: ${bad.join(', ')}` : 'nyitó változó nincs beállítva')
    }
    add('auth.config', 'MANUAL', 'Supabase Auth: Site URL / redirect URL-ek / e-mail szolgáltató – a Dashboardon ellenőrizendő')
  }
  const result = checks.some(c => c.status === 'FAIL') ? 'FAIL' : checks.some(c => c.status === 'MANUAL') ? 'PASS_WITH_MANUAL' : 'PASS'
  return { state, checks, result }
}
