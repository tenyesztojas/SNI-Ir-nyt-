-- ============================================================================
-- Védett Karrier – F1.2: végleges leválasztás a régi `employers` táblától
-- Dátum: 2026-12-11 · Előfeltétel: 20261212000000_vedett_karrier_vk_employers.sql
--
-- Tulajdonosi döntés (2026-12-11): a régi munkáltatóhoz kötött meglévő VK-sor(ok)
-- ARCHIVÁLÁSA, törlés és adatátvitel nélkül (B változat).
--
-- Mit csinál:
--   1. Archiválási metaadat-oszlopok (additív) a visszaállíthatósághoz.
--   2. Minden vk_employer_id nélküli (régi kötésű) sor archiválása:
--        vk_job_roles → 'archived', vk_opportunities → 'closed',
--        vk_employer_workplaces → is_active = false; az előző állapot mentve.
--      Sor, kapcsolódó környezeti érték vagy kompatibilitási eredmény NEM törlődik.
--   3. Kaszkádvédelem: a régi employer_id FK ON DELETE CASCADE → ON DELETE SET NULL,
--      így egy régi munkáltató törlése sem törli az archivált sorokat.
--   4. Tulajdonosi CHECK: új sor csak vk_employer_id-vel; a régi, archivált sorok
--      tulajdonos nélkül is megmaradhatnak.
--   5. A régi employers-alapú RLS-policyk eltávolítása (nincs kerülőút).
--   6. Publikus olvasás csak vk_employers-tulajdonú, jóváhagyott munkáltatónál.
--   7. Az archivált régi sorok befagyasztása (anon/authenticated nem módosíthatja).
--
-- Nem csinál: táblát/oszlopot/sort nem töröl; régi adatot nem másol; a régi
-- employer_id oszlop és FK megmarad (a régi rendszer kivezetésekor dönthető el).
-- Visszaállítás: supabase/deferred_migrations/ROLLBACK_20261212000200_vedett_karrier_vk_employers_cutover.sql
--
-- Telepítés: a 20261212000000 migrációval EGY lépésben (azonos karbantartási
-- ablakban), hogy ne legyen átmeneti állapot a két rendszer között.
-- ============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Archiválási metaadat (additív)
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.vk_job_roles
  ADD COLUMN IF NOT EXISTS legacy_archived_at          timestamptz,
  ADD COLUMN IF NOT EXISTS legacy_archived_from_status text;
ALTER TABLE public.vk_opportunities
  ADD COLUMN IF NOT EXISTS legacy_archived_at          timestamptz,
  ADD COLUMN IF NOT EXISTS legacy_archived_from_status text;
ALTER TABLE public.vk_employer_workplaces
  ADD COLUMN IF NOT EXISTS legacy_archived_at             timestamptz,
  ADD COLUMN IF NOT EXISTS legacy_archived_from_is_active boolean;

COMMENT ON COLUMN public.vk_job_roles.legacy_archived_at IS
  'F1.2: a régi employers-kötésű sor archiválásának ideje (NULL = nem régi sor). Visszaállításhoz: legacy_archived_from_status.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Régi kötésű sorok archiválása (idempotens; törlés nélkül)
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE public.vk_opportunities
   SET legacy_archived_from_status = status,
       legacy_archived_at          = now(),
       status                      = 'closed'
 WHERE vk_employer_id IS NULL
   AND legacy_archived_at IS NULL;

UPDATE public.vk_job_roles
   SET legacy_archived_from_status = status,
       legacy_archived_at          = now(),
       status                      = 'archived'
 WHERE vk_employer_id IS NULL
   AND legacy_archived_at IS NULL;

