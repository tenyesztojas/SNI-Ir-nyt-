#!/usr/bin/env node
/**
 * F22 – Védett Karrier üzemeltetési automatizáció (CSAK kézi/dry-run futtatás; production-ütemezés NINCS, nem is aktiválható innen).
 *
 *   VK_TEST_TARGET=local VK_TEST_DB_URL=… [VK_TEST_SUPABASE_URL=…] [E2E_BASE_URL=http://localhost:3206] \
 *     node scripts/vk-ops/vk-ops.mjs <parancs> [--profile=local|production] [--log=<fájl>…] [--backup-manifest=<json>] [--out=<json>]
 *
 * Parancsok:
 *   health      alkalmazás (E2E_BASE_URL) és Supabase REST/Auth elérhetősége, válaszidő
 *   db          adatbázisállapot: verzió, kapcsolatok, Karrier-táblák mérete/sorszáma, RLS, hosszú tranzakciók, zárolások
 *   gates       funkciókapuk (vk_settings) a profil elvárásához képest (production-profil: minden zárva)
 *   reference   referenciaadat-verzió (vk_reference_import_log, VKMM-szótár mérete)
 *   expired     lejárt megosztások és lejárt lehetőségek – DRY-RUN jelentés (semmit nem módosít)
 *   retention   megőrzési cleanup DRY-RUN (vk_retention_cleanup(true) – csak számol, csak olvasó tranzakcióban)
 *   errors      hibanapló(k) összesítése (--log=…), titkok kiszűrve
 *   backup      mentési bizonyíték ellenőrzése (--backup-manifest=…: kor + sha256)
 *   migrations  migrációs állapot: repó vs. adatbázis (supabase_migrations, ha van; különben kulcsobjektumok)
 *   drift       konfigurációs eltérés: környezeti változók, vercel.json cronok, funkciókapuk
 *   readiness   az összes fenti ellenőrzés összesítése
 * Biztonság: production / tiltólistás célt elutasít (_guard.mjs + lib.classifyTarget), minden DB-munkamenet READ ONLY,
 * --apply/--force kapcsolót elutasít. A Védett Útvonal cronjaihoz és a Védett Család automatizációihoz nem nyúl.
 * Kilépés: 0 rendben, 1 hiba/eltérés, 2 megtagadva.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertKarrierTestTarget } from '../vk-test-env/_guard.mjs'
import { assertDryRunOnly, checkCrons, classifyTarget, compareMigrations, detectConfigDrift, evaluateBackupEvidence, evaluateGates, releaseReadiness, summarizeErrors, redact } from './lib.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const env = process.env
const argv = process.argv.slice(2)
const cmd = argv.find((a) => !a.startsWith('--')) ?? 'readiness'
const opt = (k) => argv.filter((a) => a.startsWith(`--${k}=`)).map((a) => a.slice(k.length + 3))
const profile = opt('profile')[0] ?? (env.VK_TEST_TARGET === 'local' ? 'local' : 'production')
const deny = (m) => { console.error(`MEGTAGADVA: ${m}`); process.exit(2) }

try { assertDryRunOnly(argv) } catch (e) { deny(e.message.replace(/^MEGTAGADVA: /, '')) }
const dbUrl = env.VK_TEST_DB_URL, api = env.VK_TEST_SUPABASE_URL, app = env.E2E_BASE_URL
const target = classifyTarget([dbUrl, api, app], env)
if (!target.ok) deny(target.reasons.join('; '))
try { assertKarrierTestTarget({ env, urls: [dbUrl, api].filter(Boolean) }) } catch (e) { deny(e.message) }

let db
async function q(sql, params = []) {
  if (!db) {
    const pg = (await import('pg')).default
    db = new pg.Client({ connectionString: dbUrl, ssl: env.VK_TEST_TARGET === 'local' ? false : { rejectUnauthorized: true } })
    await db.connect(); await db.query(`set default_transaction_read_only = on; set statement_timeout = '15s'`)
  }
  return (await db.query(sql, params)).rows
}
const has = async (rel) => (await q(`select to_regclass($1) is not null as ok`, [rel]))[0].ok
const KARRIER_TABLE_RE = '^(vk_|vkmm_)|^(career_profiles|career_profile_dimensions|career_interests|user_skills|work_preference_documents|job_role_env_values|job_families|job_family_env_profile|job_family_skills|skills|industries)$'

const CHECKS = {
  async health() {
    const out = { ok: true, targets: [] }
    const probe = async (name, url, headers = {}) => {
      const t = performance.now()
      try { const r = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(10000) }); out.targets.push({ name, status: r.status, ms: Math.round(performance.now() - t) }); if (r.status >= 500) out.ok = false }
      catch (e) { out.targets.push({ name, error: redact(e.message) }); out.ok = false }
    }
    if (app) { await probe('alkalmazás /vedett-karrier', `${app}/vedett-karrier`); await probe('alkalmazás /vedett-karrier/lehetosegek', `${app}/vedett-karrier/lehetosegek`) }
    if (api && env.VK_TEST_ANON_KEY) { await probe('Supabase Auth health', `${api}/auth/v1/health`, { apikey: env.VK_TEST_ANON_KEY }); await probe('PostgREST (vkmm_dimensions)', `${api}/rest/v1/vkmm_dimensions?select=code&limit=1`, { apikey: env.VK_TEST_ANON_KEY }) }
    const t = performance.now(); await q('select 1'); out.targets.push({ name: 'adatbázis select 1', ms: Math.round(performance.now() - t) })
    if (!app) out.note = 'E2E_BASE_URL nincs megadva – az alkalmazás-ellenőrzés kimaradt'
    return out
  },
  async db() {
    const [ver] = await q(`select version() v, current_setting('server_version_num') n, pg_database_size(current_database()) bytes`)
    const conns = await q(`select state, count(*)::int n from pg_stat_activity where datname = current_database() group by state`)
    const longTx = await q(`select pid, state, extract(epoch from now()-xact_start)::int age_s from pg_stat_activity where datname=current_database() and xact_start < now() - interval '5 minutes' and pid <> pg_backend_pid()`)
    const locks = (await q(`select count(*)::int n from pg_locks where not granted`))[0].n
    const tables = await q(`select c.relname, c.relrowsecurity rls, c.reltuples::bigint est_rows, pg_total_relation_size(c.oid) bytes from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p') and c.relname ~ $1 order by c.relname`, [KARRIER_TABLE_RE])
    const noRls = tables.filter((t) => !t.rls).map((t) => t.relname)
    return { ok: noRls.length === 0 && locks < 50, server_version: ver.n, db_size_mb: +(Number(ver.bytes) / 1048576).toFixed(1), connections: conns, long_transactions: longTx, waiting_locks: locks,
      karrier_tables: tables.length, tables_without_rls: noRls, largest: tables.sort((a, b) => Number(b.bytes) - Number(a.bytes)).slice(0, 5).map((t) => ({ table: t.relname, mb: +(Number(t.bytes) / 1048576).toFixed(2), est_rows: Number(t.est_rows) })) }
  },
  async gates() {
    const rows = (await has('public.vk_settings')) ? await q(`select key, enabled, updated_at from vk_settings order by key`) : []
    const r = evaluateGates(rows, profile === 'production' ? 'production' : 'local')
    r.app_env = { VK_PERSONAL_FEATURES_OPEN: env.VK_PERSONAL_FEATURES_OPEN ?? null, VK_EMPLOYER_REGISTRATION_OPEN: env.VK_EMPLOYER_REGISTRATION_OPEN ?? null, VERCEL_ENV: env.VERCEL_ENV ?? null }
    return r
  },
  async reference() {
    const out = { ok: true }
    out.vkmm = (await q(`select (select count(*) from vkmm_dimensions)::int dimensions, (select count(*) from vkmm_sub_dimensions where is_active)::int active_sub_dimensions`))[0]
    if (await has('public.vk_reference_import_log')) {
      const rows = await q(`select to_jsonb(l) j from vk_reference_import_log l order by 1 desc limit 50`)
      const pick = rows.map((r) => r.j).sort((a, b) => String(b.imported_at ?? b.created_at ?? '').localeCompare(String(a.imported_at ?? a.created_at ?? '')))[0]
      out.latest_import = pick ? Object.fromEntries(Object.entries(pick).filter(([k]) => /version|dataset|sha|status|imported_at|created_at|package/i.test(k))) : null
      out.imports = rows.length
    } else out.latest_import = null
    if (!out.latest_import) { out.ok = profile !== 'production'; out.note = 'nincs referenciaadat-import a naplóban' }
    if (out.vkmm.dimensions !== 10) { out.ok = false; out.note = `VKMM-dimenziók száma ${out.vkmm.dimensions} (elvárt 10)` }
    return out
  },
  async expired() {
    const shares = (await q(`select count(*) filter (where is_shared and share_expires_at <= now())::int expired_active_flag,
        count(*) filter (where share_token is not null and share_expires_at <= now())::int expired_tokens,
        count(*) filter (where is_shared and share_expires_at > now())::int valid_shares,
        count(*) filter (where is_shared and share_expires_at is null)::int shared_without_expiry from work_preference_documents`))[0]
    const opps = (await q(`select count(*) filter (where status='active' and valid_until < current_date)::int active_but_expired,
        count(*) filter (where valid_until < (now() - interval '90 days')::date)::int retention_due_90d from vk_opportunities`))[0]
    const roles = (await q(`select count(*) filter (where status='active' and expires_at <= now())::int active_but_expired from vk_job_roles`))[0]
    return { ok: shares.shared_without_expiry === 0, dry_run: true, note: 'csak jelentés – a lejárt megosztás az RPC-ben már nem olvasható; a takarítás külön, jóváhagyott lépés',
      shares, opportunities: opps, job_roles: roles, would_close: { opportunities: opps.active_but_expired, job_roles: roles.active_but_expired, share_tokens: shares.expired_tokens } }
  },
  async retention() {
    if (!(await q(`select 1 from pg_proc where proname='vk_retention_cleanup'`)).length) return { ok: false, issue: 'vk_retention_cleanup hiányzik' }
    await q('BEGIN READ ONLY'); try { await q('SET LOCAL ROLE service_role'); const [r] = await q('select public.vk_retention_cleanup(true) as r'); return { ok: r.r.dry_run === true, dry_run: true, would_delete: r.r } } finally { await q('ROLLBACK') }
  },
  async errors() {
    const files = opt('log')
    if (!files.length) return { skipped: true, note: 'nincs --log=<fájl> megadva' }
    const lines = files.flatMap((f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n') : []))
    const s = summarizeErrors(lines)
    return { ok: s.total === 0, files: files.length, lines: lines.length, ...s, groups: s.groups.slice(0, 20) }
  },
  async backup() {
    const f = opt('backup-manifest')[0]
    if (!f) return { skipped: true, note: 'nincs --backup-manifest=<json> megadva (a mentési bizonyíték nem ellenőrizhető)' }
    const man = JSON.parse(readFileSync(f, 'utf8')), base = dirname(resolve(f)), hashes = {}
    for (const x of man.files ?? []) { const p = resolve(base, x.path); if (existsSync(p)) hashes[x.path] = createHash('sha256').update(readFileSync(p)).digest('hex') }
    return evaluateBackupEvidence(man, hashes, { maxAgeHours: Number(opt('max-age-hours')[0] ?? 26) })
  },
  async migrations() {
    const files = readdirSync(join(ROOT, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort()
    const applied = (await has('supabase_migrations.schema_migrations')) ? (await q(`select version from supabase_migrations.schema_migrations`)).map((r) => r.version) : []
    const obj = async (sql) => !!(await q(sql))[0]?.ok
    const checks = {
      'vk_employers (F1)': await has('public.vk_employers'), 'vk_legal_events (F5)': await has('public.vk_legal_events'),
      'vk_validation_decisions (F9)': await has('public.vk_validation_decisions'), 'vk_job_role_env_unknowns (F11)': await has('public.vk_job_role_env_unknowns'),
      'vk_pilot_programs (F13)': await has('public.vk_pilot_programs'),
      'F21 kompatibilitási tulajdonos-ellenőrzés': await obj(`select exists(select 1 from pg_trigger where tgname='trg_vk_compat_result_owner_guard') ok`),
      'F21 szakértői döntés ON DELETE SET NULL': await obj(`select exists(select 1 from pg_constraint where conname='vk_validation_decisions_expert_user_id_fkey' and confdeltype='n') ok`),
    }
    const r = compareMigrations(files, applied, checks)
    r.note = r.tracked ? 'supabase_migrations alapján' : 'nincs migrációs napló (helyi, psql-lel alkalmazott séma) – kulcsobjektum-ellenőrzés'
    // Helyi stacken a séma részben psql-lel (manifest szerint) került fel, így a napló hiányos: ott a kulcsobjektumok döntenek,
    // a „pending” lista tájékoztató. Production-profilban mindkettő kötelező.
    if (profile !== 'production') { r.ok = r.missing_objects.length === 0; if (r.pending.length) r.note += ` · ${r.pending.length} migráció nincs a naplóban (helyben tájékoztató)` }
    return r
  },
  async drift() {
    const vercel = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'))
    const crons = checkCrons(vercel)
    const expected = profile === 'production'
      ? { VK_PERSONAL_FEATURES_OPEN: (v) => v !== 'true', VK_EMPLOYER_REGISTRATION_OPEN: (v) => v !== 'true', RATE_LIMIT_ENV: (v) => v !== 'development' }
      : { RATE_LIMIT_ENV: (v) => v === undefined || v === 'development' }
    for (const k of Object.keys(expected)) Object.defineProperty(expected[k], 'description', { value: profile === 'production' ? 'nem nyitott / nem fejlesztői' : 'helyben development vagy üres' })
    const envDrift = detectConfigDrift(expected, env)
    const g = await CHECKS.gates()
    const appOpen = env.VK_PERSONAL_FEATURES_OPEN === 'true', dbOpen = g.actual.personal_features_enabled === true
    const appEnvVsDb = profile !== 'production' && env.VK_PERSONAL_FEATURES_OPEN !== undefined && appOpen !== dbOpen ? [{ key: 'personal_features', msg: `alkalmazás-kapu (${appOpen}) és DB-kapu (${dbOpen}) eltér` }] : []
    return { ok: crons.ok && envDrift.ok && g.ok && appEnvVsDb.length === 0, profile, crons, env: envDrift, gates: g.issues, app_vs_db: appEnvVsDb }
  },
}
CHECKS.readiness = async () => {
  const res = {}
  for (const k of ['health', 'db', 'gates', 'reference', 'expired', 'retention', 'errors', 'backup', 'migrations', 'drift']) {
    try { res[k] = await CHECKS[k]() } catch (e) { res[k] = { ok: false, error: redact(e.message) } }
  }
  let state = null
  try { state = JSON.parse(readFileSync(join(ROOT, 'docs/vedett-karrier/release/MASTER_DEVELOPMENT_STATE.json'), 'utf8')).technical_status ?? null } catch { /* nincs */ }
  return { ...releaseReadiness(res), master_state_technical_status: state, checks: res }
}

if (!CHECKS[cmd]) deny(`ismeretlen parancs: ${cmd}`)
let result, code = 0
try { result = await CHECKS[cmd](); if (result?.ok === false) code = 1 }
catch (e) { result = { ok: false, error: redact(e.message) }; code = 1 }
finally { await db?.end().catch(() => {}) }
const report = { tool: 'vk-ops (F22, dry-run)', command: cmd, profile, at: new Date().toISOString(), result }
const o = opt('out')[0]; if (o) writeFileSync(o, JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
process.exit(code)
