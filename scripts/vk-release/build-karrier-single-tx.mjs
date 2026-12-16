#!/usr/bin/env node
/**
 * Védett Karrier – EGYETLEN atomi release-tranzakció generálása:
 *   F1 (atomi telepítő törzse) → F2 → F4 → F5 → migrációs napló (névvel) → HMAC-kulcs → beépített utóellenőrzés → COMMIT
 *
 *   node scripts/vk-release/build-karrier-single-tx.mjs           → supabase/deploy/vk_karrier_release_single_tx.sql
 *   node scripts/vk-release/build-karrier-single-tx.mjs --check   → 0, ha a fájl naprakész
 *
 * Indoklás: a forrásokban nincs tranzakción kívül futtatandó utasítás (CONCURRENTLY, ALTER TYPE … ADD VALUE, VACUUM),
 * a vault.create_secret tranzakción belül hívható, ezért a teljes DB-rész egy tranzakcióba vonható. A kód-deploy és a
 * funkciókapu-nyitás NEM része: azok külön lépések (lásd release.sh állapotkezelés).
 * A források szövege változatlanul kerül be; csak a saját legfelső szintű BEGIN;/COMMIT; sorukat és a psql \set sorokat
 * hagyja el – a generátor leáll, ha ezek nem pontosan egyszer szerepelnek.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const OUT = 'supabase/deploy/vk_karrier_release_single_tx.sql'
const F1 = 'supabase/deploy/vedett_karrier_f1_atomic.sql'
const HMAC = 'supabase/deploy/vk_hmac_key_provision.sql'
export const PLAIN = [
  ['20261213000000', 'vedettmunka_legacy_access_lockdown'],
  ['20261214000000', 'vedett_karrier_reference_provenance'],
  ['20261215000000', 'vedett_karrier_legal_consent'],
]
const sha = s => createHash('sha256').update(s).digest('hex')
const read = p => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n')   // Windows autocrlf-tűrő (a tartalom változatlan)

/** A legfelső szintű tranzakcióvezérlő sorok (pontosan egy BEGIN; és egy COMMIT;) és a \set sorok eltávolítása. */
export function unwrap(text, name) {
  const lines = text.split('\n')
  const b = lines.filter(l => l.trim() === 'BEGIN;').length, c = lines.filter(l => l.trim() === 'COMMIT;').length
  if (b !== 1 || c !== 1) throw new Error(`${name}: pontosan egy legfelső szintű BEGIN; és COMMIT; kell (talált: ${b}/${c})`)
  if (/\b(CONCURRENTLY|VACUUM)\b|ADD\s+VALUE/i.test(text)) throw new Error(`${name}: tranzakción kívüli utasítás`)
  return lines.filter(l => !['BEGIN;', 'COMMIT;'].includes(l.trim()) && !l.startsWith('\\')).join('\n')
}
export function plainBody(text, name) {
  if (text.split('\n').some(l => ['BEGIN;', 'COMMIT;', 'ROLLBACK;'].includes(l.trim()))) throw new Error(`${name}: saját tranzakcióvezérlés`)
  if (/\b(CONCURRENTLY|VACUUM)\b|ADD\s+VALUE/i.test(text)) throw new Error(`${name}: tranzakción kívüli utasítás`)
  return text
}

export function build() {
  const parts = [], hdr = []
  const f1 = read(F1); hdr.push(`--   ${F1}  sha256=${sha(f1)}`); parts.push(`-- >>>>> ${F1} (törzs)\n${unwrap(f1, F1)}`)
  for (const [v, n] of PLAIN) {
    const p = `supabase/migrations/${v}_${n}.sql`, t = read(p)
    hdr.push(`--   ${p}  sha256=${sha(t)}`); parts.push(`-- >>>>> ${p}\n${plainBody(t, p)}`)
  }
  parts.push(`-- >>>>> migrációs napló (F2/F4/F5, névvel; az F1 verzióit az F1 törzs rögzíti)
INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES
${PLAIN.map(([v, n]) => `  ('${v}', '${n}')`).join(',\n')}
ON CONFLICT (version) DO UPDATE SET name = EXCLUDED.name WHERE supabase_migrations.schema_migrations.name IS NULL;`)
  const h = read(HMAC); hdr.push(`--   ${HMAC}  sha256=${sha(h)}`); parts.push(`-- >>>>> ${HMAC} (törzs)\n${unwrap(h, HMAC)}`)
  parts.push(`-- >>>>> beépített utóellenőrzés: bármely eltérés esetén a teljes tranzakció visszagörget
DO $vkpost$
DECLARE v_missing int; v_open int;
BEGIN
  SELECT count(*) INTO v_missing FROM unnest(ARRAY['20261211000000','20261211000050','20261211000060','20261212000000','20261212000100',
    '20261212000200','20261213000000','20261214000000','20261215000000']) x(v)
   WHERE NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations m WHERE m.version = x.v AND coalesce(m.name, '') <> '');
  IF v_missing > 0 THEN RAISE EXCEPTION 'postcheck: % verzió hiányzik vagy név nélküli a migrációs naplóban', v_missing; END IF;
  IF to_regclass('public.vk_employers') IS NULL OR to_regclass('public.vk_settings') IS NULL THEN RAISE EXCEPTION 'postcheck: F1/F5 objektum hiányzik'; END IF;
  EXECUTE 'SELECT count(*) FROM public.vk_settings WHERE enabled' INTO v_open;
  IF v_open > 0 THEN RAISE EXCEPTION 'postcheck: % funkciókapcsoló nyitva – a release zárt kapukkal fut', v_open; END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name ~ '^vk_legal_hmac_v[0-9]+$') THEN RAISE EXCEPTION 'postcheck: HMAC-kulcs hiányzik'; END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_vm_employers_status_guard') <> 1 THEN RAISE EXCEPTION 'postcheck: hotfix-trigger hiányzik'; END IF;
END $vkpost$;`)
  return `-- ============================================================================
-- GENERÁLT FÁJL – ne szerkeszd kézzel. Forrás: scripts/vk-release/build-karrier-single-tx.mjs
-- Védett Karrier release: F1 → F2 → F4 → F5 → napló → HMAC-kulcs → utóellenőrzés, EGYETLEN tranzakcióban.
-- A hotfixet (20261211*) NEM futtatja újra: az F1 törzs előfeltételként ellenőrzi.
${hdr.join('\n')}
-- ============================================================================
\\set ON_ERROR_STOP 1
BEGIN;
${parts.join('\n\n')}
COMMIT;
`
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const s = build()
  if (process.argv.includes('--check')) {
    let cur = ''; try { cur = read(OUT) } catch {}
    if (cur !== s) { console.error(`ELAVULT: ${OUT} – futtasd: node scripts/vk-release/build-karrier-single-tx.mjs`); process.exit(1) }
    console.log(`OK: ${OUT} naprakész (sha256 ${sha(s).slice(0, 12)})`)
  } else { writeFileSync(join(ROOT, OUT), s); console.log(`Kész: ${OUT} (sha256 ${sha(s).slice(0, 12)})`) }
}