UPDATE public.vk_employer_workplaces
   SET legacy_archived_from_is_active = is_active,
       legacy_archived_at             = now(),
       is_active                      = false
 WHERE vk_employer_id IS NULL
   AND legacy_archived_at IS NULL;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Kaszkádvédelem: régi employer_id FK → ON DELETE SET NULL
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl, c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
     WHERE c.contype = 'f'
       AND c.confrelid = 'public.employers'::regclass
       AND a.attname = 'employer_id'
       AND c.conrelid IN ('public.vk_employer_workplaces'::regclass,
                          'public.vk_job_roles'::regclass,
                          'public.vk_opportunities'::regclass)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (employer_id) REFERENCES public.employers(id) ON DELETE SET NULL',
                   r.tbl, r.conname);
  END LOOP;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Tulajdonosi CHECK: új sor csak vk_employers-tulajdonnal
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.vk_employer_workplaces DROP CONSTRAINT IF EXISTS ck_vk_workplace_has_owner;
ALTER TABLE public.vk_employer_workplaces ADD CONSTRAINT ck_vk_workplace_has_owner
  CHECK (vk_employer_id IS NOT NULL OR legacy_archived_at IS NOT NULL);
ALTER TABLE public.vk_job_roles DROP CONSTRAINT IF EXISTS ck_vk_job_role_has_owner;
ALTER TABLE public.vk_job_roles ADD CONSTRAINT ck_vk_job_role_has_owner
  CHECK (vk_employer_id IS NOT NULL OR (legacy_archived_at IS NOT NULL AND status = 'archived'));
ALTER TABLE public.vk_opportunities DROP CONSTRAINT IF EXISTS ck_vk_opportunity_has_owner;
ALTER TABLE public.vk_opportunities ADD CONSTRAINT ck_vk_opportunity_has_owner
  CHECK (vk_employer_id IS NOT NULL OR (legacy_archived_at IS NOT NULL AND status = 'closed'));

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Régi employers-alapú policyk eltávolítása (a régi táblák és adatok maradnak)
-- ─────────────────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "vk_employer_workplaces: employer_read_own"  ON public.vk_employer_workplaces;
DROP POLICY IF EXISTS "vk_employer_workplaces: employer_write_own" ON public.vk_employer_workplaces;
DROP POLICY IF EXISTS "vk_job_roles: employer_read_own"            ON public.vk_job_roles;
DROP POLICY IF EXISTS "vk_job_roles: employer_write_own"           ON public.vk_job_roles;
DROP POLICY IF EXISTS "job_role_env_values: employer_read_own"     ON public.job_role_env_values;
DROP POLICY IF EXISTS "job_role_env_values: employer_write_own"    ON public.job_role_env_values;
DROP POLICY IF EXISTS "vk_opp_employer_own_select"                 ON public.vk_opportunities;
DROP POLICY IF EXISTS "vk_opp_employer_own_insert"                 ON public.vk_opportunities;
DROP POLICY IF EXISTS "vk_opp_employer_own_update"                 ON public.vk_opportunities;

-- Biztosíték: egyetlen VK-tábla policyja sem hivatkozhat a régi employers táblára.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename IN ('vk_employer_workplaces', 'vk_job_roles', 'vk_opportunities', 'job_role_env_values')
       AND (coalesce(qual, '') ~* '\memployers\M' OR coalesce(with_check, '') ~* '\memployers\M')
       AND (coalesce(qual, '') || coalesce(with_check, '')) !~* 'vk_employers'
  ) THEN
    RAISE EXCEPTION 'cutover: a legacy employers-based VK policy still exists';
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Publikus olvasás csak vk_employers-tulajdonú, jóváhagyott munkáltatónál
-- ─────────────────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "vk_job_roles: public_read_active" ON public.vk_job_roles;
CREATE POLICY "vk_job_roles: public_read_active"
  ON public.vk_job_roles FOR SELECT
  USING (
    status = 'active'
    AND (expires_at IS NULL OR expires_at > now())
    AND vk_employer_id IS NOT NULL
    AND public.vk_employer_is_public(vk_employer_id)
  );

