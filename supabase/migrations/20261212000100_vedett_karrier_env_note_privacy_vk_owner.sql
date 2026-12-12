-- ============================================================================
-- Védett Karrier – F1.1: employer_note védelme a vk_employers tulajdonmodellben
-- Dátum: 2026-12-11 (verzió átszámozva 2026-12-12: a biztonsági hotfix után fut)
--
-- Viszony a hotfixhez: a 20261211000050 (hotfix) már bevezeti az oszlopszintű
-- jogosultságot és a vk_get_own_job_role_env_notes() függvényt a RÉGI tulajdonmodellel.
-- Ez a migráció az oszlopjogot idempotensen újra érvényesíti (hotfix nélkül is
-- biztonságos), és a függvényt azonos szignatúrával a vk_employers-alapú tulajdonra cseréli.
--
-- Hiba: a job_role_env_values "public_read_active" policy SORT szűr, oszlopot nem,
-- ezért aktív munkakör belső munkáltatói megjegyzése (employer_note) közvetlen
-- táblaolvasással (PostgREST select=*) bármely anon/authenticated hívónak látszott.
-- A vk_public_job_role_env_values nézet helyesen kihagyta, de a tábla nem.
--
-- Javítás (oszlopszintű jogosultság, adatmódosítás nélkül):
--   • anon/authenticated/PUBLIC: táblaszintű SELECT visszavonva, SELECT csak az
--     employer_note KIVÉTELÉVEL minden oszlopra (dinamikusan, a tényleges sémából).
--   • INSERT/UPDATE/DELETE jogok változatlanok (RLS továbbra is szabályoz).
--   • A munkáltató saját megjegyzését a vk_get_own_job_role_env_notes() RPC-vel
--     olvashatja: csak a saját (vk_employers-tulajdonú) munkakörére, bármely státuszban.
--   • service_role változatlan.
--
-- Visszaállítás: GRANT SELECT ON public.job_role_env_values TO anon, authenticated;
--                DROP FUNCTION public.vk_get_own_job_role_env_notes(uuid);
-- ============================================================================

REVOKE SELECT ON public.job_role_env_values FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    INTO v_cols
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'job_role_env_values'
     AND column_name <> 'employer_note';
  IF v_cols IS NULL THEN
    RAISE EXCEPTION 'job_role_env_values columns not found';
  END IF;
  -- Oszlopszintű REVOKE is: ha korábban oszlopra adott jog lett volna.
  REVOKE SELECT (employer_note) ON public.job_role_env_values FROM PUBLIC, anon, authenticated;
  EXECUTE format('GRANT SELECT (%s) ON public.job_role_env_values TO anon, authenticated', v_cols);
END $$;

GRANT SELECT ON public.job_role_env_values TO service_role;

-- A munkáltató saját belső megjegyzései (csak a saját munkakörére).
CREATE OR REPLACE FUNCTION public.vk_get_own_job_role_env_notes(p_job_role_id uuid)
RETURNS TABLE (sub_dimension_code text, employer_note text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT v.sub_dimension_code, v.employer_note
    FROM public.job_role_env_values v
    JOIN public.vk_job_roles jr ON jr.id = v.job_role_id
    JOIN public.vk_employers e  ON e.id = jr.vk_employer_id
   WHERE v.job_role_id = p_job_role_id
     AND e.owner_user_id = auth.uid()
     AND auth.uid() IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.vk_get_own_job_role_env_notes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_get_own_job_role_env_notes(uuid) TO authenticated, service_role;

COMMENT ON COLUMN public.job_role_env_values.employer_note IS
  'Belső munkáltatói megjegyzés. Nem publikus: anon/authenticated nem olvashatja (oszlopjog); a tulajdonos a vk_get_own_job_role_env_notes() RPC-vel éri el.';
