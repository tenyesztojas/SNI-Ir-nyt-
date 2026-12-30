// F21 – statikus SQL-biztonsági audit a Védett Karrier migrációin (supabase/migrations/*vedett_karrier*).
// Kiegészíti (nem helyettesíti) a valódi Postgres/PostgREST RLS-teszteket (f11-f13-db-test.mjs, paritásfuttatás).
// Ellenőrzi: SECURITY DEFINER függvény mindig rögzített search_path-szal; új tábla RLS nélkül nincs; anon szerepkör
// nem kap írási/végrehajtási jogot; nincs feltétel nélküli (USING true) írási policy; nincs dinamikus SQL összefűzéssel.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = join(process.cwd(), 'supabase', 'migrations')
const FILES = readdirSync(DIR).filter((f) => /vedett_karrier/i.test(f) && f.endsWith('.sql')).sort()
const strip = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
const SRC = FILES.map((f) => ({ f, sql: strip(readFileSync(join(DIR, f), 'utf8')) }))

/** CREATE [OR REPLACE] FUNCTION … AS $tag$ … $tag$ … ; – a fejléc és a függvénytörzs utáni opciók együtt */
function functions(sql: string) {
  const out: { name: string; header: string; body: string }[] = []
  const re = /create\s+(?:or\s+replace\s+)?function\s+([\w."]+)\s*\(([\s\S]*?)\$(\w*)\$([\s\S]*?)\$\3\$([^;]*);/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(sql))) out.push({ name: m[1].toLowerCase(), header: (m[2] + ' ' + m[5]).toLowerCase(), body: m[4] })
  return out
}

test('lefedettség: legalább 15 Karrier-migráció kerül auditálásra', () => {
  assert.ok(FILES.length >= 15, FILES.join(', '))
})

test('SECURITY DEFINER: minden ilyen függvény rögzített search_path-szal fut (nincs search_path-eltérítés)', () => {
  const bad: string[] = []; let n = 0
  for (const { f, sql } of SRC) for (const fn of functions(sql)) {
    if (!/security\s+definer/.test(fn.header)) continue
    n++
    if (!/set\s+search_path\s*(=|to)\s*('?'?|""|pg_catalog|public|extensions)/.test(fn.header)) bad.push(`${f}: ${fn.name}`)
  }
  assert.ok(n > 0, 'nem találtam SECURITY DEFINER függvényt – a parser hibás')
  assert.deepEqual(bad, [])
})

test('RLS: minden Karrier-migrációban létrehozott tábla RLS-sel védett', () => {
  const all = SRC.map((x) => x.sql).join('\n')
  const tables = new Set<string>()
  for (const { sql } of SRC) for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."]+)/gi)) tables.add(m[1].toLowerCase().replace(/"/g, '').replace(/^public\./, ''))
  assert.ok(tables.size > 5)
  const missing = [...tables].filter((t) => !new RegExp(`alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?(?:public\\.)?"?${t}"?\\s+enable\\s+row\\s+level\\s+security`, 'i').test(all))
  assert.deepEqual(missing, [])
})

