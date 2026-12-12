-- ============================================================================
-- VISSZAÁLLÍTÁS – 20261212000200_vedett_karrier_vk_employers_cutover.sql
-- Csak szükség esetén, külön jóváhagyással, előbb a tesztkörnyezetben.
-- A biztonsági hotfix (20261211000000/000050/000060) javításait NEM vonja vissza:
-- az employers-trigger és az employer_note oszlopjog marad, a régi írási policyk
-- a javított (jóváhagyást követelő) változatban térnek vissza.
-- A CLI nem futtatja (deferred_migrations). Adatot nem töröl.
-- ============================================================================
BEGIN;

-- 7. Védő triggerek
DROP TRIGGER IF EXISTS trg_vk_job_roles_legacy_archive_guard       ON public.vk_job_roles;
DROP TRIGGER IF EXISTS trg_vk_opportunities_legacy_archive_guard   ON public.vk_opportunities;
DROP TRIGGER IF EXISTS trg_vk_workplaces_legacy_archive_guard      ON public.vk_employer_workplaces;
DROP FUNCTION IF EXISTS public.vk_legacy_archive_guard();

-- 6. Publikus olvasás: a 20261212000000 szerinti állapot (régi sorok is publikusak)
DROP POLICY IF EXISTS "vk_job_roles: public_read_active" ON public.vk_job_roles;
CREATE POLICY "vk_job_roles: public_read_active" ON public.vk_job_roles FOR SELECT
  USING (status = 'active' AND (expires_at IS NULL OR expires_at > now())
         AND (vk_employer_id IS NULL OR public.vk_employer_is_public(vk_employer_id)));
DROP POLICY IF EXISTS "job_role_env_values: public_read_active" ON public.job_role_env_values;
CREATE POLICY "job_role_env_values: public_read_active" ON public.job_role_env_values FOR SELECT
  USING (job_role_id IN (SELECT jr.id FROM public.vk_job_roles jr
         WHERE jr.status = 'active' AND (jr.expires_at IS NULL OR jr.expires_at > now())
           AND (jr.vk_employer_id IS NULL OR public.vk_employer_is_public(jr.vk_employer_id))));
DROP POLICY IF EXISTS "vk_opp_public_select_active" ON public.vk_opportunities;
CREATE POLICY "vk_opp_public_select_active" ON public.vk_opportunities FOR SELECT
  USING (status = 'active' AND (vk_employer_id IS NULL OR public.vk_employer_is_public(vk_employer_id)));
CREATE OR REPLACE VIEW public.vk_public_job_role_env_values AS
SELECT jrev.id, jrev.job_role_id, jrev.sub_dimension_code, jrev.ordinal_value, jrev.categorical_value,
       jrev.boolean_value, jrev.frequency_value, jrev.data_source, jrev.public_context_note,
       jrev.last_reviewed_at, jrev.created_at, jrev.updated_at
FROM public.job_role_env_values jrev
JOIN public.vk_job_roles jr ON jr.id = jrev.job_role_id
WHERE jr.status = 'active' AND (jr.expires_at IS NULL OR jr.expires_at > now())
  AND (jr.vk_employer_id IS NULL OR public.vk_employer_is_public(jr.vk_employer_id));

