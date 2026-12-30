#!/usr/bin/env node
/**
 * W4 / F42 – HELYI terheléses teszt (NEM production-ekvivalens; új függőség nélkül: fetch + konkurens worker-ciklusok).
 *   VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3404 VK_TEST_SUPABASE_URL=… VK_TEST_ANON_KEY=… VK_TEST_SERVICE_ROLE_KEY=… VK_TEST_DB_URL=… \
 *     node --import ./scripts/vk-test-env/_watchdog.mjs scripts/vk-test-env/w4-load-test.mjs [--levels=10,25,50,100] [--seconds=20] [--think=200] [--out=<json>]
 *
 * Virtuális felhasználók (VU) zárt ciklusban, vegyes forgalommal:
 *   - 50% nyilvános böngészés (Védett Karrier főoldal, lehetőséglista, lehetőség részletei, munkakörcsaládok, belépési oldal),
 *   - 30% bejelentkezett álláskereső olvasás (munkaprofil, preferencialap, lehetőséglista – süti alapú munkamenet),
 *   - 20% munkáltatói írás (saját piszkozat lehetőség módosítása a Supabase REST-en, RLS alatt) + a munkáltatói kezdőlap olvasása.
 * Két IP-profil szintenként: „egy-ip” (minden VU ugyanarról a címről – pl. egy irodai NAT; a rate limit itt érvényesül leginkább)
 * és „vu-ip” (minden VU saját X-Forwarded-For címmel – különálló felhasználók). A rate limitet NEM lazítjuk: a szerver
 * RATE_LIMIT_ENV=development mellett is ugyanazokat a limiteket alkalmazza (memóriás tárolóval); a 429-et külön számoljuk.
 * Mért: p50/p95/p99/max (ms), kérésszám, átviteli sebesség, hibaarány (5xx + hálózati hiba + váratlan 4xx), 429-arány külön,
 * útvonal-csoportonként is. Szintetikus fiókok (w4load-*), a végén törlődnek.
 * Kilépés: 0 kész (küszöbökön nem bukik – a jelentés értékel), 1 futási hiba, 2 megtagadva.
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { setup, connect } from './_w4-common.mjs'
import { withTimeout } from './_watchdog.mjs'
const cfg = setup()
const arg = (k, d) => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d
const LEVELS = String(arg('levels', '10,25,50,100')).split(',').map(Number)
const SECONDS = Number(arg('seconds', 20)), THINK = Number(arg('think', 200))
const PROFILES = String(arg('profiles', 'egy-ip,vu-ip')).split(',')
const out = arg('out', 'e2e-results/w4/load-test.json')
const W = await connect(cfg, 'w4load')
const A = cfg.app
const pct = (s, p) => s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : null

const cookieHeader = s => `sb-${new URL(cfg.api).hostname.split('.')[0]}-auth-token=base64-${Buffer.from(JSON.stringify(s)).toString('base64url')}`
let result = null
try {
  const adm = await W.mkAdmin('admin')
  const emp = await W.mkEmployer(adm, 'munkaltato', { activeRole: true })
  const seeker = await W.mkUser('allaskereso')
  // valódi álláskeresői olvasás: a szintetikus fiók a felületi úton is elérhető jogi eseményeket rögzíti (saját RPC, nem DB-kerülő)
  for (const e of ['terms_accepted', 'privacy_acknowledged', 'age_18_confirmed', 'personalization_consent_given']) {
    const r = await seeker.c.rpc('vk_record_legal_event', { p_event_type: e }); if (r.error) throw new Error(`hozzájárulás (${e}): ${r.error.message}`)
  }
  const pubOpp = (await W.db.query(`insert into vk_opportunities (vk_employer_id, job_role_id, status, title_override_hu, description_hu, application_method, application_email) values ($1,$2,'active','W4 terhelési szintetikus lehetőség','Szintetikus leírás a terheléses teszthez.','EMAIL',$3) returning id`, [emp.empId, emp.roleId, emp.email])).rows[0].id
  const draftOpp = (await W.db.query(`insert into vk_opportunities (vk_employer_id, job_role_id, status, title_override_hu, description_hu, application_method, application_email) values ($1,$2,'draft','W4 terhelési piszkozat','Szintetikus piszkozat írási terheléshez.','EMAIL',$3) returning id`, [emp.empId, emp.roleId, emp.email])).rows[0].id
  const seekerCookie = cookieHeader(seeker.session), empCookie = cookieHeader(emp.session)

  const PUBLIC = ['/vedett-karrier', '/vedett-karrier/lehetosegek', `/vedett-karrier/lehetosegek/${pubOpp}`, '/vedett-karrier/munkakorcsaladok', '/belepes']
  const SEEKER = ['/vedett-karrier/munkaprofil', '/vedett-karrier/preferencialap', '/vedett-karrier/lehetosegek']
  const RL = { '/belepes': 'login-page 20/perc/IP' }

  async function hit(group, url, init, ipHeader) {
    const t0 = performance.now()
    try {
      const r = await fetch(url, { ...init, headers: { ...(init?.headers ?? {}), ...(ipHeader ? { 'x-forwarded-for': ipHeader } : {}) }, redirect: 'follow', signal: AbortSignal.timeout(30000) })
      await r.arrayBuffer()
      return { group, path: new URL(url).pathname.replace(/[0-9a-f-]{36}/g, ':id'), ms: performance.now() - t0, status: r.status, final: new URL(r.url).pathname }
    } catch (e) { return { group, path: new URL(url).pathname, ms: performance.now() - t0, status: 0, err: e.name } }
  }

  async function runLevel(vus, profile, levelIdx) {
    const samples = []; const deadline = Date.now() + SECONDS * 1000
    let writeSeq = 0
    const vu = async i => {
      // egy-ip: szintenként egy közös cím (a szintek nem „öröklik” egymás limitjét); vu-ip: VU-nként saját cím
      const ip = profile === 'egy-ip' ? `10.42.${levelIdx}.1` : `10.${43 + levelIdx}.${Math.floor(i / 250)}.${(i % 250) + 1}`
      let n = 0
      while (Date.now() < deadline) {
        const roll = (i * 7 + n++) % 10
        if (roll < 5) samples.push(await hit('nyilvános', A + PUBLIC[(i + n) % PUBLIC.length], {}, ip))
        else if (roll < 8) samples.push(await hit('álláskereső', A + SEEKER[(i + n) % SEEKER.length], { headers: { cookie: seekerCookie } }, ip))
        else if (roll === 8) {
          const body = JSON.stringify({ requirements_hu: `W4 terhelési írás #${++writeSeq} (VU ${i})` })
          samples.push(await hit('munkáltató-írás', `${cfg.api}/rest/v1/vk_opportunities?id=eq.${draftOpp}`, { method: 'PATCH', body,
            headers: { apikey: cfg.anonKey, authorization: `Bearer ${emp.session.access_token}`, 'content-type': 'application/json', prefer: 'return=minimal' } }, null))
        } else samples.push(await hit('munkáltató-olvasás', `${A}/vedett-karrier/munkaltato`, { headers: { cookie: empCookie } }, ip))
        if (THINK) await new Promise(r => setTimeout(r, THINK * (0.5 + ((i + n) % 10) / 10)))
      }
    }
    const t0 = Date.now()
    await withTimeout(Promise.all(Array.from({ length: vus }, (_, i) => vu(i))), (SECONDS + 60) * 1000, `szint ${vus} VU`)
    const dur = (Date.now() - t0) / 1000
    const summarize = list => {
      const ms = list.map(s => s.ms).sort((a, b) => a - b)
      const r429 = list.filter(s => s.status === 429).length
      const errors = list.filter(s => s.status === 0 || s.status >= 500 || (s.status >= 400 && s.status !== 429)).length
      return { requests: list.length, p50_ms: Math.round(pct(ms, 50)), p95_ms: Math.round(pct(ms, 95)), p99_ms: Math.round(pct(ms, 99)), max_ms: Math.round(ms.at(-1) ?? 0),
        error_rate: +(errors / Math.max(1, list.length)).toFixed(4), rate_429: +(r429 / Math.max(1, list.length)).toFixed(4), count_429: r429, errors }
    }
    const byGroup = {}; for (const g of new Set(samples.map(s => s.group))) byGroup[g] = summarize(samples.filter(s => s.group === g))
    const byPath = {}; for (const pth of new Set(samples.map(s => s.path))) { const l = samples.filter(s => s.path === pth); byPath[pth] = { requests: l.length, count_429: l.filter(s => s.status === 429).length, p95_ms: Math.round(pct(l.map(s => s.ms).sort((a, b) => a - b), 95)) } }
    const redirectedSeeker = samples.filter(s => s.group === 'álláskereső' && s.status === 200 && /belepes/.test(s.final ?? '')).length
    const seekerFinal = {}; for (const s of samples.filter(x => x.group === 'álláskereső')) seekerFinal[s.final ?? '?'] = (seekerFinal[s.final ?? '?'] ?? 0) + 1
    const statuses = {}; for (const s of samples) statuses[s.status] = (statuses[s.status] ?? 0) + 1
    return { vus, profile, seconds: +dur.toFixed(1), throughput_rps: +(samples.length / dur).toFixed(1), ...summarize(samples), statuses, by_group: byGroup, by_path: byPath, seeker_redirected_to_login: redirectedSeeker, seeker_final_paths: seekerFinal }
  }

  // bemelegítés (a hidegindítás ne torzítsa az első szintet)
  for (const pth of [...PUBLIC, ...SEEKER]) await hit('bemelegítés', A + pth, { headers: { cookie: seekerCookie } }, '10.99.0.1')

  const levels = []
  for (const profile of PROFILES) for (const [li, v] of LEVELS.entries()) {
    const r = await runLevel(v, profile, li + (profile === 'egy-ip' ? 0 : 10))
    levels.push(r)
    console.log(`[${profile}] ${String(v).padStart(3)} VU · ${r.requests} kérés · ${r.throughput_rps} kérés/s · p50 ${r.p50_ms} · p95 ${r.p95_ms} · p99 ${r.p99_ms} ms · hiba ${(r.error_rate * 100).toFixed(2)}% · 429 ${(r.rate_429 * 100).toFixed(2)}%`)
  }
  const writes = (await W.db.query(`select requirements_hu from vk_opportunities where id=$1`, [draftOpp])).rows[0].requirements_hu
  result = {
    suite: 'W4 F42 helyi terheléses teszt', note: 'HELYI mérés: saját next start + helyi Docker-Supabase egy gépen. NEM production-ekvivalens, nem kapacitásgarancia.',
    generated_at: new Date().toISOString(), app: A, rate_limit_env: process.env.RATE_LIMIT_ENV_OF_SERVER ?? 'development (a szerver indítási környezete)',
    params: { levels: LEVELS, seconds_per_level: SECONDS, think_ms: THINK, profiles: PROFILES, mix: { 'nyilvános': 0.5, 'álláskereső': 0.3, 'munkáltató-írás': 0.1, 'munkáltató-olvasás': 0.1 } },
    rate_limited_paths_in_mix: RL, last_write_persisted: writes, levels,
  }
} finally { await W.cleanup() }
mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(result, null, 2))
console.log(`eredmény: ${out}`)
process.exit(result ? 0 : 1)
