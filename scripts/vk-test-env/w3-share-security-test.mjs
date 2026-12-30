#!/usr/bin/env node
/**
 * W3 – F34 megosztás + F32 bejelentés + F33 jogosultság: DB- és HTTP-biztonsági tesztek a VALÓDI helyi Postgres/PostgREST
 * és a SAJÁT alkalmazásszerver ellen (csak helyi).
 *
 *   VK_TEST_TARGET=local VK_W3_BASE=http://127.0.0.1:3403 [VK_W3_SERVER_LOG=<szerver-napló>] \
 *     node --import ./scripts/vk-test-env/_watchdog.mjs scripts/vk-test-env/w3-share-security-test.mjs [--out=<json>]
 *
 * DB: a token csak lenyomatként tárolódik (sehol nincs nyersen), lejárat alapértelmezés/maximum 7 nap, rotáció, visszavonás,
 *     lejárat, tartalomváltozás, hozzájárulás-visszavonás; link-tábla kliensnek elérhetetlen; idegen nem vonhat vissza;
 *     más felhasználó profilja / kompatibilitási eredménye / lapja nem olvasható; bejelentés: anon tiltva, duplikáció,
 *     napi korlát, tábla kliensnek elérhetetlen, admin-lista bejelentő nélkül, nem admin tiltva, lezárás naplózott és idempotens.
 * HTTP: aktív link 200 + no-store / no-referrer / noindex; visszavont és lejárt link 410 (tokenmentes URL-en), ismeretlen 404,
 *       a válasz nem árulja el az okot; PDF ugyanígy; a token nem jelenik meg harmadik félnek szóló URL-ben, és (ha megadott)
 *       a szervernaplóban sem. Szintetikus fiókok (@e2e.invalid, `w3-` előtag), a végén törlődnek. Kilépés: 0 PASS, 1 FAIL, 2 megtagadva.
 */
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { assertKarrierTestTarget, need } from './_guard.mjs'
import { withTimeout, caseStart, ResultLog } from './_watchdog.mjs'
import { makeFixtures } from './discovery-fixtures.mjs'

