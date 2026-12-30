#!/usr/bin/env node
/**
 * F41 – Védett Karrier RLS- és jogosultság-lefedettségi audit (CSAK OLVAS, csak helyi/teszt adatbázison).
 *   VK_TEST_TARGET=local VK_TEST_DB_URL=… node scripts/vk-test-env/w1-rls-audit.mjs [--out=<json>] [--only-repo]
 * Ellenőrzi a public séma Karrier-objektumain:
 *   T1 RLS bekapcsolva minden Karrier-táblán                                        (hiány: P0)
 *   T2 TRUNCATE / REFERENCES / TRIGGER jog nincs anon/authenticated-nek                 (TRUNCATE: P1, többi: P2)
 *   T3 anon írási jog (INSERT/UPDATE/DELETE) táblán                                  (P1, ha van permisszív anon-írópolicy; egyébként P2)
 *   T4 permisszív policy USING/WITH CHECK = true írásra (anon/authenticated/public)  (P1)
 *   F1 SECURITY DEFINER függvény search_path: kötelezően 'public, pg_temp'          (hiány: P1; pg_temp nélkül: P1)
 *   F2 belső (vk__ előtagú) SECURITY DEFINER függvény anon/authenticated/PUBLIC által hívható (P1)
 *   F3 SECURITY DEFINER Karrier-függvény PUBLIC (mindenki) EXECUTE joggal            (P2 – tájékoztató; a belső ellenőrzés dönt)
 *   V1 nézet security_invoker nélkül, anon/authenticated SELECT joggal               (P2 – megnevezve, mert az RLS-t megkerülheti)
 * --only-repo: csak a repóban (supabase/migrations) létrehozott objektumokra szűr (a közös stacken más munkafolyamatok
 * párhuzamos objektumai is megjelenhetnek). Kilépés: 0 nincs P0/P1 · 1 van P0/P1 · 2 megtagadva.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { withTimeout } from './_watchdog.mjs'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env
const dbUrl = need(env, 'VK_TEST_DB_URL')
assertKarrierTestTarget({ env, urls: [dbUrl] })
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)
const onlyRepo = process.argv.includes('--only-repo')
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

const KARRIER_RE = '^(vk_|vkmm_)|^(career_profiles|career_profile_dimensions|career_interests|user_skills|work_preference_documents|job_role_env_values|job_families|job_family_env_profile|job_family_skills|skills|industries)$'
const CLIENT_ROLES = ['anon', 'authenticated']

// a repó migrációiban szereplő objektumnevek (szűréshez)
const repoSql = readdirSync(join(ROOT, 'supabase/migrations')).filter(f => f.endsWith('.sql')).map(f => readFileSync(join(ROOT, 'supabase/migrations', f), 'utf8')).join('\n')
  + readdirSync(join(ROOT, 'supabase/test-env/karrier')).filter(f => f.endsWith('.sql')).map(f => readFileSync(join(ROOT, 'supabase/test-env/karrier', f), 'utf8')).join('\n')
const inRepo = name => new RegExp(`\\b${name.replace(/[^a-z0-9_]/gi, '')}\\b`, 'i').test(repoSql)

const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
await db.query(`set default_transaction_read_only = on; set statement_timeout = '20s'`)
const q = async (sql, p = []) => (await withTimeout(db.query(sql, p), 30000, sql.slice(0, 50))).rows
const findings = []
const add = (sev, check, object, detail) => { if (!onlyRepo || inRepo(object.replace(/^public\./, '').split('(')[0])) findings.push({ sev, check, object, detail }) }

try {
  const tables = await q(`select c.oid, c.relname, c.relrowsecurity rls, c.relforcerowsecurity force from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p') and c.relname ~ $1 order by 1`, [KARRIER_RE])
  for (const t of tables) if (!t.rls) add('P0', 'T1', `public.${t.relname}`, 'RLS nincs bekapcsolva')

  const privs = await q(`select table_name, grantee, privilege_type from information_schema.role_table_grants
    where table_schema = 'public' and grantee = any($1) and table_name ~ $2`, [CLIENT_ROLES, KARRIER_RE])
  for (const p of privs) {
    if (p.privilege_type === 'TRUNCATE') add('P1', 'T2', `public.${p.table_name}`, `${p.grantee}: TRUNCATE`)
    else if (['REFERENCES', 'TRIGGER'].includes(p.privilege_type)) add('P2', 'T2', `public.${p.table_name}`, `${p.grantee}: ${p.privilege_type}`)
  }

  const policies = await q(`select c.relname tbl, p.polname, p.polcmd, p.polpermissive perm, array(select rolname::text from pg_roles r where r.oid = any(p.polroles)) roles,
      p.polroles = '{0}'::oid[] to_public, pg_get_expr(p.polqual, p.polrelid) qual, pg_get_expr(p.polwithcheck, p.polrelid) chk
    from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname ~ $1`, [KARRIER_RE])
  const anonWrite = new Set(privs.filter(p => p.grantee === 'anon' && ['INSERT', 'UPDATE', 'DELETE'].includes(p.privilege_type)).map(p => `${p.table_name}:${p.privilege_type}`))
  const cmdOf = { a: 'INSERT', w: 'UPDATE', d: 'DELETE', '*': 'ALL' }
  for (const k of anonWrite) {
    const [tbl, priv] = k.split(':')
    const pol = policies.filter(p => p.tbl === tbl && p.perm && (p.to_public || p.roles.includes('anon')) && (cmdOf[p.polcmd] === priv || p.polcmd === '*'))
    // anon számára teljesíthetetlen feltétel: auth.uid() egyezés (anonnál NULL) vagy service_role/admin szerepkör-ellenőrzés
    const anonSafe = p => [p.qual, p.chk].filter(Boolean).every(e => /auth\.uid\(\)|auth\.role\(\)\s*AS role\)\s*=\s*'service_role'|auth\.role\(\)\s*=\s*'service_role'|is_admin\(\)/.test(e))
    const risky = pol.filter(p => !anonSafe(p))
    add(risky.length ? 'P1' : 'P2', 'T3', `public.${tbl}`, `anon ${priv} jog${risky.length ? `, anon által teljesíthető permisszív policy: ${risky.map(p => p.polname).join(', ')}`
      : pol.length ? ` (policyk anonnál teljesíthetetlenek: ${pol.map(p => p.polname).join(', ')}; jogvisszavonás javasolt)` : ' (policy nincs → RLS tiltja; jogvisszavonás javasolt)'}`)
  }
  for (const p of policies) {
    if (!p.perm || !['a', 'w', 'd', '*'].includes(p.polcmd)) continue
    const client = p.to_public || p.roles.some(r => CLIENT_ROLES.includes(r))
    if (client && (p.qual?.trim() === 'true' || p.chk?.trim() === 'true')) add('P1', 'T4', `public.${p.tbl}`, `policy ${p.polname} (${cmdOf[p.polcmd]}): feltétel nélküli (true)`)
  }

  const funcs = await q(`select p.oid::regprocedure::text sig, p.proname, p.prosecdef definer, p.proconfig cfg,
      p.prorettype = 'trigger'::regtype is_trigger, has_function_privilege('anon', p.oid, 'EXECUTE') anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth_x,
      exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') public_x
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname ~ '^(vk|vkmm)_' order by 1`)
  for (const f of funcs) {
    if (!f.definer) continue
    const sp = (f.cfg ?? []).find(c => c.startsWith('search_path='))
    const norm = sp?.slice(12).replace(/"/g, '').split(',').map(s => s.trim())
    if (!sp) add('P1', 'F1', f.sig, 'SECURITY DEFINER search_path nélkül')
    else if (!norm.includes('pg_temp') || norm[norm.length - 1] !== 'pg_temp') add('P1', 'F1', f.sig, `search_path=${norm.join(', ')} (pg_temp nem az utolsó / hiányzik)`)
    if (f.proname.startsWith('vk__') && (f.anon_x || f.auth_x)) add('P1', 'F2', f.sig, `belső függvény hívható: ${[f.anon_x && 'anon', f.auth_x && 'authenticated'].filter(Boolean).join(', ')}${f.public_x ? ' (PUBLIC-on át)' : ''}`)
    else if (f.public_x && !f.is_trigger) add('P2', 'F3', f.sig, 'PUBLIC EXECUTE (a függvény belső ellenőrzése dönt)')
  }

  const views = await q(`select c.relname, coalesce((select option_value from pg_options_to_table(c.reloptions) where option_name = 'security_invoker'), 'false') inv,
      has_table_privilege('anon', c.oid, 'SELECT') anon_s, has_table_privilege('authenticated', c.oid, 'SELECT') auth_s
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'v' and c.relname ~ '^(vk_|vkmm_)'`)
  for (const v of views) if (v.inv !== 'true' && (v.anon_s || v.auth_s)) add('P2', 'V1', `public.${v.relname}`, `nézet security_invoker nélkül, SELECT: ${[v.anon_s && 'anon', v.auth_s && 'authenticated'].filter(Boolean).join(', ')}`)

  const summary = {
    tables: tables.length, tables_rls: tables.filter(t => t.rls).length, policies: policies.length,
    definer_functions: funcs.filter(f => f.definer).length, functions: funcs.length, views: views.length,
    P0: findings.filter(f => f.sev === 'P0').length, P1: findings.filter(f => f.sev === 'P1').length, P2: findings.filter(f => f.sev === 'P2').length,
  }
  const report = { tool: 'w1-rls-audit (F41, read-only)', at: new Date().toISOString(), only_repo: onlyRepo, summary, findings }
  if (out) writeFileSync(out, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(summary, null, 2))
  for (const f of findings) console.log(`${f.sev} ${f.check} ${f.object} – ${f.detail}`)
  process.exitCode = summary.P0 + summary.P1 > 0 ? 1 : 0
} finally { await db.end().catch(() => {}) }
