#!/usr/bin/env node
/**
 * Védett Karrier F1 – atomi telepítő SQL előállítása
 *
 * A három F1 migrációt (additív → employer_note/vk_employers → cutover) EGY tranzakcióba
 * fűzi, előfeltétel- és utóellenőrzéssel, így nincs köztes (additív, de nem leválasztott)
 * állapot. Ha bármely lépés hibázik, a teljes tranzakció visszagördül.
 *
 * Használat:
 *   node scripts/vk/build-f1-atomic-deploy.mjs          # előállítja a fájlt
 *   node scripts/vk/build-f1-atomic-deploy.mjs --check  # ellenőrzi, hogy a fájl naprakész
 *
 * Kimenet: supabase/deploy/vedett_karrier_f1_atomic.sql (generált; ne szerkeszd kézzel).
 * Futtatás: psql --single-transaction -v ON_ERROR_STOP=1 -f supabase/deploy/vedett_karrier_f1_atomic.sql
 *           vagy a Supabase SQL Editorban a teljes fájl egyben (a fájl maga is BEGIN/COMMIT-ot tartalmaz).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = join(ROOT, 'supabase/deploy/vedett_karrier_f1_atomic.sql')
const PARTS = [
  'supabase/migrations/20261212000000_vedett_karrier_vk_employers.sql',
  'supabase/migrations/20261212000100_vedett_karrier_env_note_privacy_vk_owner.sql',
  'supabase/migrations/20261212000200_vedett_karrier_vk_employers_cutover.sql',
]
const FORBIDDEN = /\b(CONCURRENTLY|VACUUM)\b|ALTER\s+TYPE[\s\S]{0,80}ADD\s+VALUE|^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im

const lf = s => s.replace(/\r\n/g, '\n')
const sha = s => createHash('sha256').update(lf(s)).digest('hex')

function build() {
  const chunks = []
  const meta = []
  for (const p of PARTS) {
    const sql = lf(readFileSync(join(ROOT, p), 'utf8'))
    if (FORBIDDEN.test(sql)) throw new Error(`${p}: tranzakción kívüli utasítást tartalmaz`)
    const version = p.split('/').pop().split('_')[0]
    meta.push({ p, version, name: p.split('/').pop().replace(/^\d+_/, '').replace(/\.sql$/, ''), hash: sha(sql) })
    chunks.push(`-- >>>>> ${p} (sha256 ${sha(sql)})\n${sql.trimEnd()}\n-- <<<<< ${p}\n`)
  }
  const header = `-- ============================================================================
-- GENERÁLT FÁJL – ne szerkeszd kézzel. Forrás: scripts/vk/build-f1-atomic-deploy.mjs
-- Védett Karrier F1 atomi telepítő: ${meta.map(m => m.version).join(' → ')}
${meta.map(m => `--   ${m.p}  sha256=${m.hash}`).join('\n')}
--
-- Előfeltétel: VK alap (20260903_*), régi employers tábla, és a biztonsági hotfix
-- (20261211000000, 20261211000050, 20261211000060) már alkalmazva.
-- Egyetlen tranzakció: hiba esetén semmi nem marad alkalmazva.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';

-- Előfeltétel-ellenőrzés (fail-closed)
DO $pre$
BEGIN
  IF to_regclass('public.employers') IS NULL OR to_regclass('public.vk_job_roles') IS NULL
     OR to_regclass('public.vk_opportunities') IS NULL OR to_regclass('public.job_role_env_values') IS NULL THEN
    RAISE EXCEPTION 'precondition: Védett Karrier base schema (20260903_*) or employers table missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.employers'::regclass AND tgname = 'trg_vm_employers_status_guard') THEN
    RAISE EXCEPTION 'precondition: security hotfix 20261211000000 not applied';
  END IF;
  IF has_column_privilege('anon', 'public.job_role_env_values', 'employer_note', 'SELECT') THEN
    RAISE EXCEPTION 'precondition: security hotfix 20261211000050 not applied';
  END IF;
  -- 20261211000060: a régi írási policy javított változata él, VAGY az F1 már korábban
  -- leválasztotta (ismételt futtatás) és nem maradt régi employers-alapú VK-policy.
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'vk_job_roles' AND policyname = 'vk_job_roles: employer_write_own' AND with_check ~* 'approved')
     AND NOT (to_regclass('public.vk_employers') IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                               AND tablename IN ('vk_employer_workplaces','vk_job_roles','vk_opportunities','job_role_env_values')
                               AND (coalesce(qual,'') || coalesce(with_check,'')) ~* '\\memployers\\M')) THEN
    RAISE EXCEPTION 'precondition: security hotfix 20261211000060 not applied';
  END IF;
END
$pre$;

`
  const footer = `
-- Utóellenőrzés
DO $post$
BEGIN
  IF to_regclass('public.vk_employers') IS NULL OR to_regclass('public.vk_employer_status_events') IS NULL THEN
    RAISE EXCEPTION 'postcheck: vk_employers objects missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
              AND tablename IN ('vk_employer_workplaces','vk_job_roles','vk_opportunities','job_role_env_values')
              AND (coalesce(qual,'') || coalesce(with_check,'')) ~* '\\memployers\\M') THEN
    RAISE EXCEPTION 'postcheck: legacy employers-based VK policy remains';
  END IF;
  IF has_column_privilege('anon', 'public.job_role_env_values', 'employer_note', 'SELECT') THEN
    RAISE EXCEPTION 'postcheck: employer_note readable by anon';
  END IF;
END
$post$;

-- Migrációs napló (ha a Supabase CLI napló létezik), hogy a CLI ne alkalmazza újra
DO $hist$
BEGIN
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
${meta.map(m => `    INSERT INTO supabase_migrations.schema_migrations(version, name) VALUES ('${m.version}', '${m.name}') ON CONFLICT (version) DO NOTHING;`).join('\n')}
  END IF;
END
$hist$;

COMMIT;
`
  return header + chunks.join('\n') + footer
}

const content = build()
if (process.argv.includes('--check')) {
  let current = ''
  try { current = readFileSync(OUT, 'utf8') } catch {}
  if (lf(current) !== content) { console.error('Az atomi telepítő elavult: futtasd újra a build szkriptet.'); process.exit(1) }
  console.log('Az atomi telepítő naprakész.')
} else {
  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, content)
  console.log(`Kész: ${OUT} (sha256 ${sha(content)})`)
}