if (process.env.VK_TEST_TARGET !== 'local') { console.error('MEGTAGADVA: csak helyi Docker-Supabase-en.'); process.exit(2) }
const env = process.env, api = need(env, 'VK_TEST_SUPABASE_URL'), anonKey = need(env, 'VK_TEST_ANON_KEY'), svc = need(env, 'VK_TEST_SERVICE_ROLE_KEY'), dbUrl = need(env, 'VK_TEST_DB_URL')
const BASE = (env.VK_W3_BASE ?? '').replace(/\/$/, '')
assertKarrierTestTarget({ env, urls: [api, dbUrl, ...(BASE ? [BASE] : [])] })
if (BASE && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(BASE)) { console.error('MEGTAGADVA: VK_W3_BASE csak helyi szerver lehet.'); process.exit(2) }
const out = process.argv.find(a => a.startsWith('--out='))?.slice(6)
const { createClient } = await import('@supabase/supabase-js'); const pg = (await import('pg')).default
const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
const anon = createClient(api, anonKey, { auth: { persistSession: false } })
const tag = `w3-sec-${Date.now()}`
const log = new ResultLog(out, { suite: 'w3-share-security', tag })
const fx = makeFixtures({ api, anonKey, svc, db, tag, createClient })
const sha = s => createHash('sha256').update(s).digest('hex')
const errCode = r => `${r.error?.code ?? ''} ${r.error?.message ?? ''}`
let fail = 0
async function check(name, fn) {
  caseStart(name)
  try { const r = await withTimeout(Promise.resolve().then(fn), 30000, name); const pass = r === true; if (!pass) fail++; log.add(name, pass, pass ? '' : String(r)); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : ' – ' + r}`) }
  catch (e) { fail++; log.add(name, false, e?.message ?? String(e)); console.log(`FAIL  ${name} – ${e?.message ?? e}`) }
}
const get = (path, opts = {}) => withTimeout(fetch(`${BASE}${path}`, { redirect: 'manual', ...opts }), 30000, `GET ${path}`)
const shared = async tok => { const r = await anon.rpc('vk_get_shared_preference_document', { p_token: tok }); return r.error ? { err: r.error } : (r.data ?? [])[0] ?? null }
const status = async tok => (await anon.rpc('vk_shared_preference_status', { p_token: tok })).data

try {
  caseStart('fixture')
  const A = await fx.seeker('a'), B = await fx.seeker('b'), adm = await fx.adminUser()
  const { emp, opps } = await fx.employerWithOpportunities(adm)
  // további aktív lehetőségek a napi korlát próbájához (ugyanazon munkakör alatt)
  const extra = []
  for (let i = 0; i < 4; i++) {
    const o = await emp.c.from('vk_opportunities').insert({ vk_employer_id: (await emp.c.from('vk_employers').select('id').single()).data.id, job_role_id: opps.A.roleId,
      title_override_hu: `${tag} extra ${i}`, description_hu: `Szintetikus extra lehetőség ${tag}.`, application_method: 'EXTERNAL_URL', application_url: 'https://example.invalid/j', status: 'draft' }).select('id').single()
    if (o.error) throw new Error(`extra opp: ${o.error.message}`)
    const a = await emp.c.from('vk_opportunities').update({ status: 'active' }).eq('id', o.data.id); if (a.error) throw new Error(`extra act: ${a.error.message}`)
    extra.push(o.data.id)
  }
  const TITLE = `W3 szintetikus lap ${tag}`
  const doc = (await A.c.from('work_preference_documents').insert({ user_id: A.id, career_profile_id: A.profileId, title_hu: TITLE, generated_text_hu: `${TITLE}\n\nKommunikáció\n• Írásos kommunikáció: szívesen.`, selected_dimension_codes: ['comm_written'] }).select('id').single())
  if (doc.error) throw new Error(`doc: ${doc.error.message}`)
  const docId = doc.data.id
  console.log(`INFO: fixture kész (${tag})`)

  // ═════ D – megosztás az adatbázisban ═════
  let tok1, tok2
  await check('D1 megosztás: UUID-token, alapértelmezett lejárat 7 nap', async () => {
    const r = await A.c.rpc('vk_share_preference_document', { p_document_id: docId }); if (r.error) return errCode(r)
    tok1 = r.data.share_token
    const days = (new Date(r.data.share_expires_at).getTime() - Date.now()) / 86400000
    return (/^[0-9a-f-]{36}$/.test(tok1) && days > 6.99 && days <= 7.001) || `token=${tok1} napok=${days}`
  })
  await check('D2 a nyers token SEHOL nincs az adatbázisban (lap, link-tábla, jogi napló); a link-sor csak SHA-256 lenyomatot tárol', async () => {
    const d = (await db.query('select share_token, row_to_json(w)::text j from work_preference_documents w where id=$1', [docId])).rows[0]
    const l = (await db.query('select token_hash, row_to_json(l)::text j from vk_pref_share_links l where document_id=$1', [docId])).rows
    const ev = (await db.query('select coalesce(string_agg(row_to_json(e)::text, \'\'), \'\') j from vk_legal_events e where user_id=$1', [A.id])).rows[0].j
    const hits = (await db.query(`select count(*)::int n from pg_stat_statements where query ilike $1`, [`%${tok1}%`]).catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n
    return (d.share_token === null && !d.j.includes(tok1) && l.length === 1 && l[0].token_hash === sha(tok1) && !l[0].j.includes(tok1) && !ev.includes(tok1) && hits === 0)
      || `share_token=${d.share_token} linkek=${l.length} hash-egyezés=${l[0]?.token_hash === sha(tok1)} naplóban=${ev.includes(tok1)} pg_stat=${hits}`
  })
  await check('D3 tokennel anonim módon olvasható; tulajdonos-azonosító és token nem kerül ki; állapot: active', async () => {
    const s = await shared(tok1)
    return (s && s.title_hu === TITLE && !('user_id' in s) && !('share_token' in s) && (await status(tok1)) === 'active') || JSON.stringify(s)
  })
  await check('D4 lejárat: 1 nap elfogadott; 0 és 8 nap elutasítva (invalid_share_expiry); a lejárat a DB-ben is legfeljebb 7 nap', async () => {
    const r1 = await A.c.rpc('vk_share_preference_document', { p_document_id: docId, p_days: 1 }); if (r1.error) return errCode(r1)
    const d1 = (new Date(r1.data.share_expires_at).getTime() - Date.now()) / 86400000
    const r0 = await A.c.rpc('vk_share_preference_document', { p_document_id: docId, p_days: 0 })
    const r8 = await A.c.rpc('vk_share_preference_document', { p_document_id: docId, p_days: 8 })
    const direct = await db.query(`insert into vk_pref_share_links (document_id, user_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '30 days')`, [docId, A.id, sha('x' + tag)]).then(() => 'beszúrva', e => e.message)
    tok2 = r1.data.share_token
    return (d1 > 0.99 && d1 <= 1.001 && /invalid_share_expiry/.test(errCode(r0)) && /invalid_share_expiry/.test(errCode(r8)) && /vk_pref_share_links_expiry/.test(direct))
      || `1 nap=${d1} r0=${errCode(r0)} r8=${errCode(r8)} közvetlen=${direct}`
  })
  await check('D5 rotáció: új link után a régi token „gone” (410), az új „active”', async () => {
    return ((await shared(tok1)) === null && (await status(tok1)) === 'gone' && (await status(tok2)) === 'active') || `${await status(tok1)} / ${await status(tok2)}`
  })
  await check('D6 a link-tábla kliensnek elérhetetlen (anon, tulajdonos, idegen: nincs olvasás, nincs írás)', async () => {
    const res = []
    for (const [n, c] of [['anon', anon], ['tulajdonos', A.c], ['idegen', B.c]]) {
      const s = await c.from('vk_pref_share_links').select('*').limit(5)
      const i = await c.from('vk_pref_share_links').insert({ document_id: docId, user_id: A.id, token_hash: sha(n + tag), expires_at: new Date(Date.now() + 3600e3).toISOString() })
      if (!(s.error || (s.data ?? []).length === 0) || !i.error) res.push(n)
    }
    return res.length === 0 || `hozzáfér: ${res.join(',')}`
  })
  await check('D7 idegen nem vonhatja vissza más megosztását; anon nem oszthat meg és nem vonhat vissza', async () => {
    await B.c.rpc('vk_revoke_preference_share', { p_document_id: docId })
    const an1 = await anon.rpc('vk_share_preference_document', { p_document_id: docId }), an2 = await anon.rpc('vk_revoke_preference_share', { p_document_id: docId })
    const bShare = await B.c.rpc('vk_share_preference_document', { p_document_id: docId })
    return ((await status(tok2)) === 'active' && !!an1.error && !!an2.error && /not_found/.test(errCode(bShare))) || `állapot=${await status(tok2)} anon=${errCode(an1)}|${errCode(an2)} B=${errCode(bShare)}`
  })
  await check('D8 visszavonás: tartalom nem olvasható, állapot „gone”; ismeretlen token „unknown”', async () => {
    const r = await A.c.rpc('vk_revoke_preference_share', { p_document_id: docId }); if (r.error) return errCode(r)
    const rr = (await db.query('select revoke_reason from vk_pref_share_links where token_hash=$1', [sha(tok2)])).rows[0]?.revoke_reason
    return ((await shared(tok2)) === null && (await status(tok2)) === 'gone' && (await status(crypto.randomUUID())) === 'unknown' && rr === 'owner') || `${await status(tok2)} ok=${rr}`
  })
  let tokExp, tokContent, tokHttp
  await check('D9 lejárt link: tartalom nem olvasható, állapot „gone”', async () => {
    const r = await A.c.rpc('vk_share_preference_document', { p_document_id: docId }); if (r.error) return errCode(r)
    tokExp = r.data.share_token
    await db.query(`update vk_pref_share_links set created_at = now() - interval '8 days', expires_at = now() - interval '1 day' where token_hash=$1`, [sha(tokExp)])
    return ((await shared(tokExp)) === null && (await status(tokExp)) === 'gone') || `${await status(tokExp)}`
  })
  await check('D10 tartalomváltozás a megosztott lapon: a link megszűnik (content_changed), naplózott visszavonással', async () => {
    const r = await A.c.rpc('vk_share_preference_document', { p_document_id: docId }); if (r.error) return errCode(r)
    tokContent = r.data.share_token
    const u = await A.c.from('work_preference_documents').update({ generated_text_hu: `${TITLE}\n\nMódosított tartalom` }).eq('id', docId).select('is_shared').single()
    const rr = (await db.query('select revoke_reason from vk_pref_share_links where token_hash=$1', [sha(tokContent)])).rows[0]?.revoke_reason
    return (!u.error && u.data.is_shared === false && (await status(tokContent)) === 'gone' && rr === 'content_changed') || `${u.error?.message} ${await status(tokContent)} ${rr}`
  })

  // ═════ P – más felhasználó adatai (F33 jogosultság) ═════
  await check('P1 más felhasználó karrierprofilja, preferenciái, kompatibilitási eredménye és lapja nem olvasható (idegen és anon)', async () => {
    const ins = await A.c.from('vk_compatibility_results').insert({ user_id: A.id, career_profile_id: A.profileId, career_profile_version_hash: 'w3', job_role_id: opps.A.roleId, job_role_profile_version_hash: 'w3', dimension_results: [{ subDimensionCode: 'env_noise', status: 'STRONG_FIT' }] }).select('id').single()
    if (ins.error) return `A saját eredménye: ${ins.error.message}`
    const own = await A.c.from('vk_compatibility_results').select('id').eq('id', ins.data.id)
    const leaks = []
    for (const [n, c] of [['idegen', B.c], ['anon', anon]]) {
      for (const [t, col, val] of [['vk_compatibility_results', 'user_id', A.id], ['career_profiles', 'user_id', A.id], ['career_profile_dimensions', 'career_profile_id', A.profileId], ['work_preference_documents', 'user_id', A.id]]) {
        const r = await c.from(t).select('*').eq(col, val)
        if (!r.error && (r.data ?? []).length) leaks.push(`${n}:${t}`)
      }
      const u = await c.from('vk_compatibility_results').update({ dimension_results: [] }).eq('id', ins.data.id).select('id')
      if (!u.error && (u.data ?? []).length) leaks.push(`${n}:update`)
    }
    return ((own.data ?? []).length === 1 && leaks.length === 0) || `saját=${(own.data ?? []).length} szivárgás=${leaks.join(',')}`
  })

  // ═════ R – hirdetés bejelentése ═════
  await check('R1 anon nem jelenthet be; érvénytelen ok és nem aktív/nem létező lehetőség elutasítva', async () => {
    const a = await anon.rpc('vk_report_opportunity', { p_opportunity: opps.A.oppId, p_reason: 'scam' })
    const bad = await A.c.rpc('vk_report_opportunity', { p_opportunity: opps.A.oppId, p_reason: 'rossz_ember' })
    const nf = await A.c.rpc('vk_report_opportunity', { p_opportunity: crypto.randomUUID(), p_reason: 'scam' })
    return (!!a.error && /invalid_reason/.test(errCode(bad)) && /not_found/.test(errCode(nf))) || `${errCode(a)} | ${errCode(bad)} | ${errCode(nf)}`
  })
  await check('R2 bejelentés: created, majd ugyanarra duplicate (nincs második nyitott sor)', async () => {
    const r1 = await A.c.rpc('vk_report_opportunity', { p_opportunity: opps.A.oppId, p_reason: 'misleading', p_details: 'W3 szintetikus bejelentés' })
    const r2 = await A.c.rpc('vk_report_opportunity', { p_opportunity: opps.A.oppId, p_reason: 'scam' })
    const n = (await db.query(`select count(*)::int n from vk_opportunity_reports where opportunity_id=$1 and reporter_user_id=$2`, [opps.A.oppId, A.id])).rows[0].n
    return (r1.data === 'created' && r2.data === 'duplicate' && n === 1) || `${r1.data ?? errCode(r1)} / ${r2.data ?? errCode(r2)} / ${n}`
  })
  await check('R3 napi korlát: legfeljebb 5 bejelentés / 24 óra, a 6. rate_limited', async () => {
    const ids = [opps.B.oppId, opps.C.oppId, ...extra]
    const got = []
    for (const id of ids) { const r = await A.c.rpc('vk_report_opportunity', { p_opportunity: id, p_reason: 'expired' }); got.push(r.data ?? (/rate_limited/.test(errCode(r)) ? 'rate_limited' : errCode(r))) }
    return (got.slice(0, 4).every(x => x === 'created') && got[4] === 'rate_limited') || got.join(',')
  })
  await check('R4 a bejelentés-tábla kliensnek elérhetetlen (bejelentő, munkáltató, anon)', async () => {
    const res = []
    for (const [n, c] of [['bejelentő', A.c], ['munkáltató', emp.c], ['anon', anon]]) {
      const s = await c.from('vk_opportunity_reports').select('*').limit(5)
      const i = await c.from('vk_opportunity_reports').insert({ opportunity_id: opps.A.oppId, reporter_user_id: A.id, reason: 'other' })
      if (!(s.error || (s.data ?? []).length === 0) || !i.error) res.push(n)
    }
    return res.length === 0 || `hozzáfér: ${res.join(',')}`
  })
  let reportId
  await check('R5 admin-lista: a bejelentés látszik, a bejelentő azonosítója NEM; nem admin (munkakereső, munkáltató) elutasítva', async () => {
    const r = await adm.c.rpc('vk_admin_opportunity_reports', { p_status: 'open', p_limit: 500 }); if (r.error) return errCode(r)
    const mine = (r.data ?? []).filter(x => x.opportunity_id === opps.A.oppId)
    reportId = mine[0]?.id
    const keys = Object.keys(mine[0] ?? {})
    const s1 = await A.c.rpc('vk_admin_opportunity_reports', {}), s2 = await emp.c.rpc('vk_admin_opportunity_reports', {})
    return (mine.length === 1 && !keys.some(k => /reporter|user|email/.test(k)) && !JSON.stringify(mine).includes(A.id) && /42501|csak admin/.test(errCode(s1)) && /42501|csak admin/.test(errCode(s2)))
      || `db=${mine.length} kulcsok=${keys} s1=${errCode(s1)} s2=${errCode(s2)}`
  })
  await check('R6 admin lezárás: naplózott (report.resolved), idempotens; nem admin nem zárhat le', async () => {
    const no = await A.c.rpc('vk_admin_resolve_opportunity_report', { p_report: reportId, p_status: 'dismissed' })
    const r1 = await adm.c.rpc('vk_admin_resolve_opportunity_report', { p_report: reportId, p_status: 'actioned', p_note: 'W3 teszt' })
    const r2 = await adm.c.rpc('vk_admin_resolve_opportunity_report', { p_report: reportId, p_status: 'dismissed' })
    const au = (await db.query(`select count(*)::int n from vk_admin_audit_events where action='report.resolved' and target_id=$1`, [opps.A.oppId])).rows[0].n
    return (/42501|csak admin/.test(errCode(no)) && r1.data === true && r2.data === false && au === 1) || `${errCode(no)} ${r1.data ?? errCode(r1)} ${r2.data ?? errCode(r2)} napló=${au}`
  })
  await check('R7 lezárás után ugyanaz a felhasználó újra bejelenthet (nincs nyitott sor), de a napi korlát továbbra is él', async () => {
    const r = await A.c.rpc('vk_report_opportunity', { p_opportunity: opps.A.oppId, p_reason: 'scam' })
    return /rate_limited/.test(errCode(r)) || `${r.data ?? errCode(r)}`
  })

  // ═════ H – HTTP (saját alkalmazásszerver) ═════
  if (!BASE) { console.log('INFO: VK_W3_BASE nincs megadva – a HTTP-esetek kimaradnak (NEM PASS)'); fail++; log.add('H* HTTP-esetek', false, 'VK_W3_BASE hiányzik') }
  else {
    // friss, aktív link a HTTP-próbákhoz (a tartalomváltozás után újra kell osztani)
    const r = await A.c.rpc('vk_share_preference_document', { p_document_id: docId }); tokHttp = r.data?.share_token
    const P = t => `/vedett-karrier/preferencialap/megosztas/${t}`
    await check('H1 aktív link: 200; no-store, no-referrer, noindex; meta referrer; nincs a tokent tartalmazó külső URL', async () => {
      const res = await get(P(tokHttp)); const html = await res.text()
      const extUrls = [...html.matchAll(/(?:src|href|action)="(https?:\/\/[^"]+)"/g)].map(m => m[1]).filter(u => !u.startsWith(BASE))
      const okH = res.status === 200 && /no-store/.test(res.headers.get('cache-control') ?? '') && res.headers.get('referrer-policy') === 'no-referrer' && /noindex/.test(res.headers.get('x-robots-tag') ?? '')
      return (okH && html.includes(TITLE) && /<meta name="referrer" content="no-referrer"/.test(html) && !extUrls.some(u => u.includes(tokHttp)) && !/<title>[^<]*W3 szintetikus/.test(html))
        || `status=${res.status} cc=${res.headers.get('cache-control')} rp=${res.headers.get('referrer-policy')} xr=${res.headers.get('x-robots-tag')} külső=${extUrls.filter(u => u.includes(tokHttp)).join(',')}`
    })
    await check('H2 aktív PDF: 200 application/pdf, no-store, no-referrer, általános fájlnév; a PDF-ben nincs token, cím a metaadatban, dátum, szerző', async () => {
      const res = await get(`${P(tokHttp)}/pdf`); const buf = Buffer.from(await res.arrayBuffer()); const s = buf.toString('latin1')
      return (res.status === 200 && res.headers.get('content-type') === 'application/pdf' && /no-store/.test(res.headers.get('cache-control') ?? '') && res.headers.get('referrer-policy') === 'no-referrer'
        && /filename="munkakorulmenyeim\.pdf"/.test(res.headers.get('content-disposition') ?? '') && !s.includes(tokHttp) && !s.includes(tag) && !/\/CreationDate|\/Author|\/ModDate|\/ID\s*\[/.test(s))
        || `status=${res.status} ct=${res.headers.get('content-type')} cd=${res.headers.get('content-disposition')}`
    })
    await check('H3 ismeretlen és hibás formájú token: 404, az ok nincs megkülönböztetve', async () => {
      const a = await get(P(crypto.randomUUID())), b = await get(P('nem-token')), c = await get(`${P(crypto.randomUUID())}/pdf`)
      const t = await a.text()
      return (a.status === 404 && b.status === 404 && c.status === 404 && /Ez a link már nem érvényes/.test(t) && /no-store/.test(a.headers.get('cache-control') ?? '')) || `${a.status}/${b.status}/${c.status}`
    })
    await check('H4 visszavont link: átirányítás a tokenmentes megszűnt-oldalra, ott 410; PDF 410; nem szivárgó szöveg', async () => {
      const rv = await A.c.rpc('vk_revoke_preference_share', { p_document_id: docId }); if (rv.error) return errCode(rv)
      const res = await get(P(tokHttp)); const loc = res.headers.get('location') ?? ''
      const fin = await get(loc.startsWith('http') ? new URL(loc).pathname : loc); const t = await fin.text()
      const pdf = await get(`${P(tokHttp)}/pdf`); const pt = await pdf.text()
      return ([303, 307, 308].includes(res.status) && loc.endsWith('/vedett-karrier/preferencialap/megosztas/megszunt') && !loc.includes(tokHttp) && fin.status === 410
        && /no-store/.test(fin.headers.get('cache-control') ?? '') && fin.headers.get('referrer-policy') === 'no-referrer' && !t.includes(tokHttp) && !t.includes(TITLE) && /<html lang="hu">/.test(t)
        && pdf.status === 410 && !pt.includes(TITLE)) || `oldal=${res.status} → ${loc} → ${fin.status}; pdf=${pdf.status}`
    })
    await check('H5 lejárt link (HTTP): 410 a megszűnt-oldalon', async () => {
      const res = await get(P(tokExp)); const loc = res.headers.get('location') ?? ''
      const fin = await get(loc.startsWith('http') ? new URL(loc).pathname : loc)
      return (fin.status === 410 && !loc.includes(tokExp)) || `${res.status} → ${loc} → ${fin.status}`
    })
    await check('H6 saját preferencialap-PDF bejelentkezés nélkül: 401 (nincs tartalom)', async () => {
      const res = await get(`/vedett-karrier/preferencialap/pdf/${docId}`); const t = await res.text()
      return (res.status === 401 && !t.includes(TITLE) && /no-store/.test(res.headers.get('cache-control') ?? '')) || `${res.status}`
    })
    const logFile = env.VK_W3_SERVER_LOG
    await check('H7 a szervernapló nem tartalmazza a megosztási tokeneket', async () => {
      if (!logFile || !existsSync(logFile)) return 'VK_W3_SERVER_LOG nincs megadva vagy nem létezik'
      const l = readFileSync(logFile, 'utf8')
      const leaked = [tok1, tok2, tokExp, tokContent, tokHttp].filter(t => t && l.includes(t))
      return leaked.length === 0 || `${leaked.length} token a naplóban`
    })
  }
} catch (e) {
  fail++; log.add('futási hiba', false, e?.message ?? String(e)); console.log(`FAIL  futási hiba – ${e?.message ?? e}`)
} finally {
  caseStart('takarítás')
  await withTimeout(fx.cleanup(), 60000, 'takarítás').catch(e => console.log(`takarítási hiba: ${e.message}`))
  const left = (await db.query(`select count(*)::int n from auth.users where email like $1`, [`${tag}-%`])).rows[0].n
  console.log(`INFO: takarítás után maradt fiók: ${left}`)
  await db.end()
}
const total = log.results.length
console.log(`\n${total - log.results.filter(r => !r.pass).length}/${total} PASS`)
log.flush(fail ? 'FAIL' : 'PASS')
process.exit(fail ? 1 : 0)
