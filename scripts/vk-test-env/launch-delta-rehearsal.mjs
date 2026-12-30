#!/usr/bin/env node
/**
 * Védett Karrier 1.0 – a nyilvános indulás DB-deltájának próbafuttatása (F45) a helyi Docker-Supabase-en.
 *
 * Előfeltétel: az adatbázis PONTOSAN a production A szakasz állapotán áll (run-local-docker.sh: alap + VK + hotfix +
 * F1 + F2 + F4 + F5, a delta előtt). A TÉNYLEGES generált fájlt futtatja (supabase/deploy/vk_launch_delta_single_tx.sql),
 * a záró COMMIT helyett ROLLBACK-kel: minden migráció, az elő- és utóellenőrzés lefut, az adatbázis érintetlen marad.
 * Negatív próbák: (1) hibainjektálás a COMMIT előtt → teljes visszagörgetés; (2) részben telepített delta → precheck STOP;
 * (3) nyitott funkciókapcsoló → precheck STOP. Statikus additivitás-elemzés: a régi (production) kód kompatibilitásához.
 * Bizonyítékkategória: ALT-DOCKER-PARITY (helyi; NEM hosztolt, NEM production).
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { assertKarrierTestTarget, need, main } from './_guard.mjs'

const TX = 'supabase/deploy/vk_launch_delta_single_tx.sql'

/** COMMIT → ROLLBACK (opcionális injektálással), a psql-direktívák nélkül. */
export function rehearsalSql(tx, { inject = '', before = '' } = {}) {
  const lines = tx.replace(/\r\n/g, '\n').split('\n').filter(l => !l.startsWith('\\'))
  const b = lines.indexOf('BEGIN;'), c = lines.lastIndexOf('COMMIT;')
  if (b < 0 || c < b || lines.filter(l => l === 'BEGIN;').length !== 1 || lines.filter(l => l === 'COMMIT;').length !== 1)
    throw new Error('a delta-fájl szerkezete nem a várt (egy BEGIN; / egy COMMIT;)')
  return [...lines.slice(0, b + 1), before, ...lines.slice(b + 1, c), inject, 'ROLLBACK;'].join('\n')
}

/**
 * Statikus additivitás-elemzés: olyan utasítások, amelyek a régi kódot megtörhetik. Nem tilt automatikusan: minden találat
 * kézi indoklást igényel (PRODUCTION_ROLLBACK_PLAN.md). Megjegyzések és $$-törzsek nélkül vizsgál.
 */
export function additivityFindings(sql) {
  const src = sql.replace(/--[^\n]*/g, '').replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, '$$$$')
  const rules = [
    ['DROP_TABLE', /\bDROP\s+TABLE\b/gi], ['DROP_COLUMN', /\bDROP\s+COLUMN\b/gi], ['RENAME', /\bRENAME\s+(?:COLUMN\s+|TO\b)/gi],
    ['ALTER_TYPE', /\bALTER\s+COLUMN\s+\w+\s+(?:SET\s+DATA\s+)?TYPE\b/gi], ['SET_NOT_NULL', /\bSET\s+NOT\s+NULL\b/gi],
    ['DROP_FUNCTION', /\bDROP\s+FUNCTION\b/gi], ['DROP_VIEW', /\bDROP\s+VIEW\b/gi], ['DROP_POLICY', /\bDROP\s+POLICY\b/gi],
    ['REVOKE', /\bREVOKE\b/gi], ['TRUNCATE_DATA', /^\s*TRUNCATE\b/gim], ['DELETE_DATA', /^\s*DELETE\s+FROM\b/gim],
  ]
  const out = []
  for (const [code, re] of rules) { const n = (src.match(re) ?? []).length; if (n) out.push({ code, count: n }) }
  return out
}

/**
 * Visszafelé-kompatibilitás a régi (production) kóddal – szigorú statikus kapu:
 *  • minden eldobott RLS-szabályt a delta ugyanazon a táblán ugyanazzal a névvel újra létrehoz;
 *  • REVOKE csak a delta által létrehozott objektumot érinthet (a dinamikus TRUNCATE-visszavonás kivétel: a production kód
 *    nem ad ki TRUNCATE-et – ezt a rollback-terv igazolja);
 *  • nincs DROP TABLE/COLUMN/VIEW/FUNCTION, RENAME, típusváltás, SET NOT NULL, adat-törlés.
 */
