-- ============================================================================
-- BIZTONSÁGI HOTFIX – Védett Karrier írás jóváhagyás nélkül (régi tulajdonmodell)
-- Dátum: 2026-12-12
--
-- Hiba (20260903_vedett_karrier_foundation.sql, …_sprint6.sql): a VK-táblák régi,
-- employers-alapú írási policyjai csak a tulajdont ellenőrzik, a jóváhagyást nem.
-- Egy NEM jóváhagyott (pending_review / rejected / suspended) munkáltató közvetlen
-- PostgREST-hívással telephelyet, munkakört, környezeti értéket és lehetőséget
-- hozhatott létre, akár 'active' státusszal, így az nyilvánosan is megjelent.
-- Az alkalmazás server actionjei ezt tiltják, az adatbázis nem.
--
-- Javítás (minimális): az írási policyk (FOR ALL / INSERT / UPDATE) WITH CHECK és
-- USING feltétele `employers.status = 'approved'`-et is megkövetel. Az olvasási
-- policyk, a táblák és az adatok változatlanok; a jóváhagyott munkáltatók
-- működése nem változik. Policy-nevek változatlanok (az F1 cutover név szerint
-- távolítja el őket). Független az F1 (vk_employers) migrációktól.
--
-- Visszaállítás: NEM ajánlott (a hibát nyitná újra). Ha mégis szükséges, a
-- foundation/sprint6 eredeti definíciói – lásd a fájlok történetét.
-- ============================================================================

DROP POLICY IF EXISTS "vk_employer_workplaces: employer_write_own" ON public.vk_employer_workplaces;
CREATE POLICY "vk_employer_workplaces: employer_write_own"
  ON public.vk_employer_workplaces FOR ALL
  USING (employer_id IN (
    SELECT id FROM public.employers WHERE user_id = (SELECT auth.uid()) AND status = 'approved'))
  WITH CHECK (employer_id IN (
    SELECT id FROM public.employers WHERE user_id = (SELECT auth.uid()) AND status = 'approved'));

DROP POLICY IF EXISTS "vk_job_roles: employer_write_own" ON public.vk_job_roles;
CREATE POLICY "vk_job_roles: employer_write_own"
  ON public.vk_job_roles FOR ALL
  USING (employer_id IN (
    SELECT id FROM public.employers WHERE user_id = (SELECT auth.uid()) AND status = 'approved'))
  WITH CHECK (employer_id IN (
    SELECT id FROM public.employers WHERE user_id = (SELECT auth.uid()) AND status = 'approved'));

DROP POLICY IF EXISTS "job_role_env_values: employer_write_own" ON public.job_role_env_values;
CREATE POLICY "job_role_env_values: employer_write_own"
  ON public.job_role_env_values FOR ALL
  USING (job_role_id IN (
    SELECT jr.id FROM public.vk_job_roles jr
    JOIN public.employers e ON e.id = jr.employer_id
    WHERE e.user_id = (SELECT auth.uid()) AND e.status = 'approved'))
  WITH CHECK (job_role_id IN (
    SELECT jr.id FROM public.vk_job_roles jr
    JOIN public.employers e ON e.id = jr.employer_id
    WHERE e.user_id = (SELECT auth.uid()) AND e.status = 'approved'));

DROP POLICY IF EXISTS "vk_opp_employer_own_insert" ON public.vk_opportunities;
CREATE POLICY "vk_opp_employer_own_insert"
  ON public.vk_opportunities FOR INSERT
  WITH CHECK (employer_id IN (
    SELECT id FROM public.employers WHERE user_id = auth.uid() AND status = 'approved'));

DROP POLICY IF EXISTS "vk_opp_employer_own_update" ON public.vk_opportunities;
CREATE POLICY "vk_opp_employer_own_update"
  ON public.vk_opportunities FOR UPDATE
  USING (employer_id IN (
    SELECT id FROM public.employers WHERE user_id = auth.uid() AND status = 'approved'))
  WITH CHECK (employer_id IN (
    SELECT id FROM public.employers WHERE user_id = auth.uid() AND status = 'approved'));