-- 5. Régi employers-alapú policyk – a BIZTONSÁGI HOTFIX (20261211000060) szerinti, javított
--    változatban: az írási policyk jóváhagyott munkáltatót követelnek. Az eredeti (javítás
--    előtti) definíciót visszaállítani TILOS, mert újranyitná a jóváhagyás-megkerülést.
CREATE POLICY "vk_employer_workplaces: employer_read_own" ON public.vk_employer_workplaces FOR SELECT
  USING (employer_id IN (SELECT id FROM public.employers WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "vk_employer_workplaces: employer_write_own" ON public.vk_employer_workplaces FOR ALL
  USING (employer_id IN (SELECT id FROM public.employers WHERE user_id = (SELECT auth.uid()) AND status = 'approved'))
  WITH CHECK (employer_id IN (SELECT id FROM public.employers WHERE user_id = (SELECT auth.uid()) AND status = 'approved'));
CREATE POLICY "vk_job_roles: employer_read_own" ON public.vk_job_roles FOR SELECT
  USING (employer_id IN (SELECT id FROM public.employers WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "vk_job_roles: employer_write_own" ON public.vk_job_roles FOR ALL
  USING (employer_id IN (SELECT id FROM public.employers WHERE user_id = (SELECT auth.uid()) AND status = 'approved'))
  WITH CHECK (employer_id IN (SELECT id FROM public.employers WHERE user_id = (SELECT auth.uid()) AND status = 'approved'));
CREATE POLICY "job_role_env_values: employer_read_own" ON public.job_role_env_values FOR SELECT
  USING (job_role_id IN (SELECT jr.id FROM public.vk_job_roles jr JOIN public.employers e ON e.id = jr.employer_id
         WHERE e.user_id = (SELECT auth.uid())));
CREATE POLICY "job_role_env_values: employer_write_own" ON public.job_role_env_values FOR ALL
  USING (job_role_id IN (SELECT jr.id FROM public.vk_job_roles jr JOIN public.employers e ON e.id = jr.employer_id
         WHERE e.user_id = (SELECT auth.uid()) AND e.status = 'approved'))
  WITH CHECK (job_role_id IN (SELECT jr.id FROM public.vk_job_roles jr JOIN public.employers e ON e.id = jr.employer_id
         WHERE e.user_id = (SELECT auth.uid()) AND e.status = 'approved'));
CREATE POLICY "vk_opp_employer_own_select" ON public.vk_opportunities FOR SELECT
  USING (employer_id IN (SELECT id FROM public.employers WHERE user_id = auth.uid()));
CREATE POLICY "vk_opp_employer_own_insert" ON public.vk_opportunities FOR INSERT
  WITH CHECK (employer_id IN (SELECT id FROM public.employers WHERE user_id = auth.uid() AND status = 'approved'));
CREATE POLICY "vk_opp_employer_own_update" ON public.vk_opportunities FOR UPDATE
  USING (employer_id IN (SELECT id FROM public.employers WHERE user_id = auth.uid() AND status = 'approved'))
  WITH CHECK (employer_id IN (SELECT id FROM public.employers WHERE user_id = auth.uid() AND status = 'approved'));

-- 4. Tulajdonosi CHECK a 20261212000000 szerint
ALTER TABLE public.vk_employer_workplaces DROP CONSTRAINT IF EXISTS ck_vk_workplace_has_owner;
ALTER TABLE public.vk_employer_workplaces ADD CONSTRAINT ck_vk_workplace_has_owner
  CHECK (employer_id IS NOT NULL OR vk_employer_id IS NOT NULL) NOT VALID;
ALTER TABLE public.vk_job_roles DROP CONSTRAINT IF EXISTS ck_vk_job_role_has_owner;
ALTER TABLE public.vk_job_roles ADD CONSTRAINT ck_vk_job_role_has_owner
  CHECK (employer_id IS NOT NULL OR vk_employer_id IS NOT NULL) NOT VALID;
ALTER TABLE public.vk_opportunities DROP CONSTRAINT IF EXISTS ck_vk_opportunity_has_owner;
ALTER TABLE public.vk_opportunities ADD CONSTRAINT ck_vk_opportunity_has_owner
  CHECK (employer_id IS NOT NULL OR vk_employer_id IS NOT NULL) NOT VALID;

-- 2. Archivált sorok eredeti állapota (csak ha a régi munkáltató még létezik)
UPDATE public.vk_job_roles SET status = legacy_archived_from_status
 WHERE legacy_archived_at IS NOT NULL AND legacy_archived_from_status IS NOT NULL AND employer_id IS NOT NULL;
UPDATE public.vk_opportunities SET status = legacy_archived_from_status
 WHERE legacy_archived_at IS NOT NULL AND legacy_archived_from_status IS NOT NULL AND employer_id IS NOT NULL;
UPDATE public.vk_employer_workplaces SET is_active = legacy_archived_from_is_active
 WHERE legacy_archived_at IS NOT NULL AND legacy_archived_from_is_active IS NOT NULL AND employer_id IS NOT NULL;

-- 3. FK eredeti viselkedése (ON DELETE CASCADE) – a kaszkádvédelem ezzel megszűnik.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl, c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
     WHERE c.contype = 'f' AND c.confrelid = 'public.employers'::regclass AND a.attname = 'employer_id'
       AND c.conrelid IN ('public.vk_employer_workplaces'::regclass, 'public.vk_job_roles'::regclass,
                          'public.vk_opportunities'::regclass)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (employer_id) REFERENCES public.employers(id) ON DELETE CASCADE NOT VALID',
                   r.tbl, r.conname);
  END LOOP;
END $$;

-- 1. Az archiválási metaadat-oszlopok MEGMARADNAK (nyomkövetés); szükség esetén külön döntéssel törölhetők.

COMMIT;
