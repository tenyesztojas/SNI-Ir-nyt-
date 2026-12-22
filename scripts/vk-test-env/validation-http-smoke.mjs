#!/usr/bin/env node
/**
 * F9 – szakértői felület HTTP-szintű ellenőrzése a futó Next-szerver (next start) + HELYI Supabase ellen.
 *   VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3100 … node scripts/vk-test-env/validation-http-smoke.mjs --batch-code=<kód>
 * Szintetikus fiókok (szakértő / kívülálló); a munkamenet-süti a @supabase/ssr formátumában. A végén törli a fiókokat.
 * Lefedi: anon → átirányítás, kívülálló → nincs adat, szakértő → lista + tétel, export (fejlécek, sor_ellenorzo),
 * noindex/no-store fejlécek. A döntés-mentés logikáját a validation-db-test.mjs (RLS) és a unit tesztek fedik.
 */
import { assertKarrierTestTarget, need } from './_guard.mjs'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env
const api = need(env, 'VK_TEST_SUPABASE_URL'), anon = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = env.VK_APP_URL ?? 'http://127.0.0.1:3100'
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: VK_APP_URL csak helyi lehet.'); process.exit(2) }
const code = process.argv.find(a => a.startsWith('--batch-code='))?.slice(13)
if (!code) { console.error('--batch-code= kötelező'); process.exit(2) }
const { createClient } = await import('@supabase/supabase-js')
const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const admin = createClient(api, svc, { auth: { persistSession: false } })
let fail = 0, n = 0
const ok = (c, name, why = '') => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const ref = new URL(api).hostname.split('.')[0]
const cookieName = `sb-${ref}-auth-token`
const tag = `vkvalhttp-${Date.now()}`, users = {}
async function session(role) {
  const email = `${tag}-${role}@e2e.invalid`, password = `T${tag}!aA1`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error
  const c = createClient(api, anon, { auth: { persistSession: false } })
  const si = await c.auth.signInWithPassword({ email, password }); if (si.error) throw si.error
  const val = 'base64-' + Buffer.from(JSON.stringify(si.data.session)).toString('base64url')
  users[role] = { id: data.user.id, cookie: `${cookieName}=${val}` }
}
const get = (path, cookie) => fetch(app + path, { redirect: 'manual', headers: cookie ? { cookie } : {} })
try {
  const batch = (await db.query('select id from vk_validation_batches where code=$1', [code])).rows[0]
  if (!batch) throw new Error(`nincs ilyen csomag: ${code}`)
  await session('expert'); await session('outsider')
  await db.query(`insert into vk_validation_experts (user_id, competences) values ($1, '{environment}')`, [users.expert.id])
  const r0 = await get('/vedett-karrier/szakertoi-validacio')
  ok([302, 303, 307, 308].includes(r0.status) && /belepes/.test(r0.headers.get('location') ?? ''), `anon → bejelentkezésre irányítva (${r0.status})`)
  ok(r0.headers.get('x-robots-tag')?.includes('noindex') && /no-store/.test(r0.headers.get('cache-control') ?? ''), 'noindex + no-store fejléc')
  const r1 = await get('/vedett-karrier/szakertoi-validacio', users.outsider.cookie); const t1 = await r1.text()
  ok(r1.status === 200 && /csak kijelölt szakértőknek/.test(t1) && !t1.includes('Saját előrehaladás'), 'kívülálló: nincs hozzáférés, nincs tétel')
  const r2 = await get(`/vedett-karrier/szakertoi-validacio?batch=${batch.id}&status=all`, users.expert.cookie); const t2 = await r2.text()
  ok(r2.status === 200 && t2.includes('Saját előrehaladás') && t2.includes('Döntés mentése') === false, 'szakértő: lista és előrehaladás látható')
  const items = (await db.query('select id, item_key, row_checksum from vk_validation_items where batch_id=$1 order by item_key', [batch.id])).rows
  ok((t2.match(/name="itemIds"/g) ?? []).length === Math.min(items.length, 50), `szakértő: ${Math.min(items.length, 50)} kijelölhető tétel az első lapon`)
  const r3 = await get(`/vedett-karrier/szakertoi-validacio?batch=${batch.id}&next=1`, users.expert.cookie); const t3 = await r3.text()
  ok(r3.status === 200 && t3.includes('Döntés mentése') && t3.includes('Eredeti forrásérték'), 'következő tétel: részletek és döntési űrlap')
  const r4 = await get(`/vedett-karrier/szakertoi-validacio/export?batch=${batch.id}`, users.expert.cookie); const raw = Buffer.from(await r4.arrayBuffer()); const csv = raw.toString('utf8')
  ok(r4.status === 200 && /text\/csv/.test(r4.headers.get('content-type') ?? '') && /attachment/.test(r4.headers.get('content-disposition') ?? ''), 'export: CSV letöltésként')
  ok(raw.subarray(0, 3).toString('hex') === 'efbbbf' && items.every(i => csv.includes(i.item_key) && csv.includes(i.row_checksum)), 'export: UTF-8 BOM (bájtszinten) + minden sor_id és sor_ellenorzo szerepel')
  ok(/no-store/.test(r4.headers.get('cache-control') ?? ''), 'export: no-store')
  const r5 = await get(`/vedett-karrier/szakertoi-validacio/export?batch=${batch.id}`, users.outsider.cookie)
  ok(r5.status === 403, `export kívülállónak: 403 (${r5.status})`)
  const r6 = await get(`/vedett-karrier/szakertoi-validacio/export?batch=${batch.id}`)
  ok(r6.status === 403 || [302, 307].includes(r6.status), `export anonnak: tiltva (${r6.status})`)
} catch (e) { ok(false, 'váratlan hiba', e.message) }
finally {
  await db.query('delete from vk_validation_experts where user_id = any($1::uuid[])', [Object.values(users).map(u => u.id)]).catch(() => {})
  for (const u of Object.values(users)) await admin.auth.admin.deleteUser(u.id).catch(() => {})
  await db.end()
}
console.log(`\nVALIDÁCIÓS HTTP-SMOKE: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})`)
process.exit(fail ? 1 : 0)
