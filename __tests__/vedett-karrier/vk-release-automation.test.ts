// Védett Karrier – release-automatizálás célzott tesztjei (adatbázis nélkül): preflight-kiértékelés, célazonosítás,
// egy tranzakciós generátor, paritásos próbafuttatás átalakítása, Karrier-mentés másolatai.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execSync } from 'node:child_process'
import { evaluate, releaseState, KARRIER_VERSIONS, HOTFIX_VERSIONS, PROD_REF, FACTS_SQL, LOG_SQL } from '../../scripts/vk-release/preflight-lib.mjs'
import { resolveTarget } from '../../scripts/vk-release/preflight-readonly.mjs'
import { build, unwrap, plainBody } from '../../scripts/vk-release/build-karrier-single-tx.mjs'
import { dryRunSql } from '../../scripts/vk-test-env/release-parity-test.mjs'
// Windows core.autocrlf: a forrásszöveg-ellenőrzések sorvégfüggetlenek (az elvárások változatlanok)
const readText = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')

const log = (vs: string[]) => vs.map(v => ({ v, named: true }))
const base = () => ({
  pg: '17.6', ext: { pgcrypto: '1.3', supabase_vault: '0.3.1' }, role: { name: 'postgres', super: false, createrole: true },
  pub_create: true, vault_create: true, vault_dec_select: true, gen_random_bytes: 1, hmac_keys: 0,
  objs: { employers: true, vk_job_roles: true, vk_employers: false, vk_settings: false }, log: log(HOTFIX_VERSIONS),
  hotfix: { trigger: true, note_private: true, owner_rpc: true }, conn: { used: 16, max: 60 },
  f1: { employers: 2, invalid_status: 0, legacy_job_roles: 1, nonapproved_owned: 0 }, explain_cost: 14.91,
} as any)
const prodUrl = `postgresql://postgres@db.${PROD_REF}.supabase.co:5432/postgres`
const pre = (f: any, o: any = {}) => evaluate(f, { env: 'production', phase: 'pre', dbUrl: prodUrl, vercelEnvNames: [], ...o })
const st = (r: any, id: string) => r.checks.find((c: any) => c.id === id)?.status