// Átnézett, indokolt kivételek: csak olvasó predikátumok (RLS-kiértékeléshez az anon szerepkörnek is kell a végrehajtás),
// amelyek a vk__caller_may_ask révén anon hívónak mindig false-t adnak, illetve a tokenes, lejáró megosztás lekérése.
// F21 felülvizsgálat (2026-12-29): a lista változatlanul indokolt. Ez a statikus teszt csak a migrációk EXPLICIT GRANT-jait látja;
// a REVOKE nélküli függvények PUBLIC-alapjogát az élő DB-ellenőrzés (scripts/vk-test-env/security-negative-f21.mjs, A5) fedi le,
// ott a vk_share_preference_document és a vk_revoke_preference_share is átnézett (anon hívónál 42501).
const ANON_EXECUTE_REVIEWED = new Set([
  'public.vk_employer_is_public(uuid)',        // csak azt adja vissza, hogy egy munkáltató jóváhagyott-e (nyilvános tény)
  'public.vk_setting_enabled(text)',           // funkciókapu-állapot (fail-closed), személyes adat nélkül
  'public.vk_current_legal_version(text)',     // a nyilvános jogi dokumentum verziója
  'public.vk_personalization_ok(uuid)', 'public.vk_karrier_access_ok(uuid)', 'public.vk_personalization_active(uuid)',
  'public.vk__caller_may_ask(uuid)',           // p_user = auth.uid() – anon hívónak false
  'public.vk_get_shared_preference_document(uuid)', // lejáró, visszavonható megosztási token (a DB-teszt külön ellenőrzi)
  'public.vk_launch_mode()',                   // F39 (2026-12-30 átnézve): csak az üzemmód neve; health endpoint / orchestrator olvassa
  // W3/F34 (2026-12-31): csak 'active' | 'gone' | 'unknown' szöveget ad (a 404/410 megkülönböztetéséhez); tartalmat, tulajdonost,
  // dátumot nem; a tokent csak lenyomatként veti össze. Élő ellenőrzés: scripts/vk-test-env/w3-share-security-test.mjs.
  'public.vk_shared_preference_status(uuid)',
])
test('anon: nem kap INSERT/UPDATE/DELETE/ALL jogot; függvényt csak az átnézett kivétellistáról hajthat végre', () => {
  const bad: string[] = []
  for (const { f, sql } of SRC) {
    for (const m of sql.matchAll(/grant\s+([^;]*?)\s+on\s+([^;]*?)\s+to\s+([^;]*);/gi)) {
      const priv = m[1].toLowerCase(), roles = m[3].toLowerCase()
      if (!/\banon\b|\bpublic\b/.test(roles)) continue
      if (/^\s*execute\s*$/.test(priv) && /^\s*function\s/i.test(m[2])) {
        const fns = m[2].replace(/^\s*function\s+/i, '').split(/,\s*(?=public\.)/).map((x) => x.trim().toLowerCase().replace(/\s+/g, ''))
        for (const fn of fns) if (!ANON_EXECUTE_REVIEWED.has(fn)) bad.push(`${f}: EXECUTE ${fn} … TO ${roles.trim()}`)
        continue
      }
      if (/insert|update|delete|truncate|\ball\b|execute/.test(priv)) bad.push(`${f}: GRANT ${priv} … TO ${roles.trim()}`)
    }
  }
  assert.deepEqual(bad, [])
})

test('policy: nincs feltétel nélküli írási policy (INSERT/UPDATE/DELETE/ALL … USING/WITH CHECK (true))', () => {
  const bad: string[] = []
  for (const { f, sql } of SRC) for (const m of sql.matchAll(/create\s+policy\s+("[^"]+"|\w+)\s+on\s+([\w."]+)([^;]*);/gi)) {
    const body = m[3].toLowerCase()
    const cmd = (body.match(/\bfor\s+(select|insert|update|delete|all)\b/) || [, 'all'])[1]
    if (cmd === 'select') continue
    if (/\bto\s+service_role\s*(using|with|$)/.test(body.trim() + ' ')) continue   // a service_role amúgy is megkerüli az RLS-t
    if (/(using|with\s+check)\s*\(\s*true\s*\)/.test(body)) bad.push(`${f}: ${m[1]} ON ${m[2]} (${cmd})`)
  }
  assert.deepEqual(bad, [])
})

test('dinamikus SQL: EXECUTE csak format()-tal / USING-paraméterekkel, összefűzött felhasználói értékkel nem', () => {
  const bad: string[] = []
  for (const { f, sql } of SRC) for (const fn of functions(sql)) for (const m of fn.body.matchAll(/\bexecute\s+([^;]*);/gi)) {
    const e = m[1].toLowerCase()
    if (/^format\s*\(/.test(e.trim()) || /\busing\b/.test(e)) continue
    if (/\|\|/.test(e)) bad.push(`${f}: ${fn.name}: EXECUTE ${e.slice(0, 80)}`)
  }
  assert.deepEqual(bad, [])
})
