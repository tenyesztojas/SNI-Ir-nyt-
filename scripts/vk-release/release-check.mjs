#!/usr/bin/env node
/**
 * Védett Karrier – élesítési ellenőrzés (CSAK OLVASÁS). Semmit nem módosít, nem deployol.
 *
 *   node scripts/vk-release/release-check.mjs --pre  [--stage=hotfix|karrier]   → céladatbázis állapota (READ ONLY tranzakció)
 *   node scripts/vk-release/release-check.mjs --smoke=<https://alap-url> [--stage=hotfix|karrier]  → HTTP smoke (csak GET/HEAD)
 *
 * Környezet: VK_RELEASE_DB_URL (titok; csak a --pre-hez). A kimenet nem tartalmaz kulcsot vagy jelszót.
 * Kilépési kód: 0 = minden feltétel teljesül; 1 = MEGSZAKÍTÁSI FELTÉTEL (a lépést nem szabad folytatni).
 * Eljárás: docs/vedett-karrier/F6_F7_RELEASE_RUNBOOK.md
 */
import { maskUrl } from '../vk-test-env/_guard.mjs'
const arg = k => process.argv.find(a => a.startsWith(`--${k}`))?.split('=')[1]
const stage = arg('stage') ?? 'hotfix'
let fail = 0
const ok = (c, n, why = '') => { console.log(`${c ? 'PASS' : 'STOP'}: ${n}${c ? '' : ' – ' + why}`); if (!c) fail++ }

if (process.argv.includes('--pre')) {
  const url = process.env.VK_RELEASE_DB_URL
  if (!url) { console.error('Hiányzó VK_RELEASE_DB_URL'); process.exit(2) }
  console.log(`Cél: ${maskUrl(url)} · szakasz: ${stage}`)
  const pg = (await import('pg')).default
  const db = new pg.Client({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: true } })
  await db.connect()
  try {
    await db.query('BEGIN TRANSACTION READ ONLY')
    const q = async (sql) => (await db.query(sql)).rows[0]
    const has = async (rel) => (await q(`select to_regclass('${rel}') is not null as x`)).x
    const fn = async (name) => (await q(`select count(*)::int n from pg_proc where proname = '${name}'`)).n > 0
    const trig = (await q(`select count(*)::int n from pg_trigger where tgname = 'trg_vm_employers_status_guard'`)).n > 0
    const notePriv = (await q(`select has_column_privilege('anon','public.job_role_env_values','employer_note','select') as x`)).x
    ok(await has('public.employers') && await has('public.vk_job_roles'), 'alapséma (régi employers + VK) létezik')
    if (stage === 'hotfix') {
      console.log(`Info: hotfix már telepítve: trigger=${trig}, employer_note privát=${!notePriv}`)
      ok(!(await has('public.vk_employers')), 'a hotfix szakaszban az F1 még nincs telepítve (különben a karrier szakasz eljárása érvényes)')
    } else {
      ok(trig && !notePriv, 'az önálló biztonsági hotfix telepítve (előfeltétel)')
      const f5 = await has('public.vk_settings')
      if (f5) {
        const r = (await db.query(`select key, enabled from public.vk_settings`)).rows
        ok(!r.some(x => x.enabled), `funkciókapcsolók zárva: ${JSON.stringify(r)}`)
        ok(!(await q(`select count(*)::int n from pg_policies where policyname = 'work_pref_doc_shared_read'`)).n, 'a token nélkül listázható megosztási policy nincs')
        ok(await fn('vk_personalization_ok'), 'hozzájárulási kapu függvényei megvannak')
        // A titok értékét NEM olvassuk: csak a kulcs létezését és verzióját (név alapján).
        const keys = (await db.query(`select name from vault.secrets where name ~ '^vk_legal_hmac_v[0-9]+$' order by name`)).rows.map(r => r.name)
        ok(keys.length > 0, `jogi napló HMAC-kulcs provisionálva (verziók: ${keys.join(', ') || 'nincs'})`)
      } else console.log('Info: az F5 még nincs telepítve')
    }
    const mig = await has('supabase_migrations.schema_migrations')
      ? (await db.query(`select version from supabase_migrations.schema_migrations where version >= '20261211000000' order by 1`)).rows.map(r => r.version) : []
    console.log(`Info: alkalmazott F-migrációk (napló): ${mig.join(', ') || '–'}`)
    await db.query('ROLLBACK')
  } finally { await db.end() }
}

const base = arg('smoke')
if (base) {
  const B = base.replace(/\/$/, '')
  const get = (p, o = {}) => fetch(B + p, { redirect: 'manual', ...o })
  const r1 = await get('/api/vedettmunka/jelentkezes', { method: 'POST' })
  ok(stage === 'hotfix' ? r1.status === 401 || r1.status === 410 : r1.status === 410, `régi jelentkezési végpont zárva (${r1.status})`)
  if (stage === 'karrier') {
    const r2 = await get('/vedettmunka/allasok'); ok([307, 308].includes(r2.status), `régi URL átirányít (${r2.status})`)
    const r3 = await get('/vedett-karrier/munkaltato/regisztracio'); const t3 = await r3.text()
    ok(/még nem nyílt meg/.test(t3) || [302, 303, 307].includes(r3.status), 'munkáltatói regisztráció zárt')
    const r4 = await get('/vedett-karrier/preferencialap/megosztas/00000000-0000-4000-8000-000000000000')
    ok(/no-store/.test(r4.headers.get('cache-control') ?? '') && /noindex/.test(r4.headers.get('x-robots-tag') ?? '') && r4.headers.get('referrer-policy') === 'no-referrer',
      'megosztási oldal: no-store, noindex, no-referrer')
    const r5 = await get('/vedett-karrier/lehetosegek'); ok(r5.status === 200, `nyilvános böngészés működik (${r5.status})`)
  }
  const r6 = await get('/'); ok(r6.status < 500, `főoldal (${r6.status})`)
}
console.log(fail ? `\nMEGSZAKÍTÁS: ${fail} feltétel nem teljesült.` : '\nMinden ellenőrzött feltétel teljesült.')
process.exit(fail ? 1 : 0)
