#!/usr/bin/env node
/**
 * Védett Karrier 1.0 – nyilvános indulás DB-deltája EGYETLEN atomi tranzakcióban (F45).
 *
 *   node scripts/vk-release/build-launch-delta-tx.mjs          → supabase/deploy/vk_launch_delta_single_tx.sql
 *   node scripts/vk-release/build-launch-delta-tx.mjs --check  → 0, ha a fájl naprakész
 *   node scripts/vk-release/build-launch-delta-tx.mjs --list   → a delta migrációi (verzió, név, sha256)
 *
 * Delta = minden `<14 jegy>_vedett_karrier_*.sql` migráció, amelynek verziója nagyobb a production A szakasz utolsó
 * verziójánál (PROD_LAST). Sorrend: verzió szerint. A források szövege változatlan; csak a saját legfelső szintű
 * BEGIN;/COMMIT; soruk (ha pontosan egy-egy van) marad el.
 * Előellenőrzés (a tranzakción belül, bármely eltérés = teljes visszagörgetés, semmi nem íródik):
 *   • az A szakasz verziói mind megvannak a migrációs naplóban;
 *   • a delta EGYETLEN verziója sincs még a naplóban (részleges/ismételt futás kizárva – folytatás csak külön döntéssel);
 *   • minden funkciókapcsoló zárva.
 * Utóellenőrzés: a delta minden verziója névvel a naplóban; minden vk_*-tábla RLS-sel; funkciókapcsolók zárva;
 * a központi üzemmód (ha a delta létrehozza) CLOSED. Kódot NEM deployol, kaput NEM nyit.
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { unwrap, plainBody } from './build-karrier-single-tx.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const OUT = 'supabase/deploy/vk_launch_delta_single_tx.sql'
export const PROD_LAST = '20261215000000'
export const PROD_REQUIRED = ['20261211000000', '20261211000050', '20261211000060', '20261212000000', '20261212000100',
  '20261212000200', '20261213000000', '20261214000000', '20261215000000']
const sha = s => createHash('sha256').update(s).digest('hex')
const read = p => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n')

export function deltaMigrations(files = readdirSync(join(ROOT, 'supabase/migrations'))) {
  return files.map(f => /^(\d{14})_(vedett_karrier_[a-z0-9_]+)\.sql$/.exec(f)).filter(Boolean)
    .filter(m => m[1] > PROD_LAST).sort((a, b) => a[1].localeCompare(b[1])).map(m => ({ version: m[1], name: m[2], file: `supabase/migrations/${m[0]}` }))
}

export function body(text, name) {
  const lines = text.split('\n'), b = lines.filter(l => l.trim() === 'BEGIN;').length, c = lines.filter(l => l.trim() === 'COMMIT;').length
  if (b === 0 && c === 0) return plainBody(text, name)
  return unwrap(text, name)   // pontosan egy-egy, különben hiba
}

export function build(delta = deltaMigrations()) {
  if (!delta.length) throw new Error('üres delta')
  const versions = delta.map(d => d.version)
  if (new Set(versions).size !== versions.length) throw new Error('ismétlődő migrációs verzió a deltában')
  const hdr = [], parts = []
  const arr = a => `ARRAY[${a.map(v => `'${v}'`).join(',')}]`
  parts.push(`-- >>>>> előellenőrzés
DO $vkpre$
DECLARE v_missing int; v_present text; v_open int;
BEGIN
  SELECT count(*) INTO v_missing FROM unnest(${arr(PROD_REQUIRED)}) x(v)
   WHERE NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations m WHERE m.version = x.v);
  IF v_missing > 0 THEN RAISE EXCEPTION 'precheck: az A szakasz % verziója hiányzik – nem a várt production alap', v_missing; END IF;
  SELECT string_agg(m.version, ',') INTO v_present FROM supabase_migrations.schema_migrations m WHERE m.version = ANY(${arr(versions)});
  IF v_present IS NOT NULL THEN RAISE EXCEPTION 'precheck: a delta részben már telepítve (%): ismételt futtatás tilos, külön folytatási döntés kell', v_present; END IF;
  SELECT count(*) INTO v_open FROM public.vk_settings WHERE enabled;
  IF v_open > 0 THEN RAISE EXCEPTION 'precheck: % funkciókapcsoló nyitva – a delta csak zárt kapukkal telepíthető', v_open; END IF;
END $vkpre$;`)
  for (const d of delta) {
    const t = read(d.file); hdr.push(`--   ${d.file}  sha256=${sha(t)}`)
    parts.push(`-- >>>>> ${d.file}\n${body(t, d.file)}`)
  }
  parts.push(`-- >>>>> migrációs napló (névvel)
INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES
${delta.map(d => `  ('${d.version}', '${d.name}')`).join(',\n')};`)
  parts.push(`-- >>>>> beépített utóellenőrzés: bármely eltérés esetén a teljes tranzakció visszagörget
DO $vkpost$
DECLARE v_missing int; v_norls text; v_open int; v_mode text;
BEGIN
  SELECT count(*) INTO v_missing FROM unnest(${arr(versions)}) x(v)
   WHERE NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations m WHERE m.version = x.v AND coalesce(m.name, '') <> '');
  IF v_missing > 0 THEN RAISE EXCEPTION 'postcheck: % delta-verzió hiányzik a naplóból', v_missing; END IF;
  SELECT string_agg(c.relname, ',') INTO v_norls FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'vk\\_%' AND NOT c.relrowsecurity;
  IF v_norls IS NOT NULL THEN RAISE EXCEPTION 'postcheck: RLS nélküli vk_ tábla: %', v_norls; END IF;
  SELECT count(*) INTO v_open FROM public.vk_settings WHERE enabled;
  IF v_open > 0 THEN RAISE EXCEPTION 'postcheck: % funkciókapcsoló nyitva', v_open; END IF;
  IF to_regprocedure('public.vk_launch_mode()') IS NOT NULL THEN
    EXECUTE 'SELECT public.vk_launch_mode()' INTO v_mode;
    IF v_mode IS DISTINCT FROM 'CLOSED' THEN RAISE EXCEPTION 'postcheck: az üzemmód nem CLOSED (%)', v_mode; END IF;
  END IF;
END $vkpost$;`)
  return `-- ============================================================================
-- GENERÁLT FÁJL – ne szerkeszd kézzel. Forrás: scripts/vk-release/build-launch-delta-tx.mjs
-- Védett Karrier 1.0 nyilvános indulás – DB-delta (${delta.length} migráció, ${versions[0]}…${versions.at(-1)}) EGYETLEN tranzakcióban.
-- Alap: production A szakasz (utolsó verzió ${PROD_LAST}). Additív; a régi (0a57e17) kód a deltával kompatibilis
-- (bizonyíték: rollback-kompatibilitási teszt, docs/vedett-karrier/launch/PRODUCTION_ROLLBACK_PLAN.md).
${hdr.join('\n')}
-- ============================================================================
\\set ON_ERROR_STOP 1
BEGIN;
${parts.join('\n\n')}
COMMIT;
`
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.includes('--list')) { for (const d of deltaMigrations()) console.log(`${d.version}  ${d.name}  ${sha(read(d.file)).slice(0, 16)}`); process.exit(0) }
  const s = build()
  if (process.argv.includes('--check')) {
    let cur = ''; try { cur = read(OUT) } catch {}
    if (cur !== s) { console.error(`ELAVULT: ${OUT} – futtasd: node scripts/vk-release/build-launch-delta-tx.mjs`); process.exit(1) }
    console.log(`OK: ${OUT} naprakész (sha256 ${sha(s).slice(0, 12)})`)
  } else { writeFileSync(join(ROOT, OUT), s); console.log(`Kész: ${OUT} (sha256 ${sha(s).slice(0, 12)}, ${deltaMigrations().length} migráció)`) }
}
