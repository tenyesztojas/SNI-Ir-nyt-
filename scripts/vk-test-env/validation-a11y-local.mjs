#!/usr/bin/env node
/**
 * F9/F11 – teljes oldalas axe-mérés (WCAG 2.1 A/AA) a szakértői validációs felületen, VALÓDI CSS-sel, helyi next start +
 * helyi Supabase ellen, szintetikus szakértői fiókkal (a végén törli). Csak helyi.
 * Hatókör: a <main> tartalom; a minden modulban közös lábléc ismert kontraszthibája (text-gray-400, 2,53:1) külön
 * tulajdonosi döntésre vár, mert a módosítás a Védett Család és Útvonal oldalait is érintené.
 *   VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3100 … node scripts/vk-test-env/validation-a11y-local.mjs --batch-code=<kód>
 */
import { createRequire } from 'node:module'
import { assertKarrierTestTarget, need } from './_guard.mjs'
const require = createRequire(import.meta.url)
if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anon = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const app = (env.VK_APP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl] })
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(app)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const code = process.argv.find(a => a.startsWith('--batch-code='))?.slice(13)
const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const admin = createClient(api, svc, { auth: { persistSession: false } })
let fail = 0, n = 0, uid
const ok = (c, name, why = '') => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const { chromium } = require('playwright')
const b = await chromium.launch(env.VK_CHROMIUM_PATH ? { executablePath: env.VK_CHROMIUM_PATH } : { channel: env.E2E_BROWSER_CHANNEL || undefined })
try {
  // --batch-code nélkül a legutóbb importált (helyi, szintetikus) csomag
  const batch = (code ? await db.query('select id from vk_validation_batches where code=$1', [code]) : await db.query('select id from vk_validation_batches order by created_at desc limit 1')).rows[0]; if (!batch) throw new Error('nincs csomag')
  const email = `vka11y-${Date.now()}@e2e.invalid`, password = `T${Date.now()}!aA1`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error; uid = data.user.id
  await db.query(`insert into vk_validation_experts (user_id, competences) values ($1,'{environment}')`, [uid])
  const si = await createClient(api, anon, { auth: { persistSession: false } }).auth.signInWithPassword({ email, password }); if (si.error) throw si.error
  const ctx = await b.newContext({ ignoreHTTPSErrors: true })
  await ctx.addCookies([{ name: `sb-${new URL(api).hostname.split('.')[0]}-auth-token`, value: 'base64-' + Buffer.from(JSON.stringify(si.data.session)).toString('base64url'), url: app }])
  for (const [label, path] of [['lista', `?batch=${batch.id}&status=all`], ['tétel + döntési űrlap', `?batch=${batch.id}&next=1`], ['csoportosítva', `?batch=${batch.id}&status=all&group=family`]]) {
    for (const vp of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
      const page = await ctx.newPage(); await page.setViewportSize(vp)
      await page.goto(`${app}/vedett-karrier/szakertoi-validacio${path}`, { waitUntil: 'networkidle' })
      // Valódi szakértői felület mérése (nem a lezárt/hozzájárulási kapuoldalé): a csomag fejléce látszik
      const body = await page.locator('main').first().innerText()
      ok(/Szakértői validáció/.test(body) && !/hozzájárulás szükséges|nem érhető el/i.test(body), `${label} (${vp.width}px): a valódi szakértői felület töltött be`, body.slice(0, 160))
      await page.addScriptTag({ path: (process.env.VK_AXE_PATH || require.resolve('axe-core/axe.min.js')) })
      const v = await page.evaluate(async () => (await window.axe.run({ include: [["main"], ["footer"]] }, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.map(x => ({ id: x.id, impact: x.impact, n: x.nodes.length, where: x.nodes.slice(0, 3).map(nd => nd.html.slice(0, 120) + " | " + (nd.any[0]?.message ?? "").slice(0, 120)) })))
      const serious = v.filter(x => x.impact === 'serious' || x.impact === 'critical')
      ok(serious.length === 0, `${label} (${vp.width}px): axe serious/critical nincs`, JSON.stringify(serious))
      if (v.length) console.log(`      (kisebb súlyú: ${JSON.stringify(v.filter(x => !serious.includes(x)))})`)
      await page.close()
    }
  }
} catch (e) { ok(false, 'váratlan hiba', e.message) }
finally {
  await b.close()
  if (uid) { await db.query('delete from vk_validation_experts where user_id=$1', [uid]).catch(() => {}); await admin.auth.admin.deleteUser(uid).catch(() => {}) }
  await db.end()
}
console.log(`\nSZAKÉRTŐI FELÜLET AXE (valódi CSS, helyi): ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})`)
process.exit(fail ? 1 : 0)
