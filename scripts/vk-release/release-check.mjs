#!/usr/bin/env node
/**
 * Védett Karrier – élesítési ellenőrzés (CSAK OLVASÁS; az adatbázis-ellenőrzés READ ONLY tranzakcióban).
 *
 *   node scripts/vk-release/release-check.mjs --mode=preflight|postflight --stage=hotfix|karrier
 *   node scripts/vk-release/release-check.mjs --mode=smoke --stage=hotfix|karrier --url=https://…
 *
 * Kötelező környezet:
 *   VK_RELEASE_ENV          production | staging | local   (local csak loopback „scratch” adatbázison, önteszthez)
 *   VK_RELEASE_PROJECT_REF  a cél Supabase-projekt azonosítója (local esetén: local)
 *   VK_RELEASE_DB_URL       adatbázis-kapcsolat (TITOK; a kimenetben csak maszkolva) – preflight/postflight
 *   Preflight production/staging esetén: VK_RELEASE_BACKUP_ID és VK_RELEASE_RESTORE_TESTED=yes (mentés és visszaállíthatóság)
 *   Karrier preflight: VK_RELEASE_HOSTED_TEST_REPORT = hosztolt (nem helyi, nem production) tesztfutás report.md-je
 *   VK_RELEASE_STAGE_TARGET  B-pilot (ALAPÉRTELMEZÉS: hosztolt jelentés + jogi/DPIA/referencia/munkaközvetítési jóváhagyás)
 *                            | C-public (ugyanez) | A-technical (zárt funkciókapus technikai telepítés, lásd lent)
 *   A-technical: a hosztolt jelentés helyett VK_RELEASE_ALT_EVIDENCE = a readiness.mjs JSON-jelentése, amely
 *     ugyanerre a commitra, 24 órán belül készült, A=GO, és tartalmazza a tulajdonos kifejezett kockázatelfogadását.
 *     Jóváhagyás nem feltétel, mert funkciókapu nem nyílik (a postflight ellenőrzi, hogy zárva maradtak).
 *     A hosztolt kapu ettől NEM teljesül (hosted_gate: NOT_SATISFIED).
 * Kilépési kód: 0 = minden feltétel teljesül; 1 = STOP (megszakítás); 2 = hibás paraméter / tiltott cél.
 */
