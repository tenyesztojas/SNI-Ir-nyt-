#!/usr/bin/env node
/**
 * Védett Karrier – automatizált READ-ONLY preflight / postflight, géppel feldolgozható jelentéssel.
 *
 *   node scripts/vk-release/preflight-readonly.mjs --phase=pre|post [--parity] [--out=report.json] [--vercel-env-names=names.txt]
 *
 * Környezet: VK_RELEASE_ENV=production|local · VK_RELEASE_PROJECT_REF (production: swrhxhbjkrbjrhlcepjb; local: local)
 *            VK_RELEASE_DB_URL (TITOK; csak maszkolva jelenik meg)
 * Csak READ ONLY tranzakció (default_transaction_read_only=on is). Titkos értéket nem olvas, nem naplóz.
 * Bizonyítékkategória: „ALT-RO-PREFLIGHT” (production) / „ALT-DOCKER-PARITY” (local --parity) – egyik sem hosztolt tesztkapu.
 * Kilépési kód: 0 = PASS, 3 = PASS_WITH_MANUAL (kézi tételek nyitva), 1 = FAIL, 2 = hibás paraméter / tiltott cél.
 */
import { pathToFileURL } from 'node:url'   // Windows-biztos főmodul-ellenőrzés
import { writeFileSync, readFileSync } from 'node:fs'
import { refFromUrl, maskUrl, DENYLIST } from '../vk-test-env/_guard.mjs'
import { PROD_REF, collectFacts, evaluate } from './preflight-lib.mjs'

const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const die = m => { console.error(`HIBÁS PARAMÉTER: ${m}`); process.exit(2) }

export function resolveTarget(env, parity = false) {
  const relEnv = env.VK_RELEASE_ENV, ref = (env.VK_RELEASE_PROJECT_REF ?? '').trim(), url = env.VK_RELEASE_DB_URL
  if (!['production', 'local'].includes(relEnv)) throw new Error('VK_RELEASE_ENV=production|local kötelező')
  if (!url) throw new Error('VK_RELEASE_DB_URL kötelező')
  if (relEnv === 'production') {
    if (parity) throw new Error('--parity csak local célon')
    if (ref !== PROD_REF) throw new Error('production módban csak a SNI production projekt (VK_RELEASE_PROJECT_REF) engedélyezett')
    if (refFromUrl(url) !== ref) throw new Error('a VK_RELEASE_DB_URL nem a production projekté')
  } else {
    if (ref !== 'local') throw new Error('local módban VK_RELEASE_PROJECT_REF=local')
    const h = new URL(url).hostname
    if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(h)) throw new Error('local mód csak loopback adatbázison')
    if (Object.keys(DENYLIST).some(r => url.includes(r))) throw new Error('tiltólistás projekt local módban')
  }
  return { env: relEnv, ref, url }
}

async function cli() {
  const phase = arg('phase'); if (!['pre', 'post'].includes(phase)) die('--phase=pre|post kötelező')
  const parity = process.argv.includes('--parity')
  let t; try { t = resolveTarget(process.env, parity) } catch (e) { die(e.message) }
  const names = arg('vercel-env-names') ? readFileSync(arg('vercel-env-names'), 'utf8').split(/\s+/).filter(Boolean) : null
  const pg = (await import('pg')).default
  const client = new pg.Client({ connectionString: t.url, ssl: t.env === 'local' ? false : { rejectUnauthorized: true },
    options: '-c default_transaction_read_only=on', application_name: 'vk-preflight-readonly' })
  await client.connect()
  let facts; try { facts = await collectFacts(client) } finally { await client.end() }
  const r = evaluate(facts, { env: t.env, phase, parity, dbUrl: t.url, vercelEnvNames: names })
  const report = {
    schema: 'vk-preflight/1', generated_at: new Date().toISOString(), phase,
    target: { env: t.env, ref: t.ref, db: maskUrl(t.url) },
    evidence_class: t.env === 'production' ? 'ALT-RO-PREFLIGHT' : parity ? 'ALT-DOCKER-PARITY' : 'LOCAL-DOCKER',
    hosted_gate: 'NOT_SATISFIED',   // ez a jelentés soha nem helyettesíti automatikusan a hosztolt tesztkaput
    state: r.state, result: r.result, checks: r.checks,
  }
  const out = JSON.stringify(report, null, 2)
  if (arg('out')) writeFileSync(arg('out'), out + '\n', { mode: 0o600 })
  for (const c of r.checks) console.log(`${c.status.padEnd(6)} ${c.id} – ${c.detail}`)
  console.log(`EREDMÉNY: ${r.result} · állapot: ${r.state} · cél: ${t.env}/${t.ref} · ${report.evidence_class} (hosztolt kapu: NOT_SATISFIED)`)
  process.exit(r.result === 'PASS' ? 0 : r.result === 'PASS_WITH_MANUAL' ? 3 : 1)
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) cli().catch(e => { console.error(`HIBA: ${e.code ?? ''} ${e.message.replace(/postgres(ql)?:\/\/\S+/g, '***')}`); process.exit(1) })