DROP POLICY IF EXISTS "job_role_env_values: public_read_active" ON public.job_role_env_values;
CREATE POLICY "job_role_env_values: public_read_active"
  ON public.job_role_env_values FOR SELECT
  USING (
    job_role_id IN (
      SELECT jr.id FROM public.vk_job_roles jr
       WHERE jr.status = 'active'
         AND (jr.expires_at IS NULL OR jr.expires_at > now())
         AND jr.vk_employer_id IS NOT NULL
         AND public.vk_employer_is_public(jr.vk_employer_id)
    )
  );

DROP POLICY IF EXISTS "vk_opp_public_select_active" ON public.vk_opportunities;
CREATE POLICY "vk_opp_public_select_active"
  ON public.vk_opportunities FOR SELECT
  USING (
    status = 'active'
    AND vk_employer_id IS NOT NULL
    AND public.vk_employer_is_public(vk_employer_id)
  );

CREATE OR REPLACE VIEW public.vk_public_job_role_env_values AS
SELECT
  jrev.id,
  jrev.job_role_id,
  jrev.sub_dimension_code,
  jrev.ordinal_value,
  jrev.categorical_value,
  jrev.boolean_value,
  jrev.frequency_value,
  jrev.data_source,
  jrev.public_context_note,
  jrev.last_reviewed_at,
  jrev.created_at,
  jrev.updated_at
  -- employer_note szándékosan kimarad
FROM public.job_role_env_values jrev
JOIN public.vk_job_roles jr ON jr.id = jrev.job_role_id
WHERE jr.status = 'active'
  AND (jr.expires_at IS NULL OR jr.expires_at > now())
  AND jr.vk_employer_id IS NOT NULL
  AND public.vk_employer_is_public(jr.vk_employer_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Archivált régi sorok és archiválási mezők védelme
--    anon/authenticated: régi kötés (employer_id) nem adható meg, archiválási mező
--    nem írható, archivált régi sor nem módosítható.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.vk_legacy_archive_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.employer_id IS NOT NULL OR NEW.legacy_archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'legacy employer binding is closed' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.legacy_archived_at IS NOT NULL
     OR NEW.employer_id IS DISTINCT FROM OLD.employer_id
     OR NEW.legacy_archived_at IS DISTINCT FROM OLD.legacy_archived_at THEN
    RAISE EXCEPTION 'archived legacy rows and legacy fields are read-only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.vk_legacy_archive_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_vk_job_roles_legacy_archive_guard ON public.vk_job_roles;
CREATE TRIGGER trg_vk_job_roles_legacy_archive_guard
  BEFORE INSERT OR UPDATE ON public.vk_job_roles
  FOR EACH ROW EXECUTE FUNCTION public.vk_legacy_archive_guard();
DROP TRIGGER IF EXISTS trg_vk_opportunities_legacy_archive_guard ON public.vk_opportunities;
CREATE TRIGGER trg_vk_opportunities_legacy_archive_guard
  BEFORE INSERT OR UPDATE ON public.vk_opportunities
  FOR EACH ROW EXECUTE FUNCTION public.vk_legacy_archive_guard();
DROP TRIGGER IF EXISTS trg_vk_workplaces_legacy_archive_guard ON public.vk_employer_workplaces;
CREATE TRIGGER trg_vk_workplaces_legacy_archive_guard
  BEFORE INSERT OR UPDATE ON public.vk_employer_workplaces
  FOR EACH ROW EXECUTE FUNCTION public.vk_legacy_archive_guard();

-- Utóellenőrzés: nincs aktív, régi kötésű sor.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.vk_job_roles WHERE vk_employer_id IS NULL AND status <> 'archived')
     OR EXISTS (SELECT 1 FROM public.vk_opportunities WHERE vk_employer_id IS NULL AND status <> 'closed')
     OR EXISTS (SELECT 1 FROM public.vk_employer_workplaces WHERE vk_employer_id IS NULL AND is_active) THEN
    RAISE EXCEPTION 'cutover: active legacy-bound rows remain';
  END IF;
END $$;