import { existsSync, readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { checkAltEvidence } from './alt-evidence.mjs'
import { evaluateDeps, loadRegister, runAudit, readJson } from './dep-gate.mjs'
import { refFromUrl, maskUrl, DENYLIST } from '../vk-test-env/_guard.mjs'

const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const die = (m) => { console.error(`HIBÁS PARAMÉTER: ${m}`); process.exit(2) }
const mode = arg('mode'), stage = arg('stage'), env = process.env
if (!['preflight', 'postflight', 'smoke'].includes(mode)) die('--mode=preflight|postflight|smoke kötelező')
if (!['hotfix', 'karrier'].includes(stage)) die('--stage=hotfix|karrier kötelező')
const target = env.VK_RELEASE_STAGE_TARGET ?? 'B-pilot'   // alapértelmezés: a legszigorúbb (hosztolt + jóváhagyások)
if (!['A-technical', 'B-pilot', 'C-public'].includes(target)) die('VK_RELEASE_STAGE_TARGET=A-technical|B-pilot|C-public')

const relEnv = env.VK_RELEASE_ENV
if (!['production', 'staging', 'local'].includes(relEnv)) die('VK_RELEASE_ENV=production|staging|local kötelező')
const ref = (env.VK_RELEASE_PROJECT_REF ?? '').trim()
const FAMILY_TEST = 'csyjctsgmmxubibwrapv'
if (relEnv === 'local') { if (ref !== 'local') die('local módban VK_RELEASE_PROJECT_REF=local') }
else {
  if (!/^[a-z0-9]{20}$/.test(ref)) die('VK_RELEASE_PROJECT_REF érvénytelen')
  if (ref === FAMILY_TEST) die('a Védett Család tesztprojekt nem élesítési cél')
  if (relEnv === 'staging' && DENYLIST[ref]) die('staging cél nem lehet tiltólistás projekt')
}

let stop = 0
const ok = (c, n, why = '') => { console.log(`${c ? 'PASS' : 'STOP'}: ${n}${c ? '' : ' – ' + why}`); if (!c) stop++ }

function checkDbTarget(url) {
  if (!url) die('VK_RELEASE_DB_URL kötelező')
  if (relEnv === 'local') {
    const u = new URL(url); const loop = ['localhost', '127.0.0.1', ''].includes(u.hostname) || u.searchParams.get('host')?.startsWith('/')
    if (!loop || !/scratch/.test(u.pathname)) die('local mód csak loopback „scratch” adatbázison')
  } else if (refFromUrl(url) !== ref) die('a VK_RELEASE_DB_URL nem a VK_RELEASE_PROJECT_REF projekté')
}

const HOTFIX_VERSIONS = ['20261211000000', '20261211000050', '20261211000060']
const KARRIER_VERSIONS = ['20261212000000', '20261212000100', '20261212000200', '20261213000000', '20261214000000', '20261215000000']

async function dbChecks() {
  const url = env.VK_RELEASE_DB_URL; checkDbTarget(url)
  console.log(`Cél: ${relEnv} · ${ref} · ${maskUrl(url)} · ${mode}/${stage}`)
  if (mode === 'preflight' && relEnv !== 'local') {
    ok(!!env.VK_RELEASE_BACKUP_ID && env.VK_RELEASE_RESTORE_TESTED === 'yes',
      'friss mentés azonosítója és igazolt visszaállíthatóság (VK_RELEASE_BACKUP_ID, VK_RELEASE_RESTORE_TESTED=yes)', 'nem igazolt')
  }
  if (mode === 'preflight' && stage === 'karrier') {
    // Függőségi biztonsági kapu – MINDEN szakaszra (A, B, C), önállóan a végrehajtási kapuban is.
    // Zárt funkciókapu vagy tulajdonosi kockázatelfogadás NEM ad felmentést; critical sosem menthető fel.
    let audit = null
    try { audit = env.VK_RELEASE_AUDIT_JSON ? readJson(env.VK_RELEASE_AUDIT_JSON) : runAudit(true) } catch { audit = null }
    const d = evaluateDeps(audit, loadRegister())
    ok(d.status === 'PASS', `production-függőségek (npm audit --omit=dev): ${d.detail}`, 'függőségi biztonsági kapu – fail-closed')
  }
  if (mode === 'preflight' && stage === 'karrier' && target === 'A-technical') {
    const head = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim()
    const why = checkAltEvidence(env.VK_RELEASE_ALT_EVIDENCE, head)
    ok(!why, 'A-technical: alternatív bizonyíték (paritás + mentés + read-only preflight + függőségi kapu + E2E + deploy-data jóváhagyás + tulajdonosi kockázatelfogadás; hosztolt kapu: NOT_SATISFIED)', why ?? '')
    console.log('INFO: A-technical – a pilot-jóváhagyások (legal/dpia/reference/placement) nem feltételek, mert funkciókapu nem nyílik; a telepítés saját adatkezelési jóváhagyása (deploy-data), a függőségi kapu és a böngészős E2E igen. B/C-hez a teljes kapu kell.')
  }
  if (mode === 'preflight' && stage === 'karrier' && target !== 'A-technical') {
    const p = env.VK_RELEASE_HOSTED_TEST_REPORT
    const t = p && existsSync(p) ? readFileSync(p, 'utf8') : ''
    const m = t.match(/^Cél: hosztolt ([a-z0-9]{20})/m)
    ok(!!m && !DENYLIST[m[1]] && m[1] !== ref && !/\| FAIL/.test(t),
      'hosztolt (nem helyi, nem production) tesztfutás sikeres jelentése', p ? 'érvénytelen vagy helyi/hibás jelentés' : 'hiányzik (helyi Docker-teszt nem helyettesíti)')
    ok(env.VK_RELEASE_APPROVALS === 'legal,dpia,reference,placement', 'jogi, DPIA, referencia- és munkaközvetítési jóváhagyás rögzítve (VK_RELEASE_APPROVALS)', 'hiányzik')
  }
  const pg = (await import('pg')).default
  const db = new pg.Client({ connectionString: url, ssl: relEnv === 'local' ? false : { rejectUnauthorized: true } })
  await db.connect()
  try {
    await db.query('BEGIN TRANSACTION READ ONLY')
    const one = async (sql) => (await db.query(sql)).rows[0]
    const has = async (rel) => (await one(`select to_regclass('${rel}') is not null as x`)).x
    const fn = async (name) => (await one(`select count(*)::int n from pg_proc where proname = '${name}'`)).n > 0
    const log = await has('supabase_migrations.schema_migrations')
      ? new Set((await db.query(`select version from supabase_migrations.schema_migrations`)).rows.map(r => r.version)) : null
    const hotfix = {
      trigger: (await one(`select count(*)::int n from pg_trigger where tgname = 'trg_vm_employers_status_guard'`)).n === 1,
      notePrivate: !(await one(`select has_column_privilege('anon','public.job_role_env_values','employer_note','select') as x`)).x,
      ownerRpc: await fn('vk_get_own_job_role_env_notes'),
      hardened: (await one(`select count(*)::int n from pg_policies where policyname in ('vk_employer_workplaces: employer_write_own','vk_job_roles: employer_write_own','job_role_env_values: employer_write_own','vk_opp_employer_own_insert','vk_opp_employer_own_update') and coalesce(with_check, qual) ilike '%approved%'`)).n,
    }
    const hotfixDone = hotfix.trigger && hotfix.notePrivate && hotfix.ownerRpc
    const f1 = await has('public.vk_employers'), f5 = await has('public.vk_settings')
    const consistent = (versions, applied) => !log || versions.every(v => log.has(v) === applied)
    ok(await has('public.employers') && await has('public.vk_job_roles'), 'alapséma létezik')

    if (stage === 'hotfix' && mode === 'preflight') {
      ok(!f1, 'az F1 még nincs telepítve (a hotfix-szakasz előtt)')
      ok(consistent(HOTFIX_VERSIONS, hotfixDone), 'migrációs napló és séma konzisztens (hotfix)', 'eltérés')
    }
    if (stage === 'hotfix' && mode === 'postflight') {
      ok(hotfix.trigger, 'önjóváhagyási / jóváhagyott regisztrációs trigger')
      ok(hotfix.notePrivate && hotfix.ownerRpc, 'employer_note oszlopjog + tulajdonosi RPC')
      ok(f1 || hotfix.hardened === 5, `5 szigorított (csak jóváhagyott) írási policy (${hotfix.hardened}/5)`)
      ok(consistent(HOTFIX_VERSIONS, true), 'a migrációs napló tartalmazza a hotfix verzióit', 'hiányzó naplóbejegyzés')
    }
    if (stage === 'karrier' && mode === 'preflight') {
      ok(hotfixDone, 'az önálló biztonsági hotfix telepítve (előfeltétel)')
      ok(consistent(HOTFIX_VERSIONS, true), 'hotfix a migrációs naplóban')
      ok(consistent(KARRIER_VERSIONS, f1 && f5), 'migrációs napló és séma konzisztens (Karrier)', 'eltérés')
    }
    if (stage === 'karrier' && mode === 'postflight') {
      ok(hotfixDone, 'hotfix továbbra is érvényes')
      ok(f1 && !(await one(`select count(*)::int n from pg_policies where (qual ilike '%public.employers%' or with_check ilike '%public.employers%') and tablename like 'vk_%'`)).n, 'F1: vk_employers, nincs régi employers-alapú VK policy')
      ok(!(await one(`select has_table_privilege('anon','public.employers','select') or has_table_privilege('authenticated','public.employers','insert') as x`)).x, 'F2: régi táblák kliensről zárva')
      ok((await one(`select count(*)::int n from information_schema.columns where table_name='job_family_skills' and column_name='validation_status'`)).n === 1, 'F4: forráskövetési oszlopok')
      ok(f5 && await fn('vk_personalization_ok') && !(await one(`select count(*)::int n from pg_policies where policyname = 'work_pref_doc_shared_read'`)).n, 'F5: hozzájárulási kapu, nincs listázható megosztás')
      const flags = (await db.query(`select key from public.vk_settings where enabled`)).rows
      ok(flags.length === 0, 'funkciókapcsolók zárva', JSON.stringify(flags))
      const keys = (await db.query(`select name from vault.secrets where name ~ '^vk_legal_hmac_v[0-9]+$'`)).rows   // csak név, érték nem
      ok(keys.length > 0, `HMAC-kulcs provisionálva (${keys.map(k => k.name).join(', ') || 'nincs'})`)
      ok(consistent([...HOTFIX_VERSIONS, ...KARRIER_VERSIONS], true), 'minden F-verzió a migrációs naplóban', 'hiányzó naplóbejegyzés')
    }
    await db.query('ROLLBACK')
  } finally { await db.end() }
}

async function smoke() {
  const base = (arg('url') ?? '').replace(/\/$/, '')
  if (!/^https?:\/\//.test(base)) die('--url=<alap-URL> kötelező')
  if (relEnv === 'local' && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(base)) die('local smoke csak loopback URL-re')
  const get = (p, o = {}) => fetch(base + p, { redirect: 'manual', ...o })
  const loc = r => { try { return new URL(r.headers.get('location') ?? '', base).pathname } catch { return '' } }
  const r1 = await get('/api/vedettmunka/jelentkezes', { method: 'POST' })
  ok(stage === 'hotfix' ? [401, 410].includes(r1.status) : r1.status === 410, `régi jelentkezési végpont zárt (${r1.status})`)
  if (stage === 'karrier') {
    for (const [src, dst] of [['/vedettmunka', '/vedett-karrier'], ['/vedettmunka/allasok', '/vedett-karrier/lehetosegek'], ['/vedettmunka/oneletrajz/x', '/vedett-karrier/vedettmunka-megszunt']]) {
      const r = await get(src); ok([307, 308].includes(r.status) && loc(r) === dst, `${src} → ${dst}`, `${r.status} → ${loc(r)}`)
    }
    for (const p of ['/api/cron/expire-vedettmunka-jobs', '/api/cron/send-weekly-job-alerts']) { const r = await get(p); ok(r.status === 410, `${p} → 410 (${r.status})`) }
    const reg = await get('/vedett-karrier/munkaltato/regisztracio')
    ok((reg.status === 200 && /még nem nyílt meg/.test(await reg.text())) || ([302, 303, 307].includes(reg.status) && loc(reg) === '/belepes'),
      `munkáltatói regisztráció zárt (${reg.status} ${loc(reg)})`)
    for (const p of ['/vedett-karrier/munkaprofil', '/vedett-karrier/karrieriranytu', '/vedett-karrier/preferencialap']) {
      const r = await get(p); ok([302, 303, 307].includes(r.status) && loc(r) === '/belepes', `${p}: bejelentkezés nélkül csak a belépésre irányít (${r.status} ${loc(r)})`)
    }
    const h = await get('/vedett-karrier/hozzajarulas'); ok([302, 303, 307].includes(h.status) && loc(h) === '/belepes', `hozzájárulási oldal bejelentkezést kér (${h.status})`)
    const s = await get('/vedett-karrier/preferencialap/megosztas/00000000-0000-4000-8000-000000000000')
    ok(/no-store/.test(s.headers.get('cache-control') ?? '') && /noindex/.test(s.headers.get('x-robots-tag') ?? '') && s.headers.get('referrer-policy') === 'no-referrer'
      && !/Munkapreferencia|generated_text/.test(await s.text()), 'megosztási oldal: no-store, noindex, no-referrer, érvénytelen tokenre nincs tartalom')
    const pub = await get('/vedett-karrier/lehetosegek'); ok(pub.status === 200, `nyilvános böngészés (${pub.status})`)
  }
  const home = await get('/'); ok(home.status === 200, `főoldal (${home.status})`)
  console.log('Megjegyzés: a személyre szabott funkciók bejelentkezett zártsága (production-kapu) a kódban és a vk_settings kapcsolókban ellenőrzött (postflight).')
}

if (mode === 'smoke') await smoke(); else await dbChecks()
console.log(stop ? `\nSTOP: ${stop} feltétel nem teljesült – a folyamat nem folytatható.` : '\nMinden feltétel teljesült.')
process.exit(stop ? 1 : 0)
