#!/usr/bin/env node
/**
 * Platform-regresszió – a repó saját sémája és migrációi egy ELDOBHATÓ, HELYI Supabase-adatbázisra.
 *   PT_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres node scripts/platform-test/apply-platform-db.mjs
 * Sorrend: supabase/schema.sql → supabase/migration_*.sql → supabase/seed.sql (csak kategóriák) → supabase/migrations/* (név szerint).
 * Minden fájl külön tranzakcióban; hiba esetén a fájl visszagörgetődik, és a futás FAIL (nincs csendes kihagyás).
 * Csak 127.0.0.1/localhost célra fut; production vagy hosztolt projekt elleni futtatás tiltott.
 */
import { readFileSync, readdirSync } from 'node:fs'
import pg from 'pg'
const url = process.env.PT_DB_URL ?? ''
if (!/^postgres(ql)?:\/\/[^@]+@(127\.0\.0\.1|localhost):\d+\//.test(url)) { console.error('MEGTAGADVA: csak helyi (127.0.0.1) adatbázis'); process.exit(2) }
const files = ['supabase/schema.sql',
  ...readdirSync('supabase').filter(f => /^migration_.*\.sql$/.test(f)).sort().map(f => `supabase/${f}`),
  'supabase/seed.sql',
  ...readdirSync('supabase/migrations').filter(f => f.endsWith('.sql')).sort().map(f => `supabase/migrations/${f}`)]
const c = new pg.Client({ connectionString: url }); await c.connect()
// Függőségtudatos alkalmazás: az azonos dátumú fájlok névsora nem mindig a függőségi sorrend (pl. 20260926_child_… a
// 20260926_family_… előtt). A hibás fájl visszagörgetődik és a következő menetben újra próbálkozunk; ha egy menet
// semmit nem tud alkalmazni, a maradék FAIL (nincs csendes kihagyás).
let pending = files, pass = 0, lastErr = {}
while (pending.length) {
  pass++; const next = []
  for (const f of pending) {
    try { await c.query('BEGIN'); await c.query(readFileSync(f, 'utf8')); await c.query('COMMIT'); console.log(`PASS ${f}${pass > 1 ? ` (${pass}. menet)` : ''}`) }
    catch (e) { await c.query('ROLLBACK').catch(() => {}); next.push(f); lastErr[f] = String(e.message).split('\n')[0] }
  }
  if (next.length === pending.length) break
  pending = next
}
for (const f of pending) console.log(`FAIL ${f}: ${lastErr[f]}`)
const fail = pending.length
await c.end()
console.log(`\nséma: ${files.length - fail}/${files.length} fájl alkalmazva, ${pass} menetben`)
process.exit(fail ? 1 : 0)