test('production preflight: a mért production-tények PASS-t adnak (kézi tételek: Auth)', () => {
  const r = pre(base()); assert.equal(st(r, 'auth.config'), 'MANUAL'); assert.equal(r.result, 'PASS_WITH_MANUAL'); assert.equal(r.state, 'none')
})
test('negatív: superuser, verzióeltérés, Vault-jog, tranzakciós pooler, nyitó Vercel-változó → FAIL', () => {
  const cases: [string, (f: any) => void, any?][] = [
    ['role.non_superuser', f => { f.role.super = true }], ['version.postgres', f => { f.pg = '17.4' }],
    ['version.vault', f => { f.ext.supabase_vault = '0.2.8' }], ['vault.create_secret', f => { f.vault_create = false }],
    ['hotfix.objects', f => { f.hotfix.trigger = false }], ['log.hotfix', f => { f.log = log(HOTFIX_VERSIONS.slice(1)) }],
    ['f1.legacy_status_values', f => { f.f1.invalid_status = 1 }], ['rls.explain_anon', f => { f.explain_cost = 50000 }],
    ['conn.headroom', f => { f.conn.used = 55 }],
    ['conn.session_mode', () => {}, { dbUrl: `postgresql://postgres.${PROD_REF}@aws-0-eu-west-3.pooler.supabase.com:6543/postgres` }],
    ['vercel.env_gates', () => {}, { vercelEnvNames: ['VK_PERSONAL_FEATURES_OPEN'] }],
  ]
  for (const [id, mut, o] of cases) { const f = base(); mut(f); const r = pre(f, o); assert.equal(st(r, id), 'FAIL', id); assert.equal(r.result, 'FAIL', id) }
})
test('Vercel-változónevek nélkül a kapu MANUAL, nem PASS', () => assert.equal(st(pre(base(), { vercelEnvNames: null }), 'vercel.env_gates'), 'MANUAL'))
test('állapotgép: none / complete / partial; partial = STOP', () => {
  const f = base(); assert.equal(releaseState(f), 'none')
  Object.assign(f, { log: log([...HOTFIX_VERSIONS, ...KARRIER_VERSIONS]), hmac_keys: 1, flags_open: 0 }); f.objs.vk_employers = f.objs.vk_settings = true
  assert.equal(releaseState(f), 'complete'); assert.equal(st(pre(f), 'release.state'), 'INFO')
  assert.equal(evaluate(f, { env: 'production', phase: 'post', vercelEnvNames: [] }).checks.filter((c: any) => c.status === 'FAIL').length, 0)
  const p = base(); p.log = log([...HOTFIX_VERSIONS, KARRIER_VERSIONS[3]]); assert.equal(releaseState(p), 'partial'); assert.equal(pre(p).result, 'FAIL')
  const k = base(); k.hmac_keys = 1; assert.equal(releaseState(k), 'partial')
})
test('postflight: nyitott kapu, hiányzó kulcs, név nélküli napló → FAIL', () => {
  const ok = () => { const f = base(); Object.assign(f, { log: log([...HOTFIX_VERSIONS, ...KARRIER_VERSIONS]), hmac_keys: 1, flags_open: 0 }); f.objs.vk_employers = f.objs.vk_settings = true; return f }
  const post = (f: any) => evaluate(f, { env: 'production', phase: 'post', vercelEnvNames: [] })
  let f = ok(); f.flags_open = 1; assert.equal(st(post(f), 'gates.closed'), 'FAIL')
  f = ok(); f.log = f.log.map((r: any) => ({ ...r, named: r.v !== KARRIER_VERSIONS[4] })); assert.equal(st(post(f), 'log.karrier_named'), 'FAIL')
  f = ok(); f.hmac_keys = 0; assert.equal(post(f).result, 'FAIL')
})
test('célazonosítás: production csak a SNI projekt; local csak loopback; idegen/tiltólistás cél → hiba', () => {
  assert.equal(resolveTarget({ VK_RELEASE_ENV: 'production', VK_RELEASE_PROJECT_REF: PROD_REF, VK_RELEASE_DB_URL: prodUrl }).env, 'production')
  assert.throws(() => resolveTarget({ VK_RELEASE_ENV: 'production', VK_RELEASE_PROJECT_REF: 'csyjctsgmmxubibwrapv', VK_RELEASE_DB_URL: 'postgresql://postgres@db.csyjctsgmmxubibwrapv.supabase.co:5432/postgres' }))
  assert.throws(() => resolveTarget({ VK_RELEASE_ENV: 'production', VK_RELEASE_PROJECT_REF: PROD_REF, VK_RELEASE_DB_URL: 'postgresql://postgres@db.aaaaaaaaaaaaaaaaaaaa.supabase.co:5432/postgres' }))
  assert.throws(() => resolveTarget({ VK_RELEASE_ENV: 'local', VK_RELEASE_PROJECT_REF: 'local', VK_RELEASE_DB_URL: prodUrl }))
  assert.throws(() => resolveTarget({ VK_RELEASE_ENV: 'production', VK_RELEASE_PROJECT_REF: PROD_REF, VK_RELEASE_DB_URL: prodUrl }, true))
  assert.equal(resolveTarget({ VK_RELEASE_ENV: 'local', VK_RELEASE_PROJECT_REF: 'local', VK_RELEASE_DB_URL: 'postgresql://postgres@127.0.0.1:54322/postgres' }).env, 'local')
})
test('egy tranzakciós release-fájl: naprakész, egy BEGIN/COMMIT, minden forrás, napló névvel, utóellenőrzés a COMMIT előtt', () => {
  const s = build(); assert.equal(s, readText('supabase/deploy/vk_karrier_release_single_tx.sql'))
  const l = s.split('\n'); assert.equal(l.filter(x => x === 'BEGIN;').length, 1); assert.equal(l.filter(x => x === 'COMMIT;').length, 1)
  for (const v of ['20261213000000', '20261214000000', '20261215000000', 'vk_hmac_key_provision', 'vedett_karrier_f1_atomic']) assert.ok(s.includes(v), v)
  assert.ok(s.indexOf('beépített utóellenőrzés') < s.lastIndexOf('COMMIT;')); assert.ok(!/20261211000000_vedettmunka_employers_status_guard\.sql\n/.test(s))
})
test('generátor negatív: több tranzakcióvezérlő vagy tranzakción kívüli utasítás → hiba', () => {
  assert.throws(() => unwrap('BEGIN;\nselect 1;\nCOMMIT;\nCOMMIT;', 'x')); assert.throws(() => unwrap('BEGIN;\nCREATE INDEX CONCURRENTLY i ON t(a);\nCOMMIT;', 'x'))
  assert.throws(() => plainBody('select 1;\nCOMMIT;', 'x')); assert.throws(() => plainBody("ALTER TYPE t ADD VALUE 'a';", 'x'))
})
test('paritásos próbafuttatás: a valódi fájl, ROLLBACK a COMMIT helyett, szintetikus adat a BEGIN után', () => {
  const tx = readText('supabase/deploy/vk_karrier_release_single_tx.sql')
  const d = dryRunSql(tx, "insert into x values (:'legacy_user_id');").split('\n')
  assert.equal(d.filter(x => x === 'COMMIT;').length, 0); assert.equal(d.at(-2), 'ROLLBACK;'); assert.ok(!d.some(x => x.startsWith('\\')))
  assert.ok(d.join('\n').includes("e2e00000-0000-4000-8000-00000000f1a0'")); assert.equal(d.indexOf('BEGIN;') + 1, d.findIndex(x => x.startsWith('INSERT INTO auth.users')))
  assert.throws(() => dryRunSql('select 1;', ''))
  const u = dryRunSql(tx, "x(:'legacy_user_id');", { userId: '11111111-2222-4333-8444-555555555555' })
  assert.ok(!u.includes('INSERT INTO auth.users') && u.includes("x('11111111-2222-4333-8444-555555555555');"))
  assert.throws(() => dryRunSql(tx, '', { userId: "x'); drop table t; --" }))
})
test('mentés: az eredeti szkriptek bájtazonosak; a Karrier-másolat csak az előtagban és a release-sorban tér el', () => {
  const h = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase()
  assert.equal(h('scripts/vk-backup/backup-core.sh'), '8B5EA48E29E4A646EE8948DDACE6143647A5466BCDAD5549D897A97A5FC8CCD5')
  assert.equal(h('scripts/vk-backup/backup-and-restore-test.ps1'), '5CFCB7D973E9C39D74085EADCE1E5CA4EE92F49B49147E177F7FC936BEC203BB')
  assert.equal(h('scripts/vk-backup/verify-backup-evidence.ps1'), 'C3C8BA5547B7133F17880DDE0CCB2832FA74F0A02F72AF2ECB31A9351EAF6780')
  const k = readText('scripts/vk-backup/backup-and-restore-test-karrier.ps1'), v = readText('scripts/vk-backup/verify-backup-evidence-karrier.ps1')
  assert.ok(k.includes('$F = "vk-karrier-$Stamp"') && !k.includes('$F = "vk-hotfix-$Stamp"')); assert.ok(k.includes("-v', \"${Core}:/core.sh:ro\""))
  for (const keep of ['verify-full', "'--network', 'host'", "'--network', 'none'", 'Read-Host -AsSecureString', 'SELFTEST_EVIDENCE.txt']) assert.ok(k.includes(keep), keep)
  assert.ok(v.includes('(vk-karrier-\\d{8}-\\d{6})') && v.includes('nem Karrier release előtti mentés') && v.includes("'önteszt-bizonyíték'"))
})
test('Windows paritásos futtató: csak saját projekt, nincs globális leállítás/törlés, WSL, build vagy hosztolt cél', () => {
  const s = readText('scripts/vk-test-env/run-parity-windows.ps1').replace(/^\uFEFF/, '')
  for (const bad of [/docker\s+(rm|stop|kill|volume\s+rm|network\s+rm|system\s+prune|container\s+prune)/i, /\bpkill\b|Stop-Process|taskkill/i,
                     /\bwsl(\.exe)?\b(?!\s*nélkül)/i, /next\s+(build|dev)\b(?![^\n]*nem indít)/i, /csyjctsgmmxubibwrapv|swrhxhbjkrbjrhlcepjb/, /\bpsql\b(?![^\n]*NÉLKÜL)/])
    assert.ok(!bad.test(s.replace(/^<#[\s\S]*?#>/m, '')), String(bad))
  assert.ok(s.includes("$ProjectId = 'vk-karrier-parity'") && s.includes('--workdir `"$Stack`"') && s.includes("$ParityPg = '17.6.1.127'"))
  assert.ok(/stop --project-id \$ProjectId --no-backup/.test(s) && !/stop[^\n]*--all/.test(s.replace(/^<#[\s\S]*?#>/m, '')) && s.includes("$CliVersion = '3.6.0'"))
  assert.ok(s.includes('config.jsonc') && s.includes('docker inspect --format') && s.includes('supabase\\.temp\\postgres-version') && s.includes('SUPABASE_TELEMETRY_DISABLED'))
  assert.ok(s.includes('Port-Free') && s.includes('ALT-DOCKER-PARITY') && s.includes('Cél: helyi Docker (nem hosztolt'))
  assert.ok(s.includes('release-parity-test.mjs') && s.includes('preflight-readonly.mjs --phase=pre --parity'))
})
test('migrációs napló: nem hivatkozik rá a FACTS_SQL (42P01 elemzéskor); hiányzó napló → log.table/log.hotfix FAIL', () => {
  assert.ok(!/supabase_migrations\.schema_migrations\b(?!')/.test(FACTS_SQL.replace(/to_regclass\('[^']+'\)/g, '')))
  assert.ok(!/from vault\.secrets/.test(FACTS_SQL))
  assert.match(LOG_SQL, /from supabase_migrations\.schema_migrations/)
  const r = pre({ ...base(), log: null })
  assert.equal(st(r, 'log.table'), 'FAIL'); assert.equal(st(r, 'log.hotfix'), 'FAIL'); assert.equal(r.result, 'FAIL')
  const ad = readText('scripts/vk-test-env/apply-db.mjs')
  assert.match(ad, /\(\\d\{14\}\)_/); assert.match(ad, /await logInsert\(s, sql\)\s*\n\s*await client\.query\('COMMIT'\)/)
})
test('Windows futtató: automatikus portkészlet, korlátozott újrapróba, CLI cwd = saját mappa', () => {
  const s = readText('scripts/vk-test-env/run-parity-windows.ps1').replace(/^\uFEFF/, '')
  assert.match(s, /\$SB = "cd \/d `"\$Stack`" && npx --yes supabase@\$CliVersion"/)
  assert.match(s, /\$MaxStartAttempts = [1-5]\b/)
  for (const k of ['IPAddress]::Any', 'IPv6Any', 'ExclusiveAddressUse', 'excludedportrange', 'Docker-Ports', 'Is-PortConflict', '$DbPort/', ':$ApiPort('])
    assert.ok(s.includes(k), k)
  assert.ok(!/5532[12]/.test(s), 'nincs beégetett port')
  assert.ok(!/docker (rm|stop|kill)\b|prune|Stop-Process|taskkill/.test(s.slice(s.indexOf("#>"))))
  assert.match(readText('.gitignore'), /^supabase\/\.temp\/$/m)
})
test('Karrier-mentés: oszlopjog-invariáns (employer_note) + negatív próba; bizonyíték nélküle STOP; kimenetek gitignore-ban', () => {
  const k = readText('scripts/vk-backup/backup-and-restore-test-karrier.ps1'), v = readText('scripts/vk-backup/verify-backup-evidence-karrier.ps1')
  assert.ok(k.includes("has_column_privilege('anon','public.job_role_env_values','employer_note','SELECT')") && k.includes("grant select (employer_note)") && k.includes("'Oszlopjog-ellenőrzés: OK "))
  assert.ok(v.includes("'^Oszlopjog-ellenőrzés: OK '"))
  const gi = readText('.gitignore')
  for (const x of ['scripts/vk-backup/backup-out/', 'scripts/vk-backup/selftest-out/', '*.enc']) assert.ok(gi.split('\n').includes(x), x)
})
test('Karrier-mentés Windows: LF-normalizált, hash-rögzített mag; *.sh eol=lf; az eredeti mag bájtazonos', () => {
  const k = readText('scripts/vk-backup/backup-and-restore-test-karrier.ps1')
  assert.ok(k.includes("$CoreSha = '8b5ea48e29e4a646ee8948ddace6143647a5466bcdad5549d897a97a5fc8ccd5'") && k.includes('-replace "`r`n", "`n"') && k.includes('if ($h0 -ne $CoreSha)'))
  assert.ok(k.indexOf('if ($h0 -ne $CoreSha)') < k.indexOf("Invoke-Core 'dump'"))
  assert.equal(createHash('sha256').update(readFileSync('scripts/vk-backup/backup-core.sh')).digest('hex'), '8b5ea48e29e4a646ee8948ddace6143647a5466bcdad5549d897a97a5fc8ccd5')
  assert.match(readText('.gitattributes'), /^\*\.sh text eol=lf$/m)
  assert.ok(!/docker (rm|volume rm|network rm)[^\n]*vkbk/.test(k))
})

test('Windows PowerShell 5.1: minden nem ASCII .ps1 UTF-8 BOM-mal (BOM nélkül ANSI-ként értelmezi → parser-hiba)', async () => {
  const { readdirSync, statSync } = await import('node:fs')
  const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = `${d}/${n}`; return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ps1') ? [p] : [] })
  const bad = walk('scripts').filter(p => { const b = readFileSync(p); return !(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) && b.some(x => x > 0x7f) })
  assert.deepEqual(bad, [])
})

test('állandó frissítő: csak fast-forward, piszkos fán STOP, nincs force/reset, nincs beégetett felhasználói út', () => {
  const s = readFileSync('scripts/vk-release/vk-update.ps1', 'utf8')
  assert.match(s, /merge --ff-only/)
  assert.match(s, /merge-base --is-ancestor \$from \$to/)
  assert.match(s, /status --porcelain\) \{ throw 'a munkakönyvtár nem tiszta/)
  assert.doesNotMatch(s, /--force|reset --hard|clean -[a-z]*f|Stop-Process|taskkill/i)
  assert.doesNotMatch(s, /C:\\\\Users\\\\/i)
  assert.match(s, /Get-FileHash \$Bundle -Algorithm SHA256/)
})

test('frissítő: az eol=lf-re rögzített, de CRLF munkapéldányú fájlokat felismeri (a git ls-files --eol attr mezője szóközt tartalmaz)', () => {
  const s = readFileSync('scripts/vk-release/vk-update.ps1', 'utf8')
  const m = s.match(/\$_ -match '(\^i\/lf[^']+)'/)
  assert.ok(m, 'hiányzik az eol-felismerő minta')
  const re = new RegExp(m![1].replace(/\\t/g, '\t'))
  assert.match('i/lf    w/crlf  attr/text eol=lf      \tscripts/vk-backup/backup-core.sh', re)
  assert.doesNotMatch('i/lf    w/lf    attr/text eol=lf      \tscripts/vk-backup/backup-core.sh', re)
  assert.doesNotMatch('i/lf    w/crlf  attr/text=auto        \tREADME.md', re)
  assert.doesNotMatch(s, /function Git \{/, 'a Git nevű függvény elfedné a git parancsot')
})

test('generált TypeScript-gyorsítótár nem követett és ignorált', () => {
  assert.match(readFileSync('.gitignore', 'utf8'), /^\*\.tsbuildinfo$/m)
  assert.equal(execSync('git ls-files -- "*.tsbuildinfo"', { encoding: 'utf8' }).trim(), '')
})

test('production mentés + preflight indító: csak olvas, titkot nem naplóz, kapukat ellenőriz', () => {
  const s = readText('scripts/vk-release/prod-backup-preflight.ps1')
  assert.ok(readFileSync('scripts/vk-release/prod-backup-preflight.ps1').subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), 'BOM kell (PS 5.1)')
  // release-állapot: tiszta munkakönyvtár, nem main, a production main a HEAD őse
  assert.match(s, /git' @\('status', '--porcelain'\)/); assert.match(s, /merge-base', '--is-ancestor', \$main, \$head/)
  assert.match(s, /\^\(HEAD\|main\|master\|production\|prod\)\$/)
  // tanúsítvány, eszközök, a mentőmag bájtazonossága
  assert.match(s, /BEGIN CERTIFICATE/); assert.match(s, /8B5EA48E29E4A646EE8948DDACE6143647A5466BCDAD5549D897A97A5FC8CCD5/)
  // a meglévő eszközöket hívja (nincs párhuzamos implementáció), a preflight READ-ONLY szkript
  for (const f of ['backup-and-restore-test-karrier.ps1', 'verify-backup-evidence-karrier.ps1', 'preflight-readonly.mjs', 'readiness.ps1']) assert.ok(s.includes(f), f)
  assert.match(s, /--phase=pre/); assert.doesNotMatch(s, /--phase=post|release\.sh|--execute|apply-db|psql/)
  // titok: rejtett bekérés, környezetből törölve, nem kerül naplóba
  assert.match(s, /Read-Host -AsSecureString/); assert.match(s, /ZeroFreeBSTR/); assert.match(s, /Remove-Item Env:VK_RELEASE_DB_URL/)
  assert.doesNotMatch(s, /Say[^\n]*VK_RELEASE_DB_URL/); assert.doesNotMatch(s, /Add-Content[^\n]*\$env:/)
  // a hatókör-dokumentum létezik és nem nevezi teljes DR-mentésnek
  assert.match(readText('docs/vedett-karrier/MENTES-HATOKOR.md'), /nem teljes katasztrófa-helyreállítási \(DR\) mentés/)
})
test('frissítő: a v0.5 referenciacsomagot csak az eredeti ZIP-ből, a meglévő importálóval veszi át', () => {
  const s = readText('scripts/vk-release/vk-update.ps1')
  assert.match(s, /import-reference-zip\.ps1'\) -Zip \$refZip\[0\]\.FullName/)
  assert.match(s, /\$refZip\.Count -eq 1/); assert.match(s, /\$refZip\.Count -gt 1\) \{ Say "Referenciacsomag: .* nem választok/)
  assert.doesNotMatch(s, /reference-data-v1\.json'\s*\)\s*-Value|Set-Content[^\n]*reference/, 'referenciaadatot nem generálhat')
})
test('frissítő -Production: csak hibátlan readiness után, a meglévő mentő/preflight indítóval', () => {
  const s = readText('scripts/vk-release/vk-update.ps1')
  assert.match(s, /\[switch\]\$Production/)
  assert.match(s, /if \(\$NoReadiness -and \$Production\) \{ Say 'STOP/)
  assert.match(s, /if \(\$rc -ne 0\) \{ Say 'Production mentés\/preflight NEM indul/)
  assert.match(s, /prod-backup-preflight\.ps1'\)\n/)
  // a production-indítás nem szerepel a diagnosztikai csomagban
  const diag = s.slice(s.indexOf('$items = @('), s.indexOf('foreach ($i in $items)'))
  assert.doesNotMatch(diag, /prod-backup|preflight-pre|backup-out/)
})
test('Karrier E2E: CSP-sértés ellenőrzése minden böngészőkontextusban', () => {
  const emp = readText('scripts/e2e/vedett-karrier-employer-e2e.mjs'), dis = readText('scripts/e2e/vedett-karrier-discovery-e2e.mjs')
  assert.match(emp, /await watchCsp\(ctx, cspViolations\)/); assert.match(emp, /no: 16, name: 'Nincs CSP-sértés a teljes folyamatban'/)
  assert.match(dis, /await watchCsp\(ctx, csp\)/); assert.match(dis, /ok\(csp\.length === 0/)
  assert.match(readText('scripts/e2e/_csp.mjs'), /securitypolicyviolation/)
})