export function compatibilityViolations(sql) {
  // megjegyzések és $tag$…$tag$ törzsek (függvények, DO-blokkok) nélkül: csak a telepítéskor közvetlenül futó utasítások
  const src = sql.replace(/--[^\n]*/g, '').replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, "''")
  const out = []
  const norm = n => n.replace(/^"|"$/g, '').toLowerCase(), tbl = t => t.split('.').pop().toLowerCase()
  const created = new Set([...src.matchAll(/CREATE\s+POLICY\s+("[^"]+"|\w+)\s+ON\s+([\w.]+)/gi)].map(m => `${norm(m[1])}@${tbl(m[2])}`))
  for (const m of src.matchAll(/DROP\s+POLICY\s+(?:IF\s+EXISTS\s+)?("[^"]+"|\w+)\s+ON\s+([\w.]+)/gi))
    if (!created.has(`${norm(m[1])}@${tbl(m[2])}`)) out.push(`DROP POLICY újralétrehozás nélkül: ${norm(m[1])} ON ${tbl(m[2])}`)
  const objs = new Set([...src.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|VIEW|TABLE(?:\s+IF\s+NOT\s+EXISTS)?)\s+public\.(\w+)/gi)].map(m => m[1].toLowerCase()))
  for (const m of src.matchAll(/^\s*REVOKE\s+[A-Z, ]+?\s+ON\s+(?:FUNCTION\s+)?([^;]+?)\s+FROM\b/gim))
    for (const t of m[1].matchAll(/public\.(\w+)/gi)) if (!objs.has(t[1].toLowerCase())) out.push(`REVOKE meglévő objektumon: ${t[1]}`)
  // DROP FUNCTION csak akkor, ha ugyanazon a néven újra létrejön, és a régi (nevesített) hívás továbbra is feloldható:
  // az új paraméterlista a régi argumentumszámig egyezik típusban, a többlet paraméterek mind DEFAULT-osak
  const fnDefs = [...sql.replace(/--[^\n]*/g, '').matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.(\w+)\s*\(([^)]*)\)/gi)].map(m => ({ name: m[1].toLowerCase(), params: m[2].trim() ? m[2].split(',').map(x => x.trim()) : [] }))
  const typeOf = p => p.replace(/\bDEFAULT\b.*$/i, '').replace(/=.*$/, '').trim().split(/\s+/).slice(-1)[0].toLowerCase()
  for (const m of src.matchAll(/DROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?public\.(\w+)\s*\(([^)]*)\)/gi)) {
    const name = m[1].toLowerCase(), old = m[2].trim() ? m[2].split(',').map(x => x.trim().toLowerCase()) : []
    const okRe = fnDefs.some(d => d.name === name && d.params.length >= old.length && old.every((t, i) => typeOf(d.params[i]) === t.split(/\s+/).slice(-1)[0])
      && d.params.slice(old.length).every(p => /\bDEFAULT\b|=/i.test(p)))
    if (!okRe) out.push(`DROP FUNCTION kompatibilis újralétrehozás nélkül: ${name}(${old.join(', ')})`)
  }
  for (const [code, re] of [['DROP TABLE', /\bDROP\s+TABLE\b/i], ['DROP COLUMN', /\bDROP\s+COLUMN\b/i], ['DROP VIEW', /\bDROP\s+VIEW\b/i], ['RENAME', /\bRENAME\s+(?:COLUMN\s+|TO\b)/i], ['típusváltás', /\bALTER\s+COLUMN\s+\w+\s+(?:SET\s+DATA\s+)?TYPE\b/i],
    ['SET NOT NULL', /\bSET\s+NOT\s+NULL\b/i], ['adat-törlés', /^\s*(?:TRUNCATE|DELETE\s+FROM)\b/im]]) if (re.test(src)) out.push(code)
  return out
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(async () => {
  if (process.env.VK_TEST_TARGET !== 'local') throw new Error('Csak helyi Docker-Supabase-en (VK_TEST_TARGET=local).')
  const dbUrl = need(process.env, 'VK_TEST_DB_URL'); assertKarrierTestTarget({ env: process.env, urls: [dbUrl] })
  const pg = (await import('pg')).default
  const tx = readFileSync(TX, 'utf8')
  let fail = 0
  const ok = (c, n, why = '') => { console.log(`${c ? 'PASS' : 'FAIL'}: ${n}${c ? '' : ' – ' + why}`); if (!c) fail++ }
  const { build } = await import('../vk-release/build-launch-delta-tx.mjs')
  ok(build() === tx.replace(/\r\n/g, '\n'), 'a delta-fájl naprakész (a generátor kimenetével bájtazonos)')
  const versions = [...tx.matchAll(/^\s+\('(\d{14})', '(vedett_karrier_[a-z0-9_]+)'\)[,;]$/gm)].map(m => m[1])
  const c = new pg.Client({ connectionString: dbUrl }); await c.connect()
  const state = async () => (await c.query(`select count(*)::int n from supabase_migrations.schema_migrations where version = any($1)`, [versions])).rows[0].n
  try {
    ok(versions.length > 0 && await state() === 0, `kiinduló állapot: A szakasz, a delta (${versions.length} verzió) még nincs telepítve`)
    const pre = (await c.query(`select count(*)::int n from public.vk_settings where enabled`)).rows[0].n
    ok(pre === 0, 'kiinduló állapot: minden funkciókapcsoló zárva')
    // 1) a tényleges delta ROLLBACK-kel
    let err = null; try { await c.query(rehearsalSql(tx)) } catch (e) { err = e; await c.query('ROLLBACK').catch(() => {}) }
    ok(!err, 'a teljes delta + beépített elő- és utóellenőrzés hibátlanul lefut (ROLLBACK-kel)', err?.message)
    ok(await state() === 0, 'a próbafuttatás után az adatbázis érintetlen (napló változatlan)')
    // 2) hibainjektálás
    err = null; try { await c.query(rehearsalSql(tx, { inject: `DO $x$ BEGIN RAISE EXCEPTION 'vk-injektalt-hiba'; END $x$;` })) } catch (e) { err = e; await c.query('ROLLBACK').catch(() => {}) }
    ok(/vk-injektalt-hiba/.test(err?.message ?? ''), 'hibainjektálás a COMMIT előtt → a teljes tranzakció visszagörget')
    ok(await state() === 0, 'hibainjektálás után sincs részleges állapot')
    // 3) részben telepített delta → STOP
    err = null; try { await c.query(rehearsalSql(tx, { before: `INSERT INTO supabase_migrations.schema_migrations(version, name) VALUES ('${versions[0]}', 'reszleges-proba');` })) } catch (e) { err = e; await c.query('ROLLBACK').catch(() => {}) }
    ok(/precheck: a delta részben már telepítve/.test(err?.message ?? ''), 'részben telepített delta → precheck STOP (ismételt futtatás kizárva)', err?.message)
    // 4) nyitott kapcsoló → STOP
    err = null; try { await c.query(rehearsalSql(tx, { before: `INSERT INTO public.vk_settings (key, enabled) VALUES ('personal_features_enabled', true) ON CONFLICT (key) DO UPDATE SET enabled = true;` })) } catch (e) { err = e; await c.query('ROLLBACK').catch(() => {}) }
    ok(/precheck: \d+ funkciókapcsoló nyitva/.test(err?.message ?? ''), 'nyitott funkciókapcsoló → precheck STOP', err?.message)
    ok(await state() === 0 && (await c.query(`select count(*)::int n from public.vk_settings where enabled`)).rows[0].n === 0, 'a negatív próbák után az adatbázis érintetlen')
  } finally { await c.end() }
  const v = compatibilityViolations(tx)
  ok(v.length === 0, 'visszafelé-kompatibilitás a production kóddal (statikus kapu)', v.join('; '))
  const f = additivityFindings(tx)
  console.log(`ADDITIVITÁS (kézi indoklást igénylő találatok): ${f.length ? f.map(x => `${x.code}×${x.count}`).join(', ') : 'nincs'}`)
  // bizonyíték az orchestrátornak (VK_LAUNCH_REHEARSAL_EVIDENCE): a delta pontos sha256-ja + eredmény
  const out = process.argv.find(x => x.startsWith('--out='))?.slice(6) ?? '.vk-test-env/launch-delta-rehearsal.json'
  const { createHash } = await import('node:crypto'); const { writeFileSync, mkdirSync } = await import('node:fs'); const { dirname } = await import('node:path')
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify({ category: 'ALT-DOCKER-PARITY', at: new Date().toISOString(), delta_sha256: createHash('sha256').update(tx).digest('hex'),
    migrations: versions.length, result: fail ? 'FAIL' : 'PASS', compatibility_violations: v, note: 'helyi Docker-Supabase, a production A szakasz állapotán; NEM production, NEM hosztolt' }, null, 2) + '\n')
  console.log(`\nINDULÁSI DELTA PRÓBAFUTTATÁS: ${fail ? 'FAIL' : 'PASS'} (${versions.length} migráció)`)
  process.exit(fail ? 1 : 0)
})
