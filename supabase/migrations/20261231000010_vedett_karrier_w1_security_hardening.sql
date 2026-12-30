-- =============================================================================
-- F41 – Védett Karrier biztonsági keményítés a W1 RLS-audit alapján (ADDITÍV, IDEMPOTENS; csak jogot vesz el,
-- illetve keresési útvonalat zár; adatot és üzleti logikát nem módosít).
-- Bizonyíték: scripts/vk-test-env/w1-rls-audit.mjs (előtte P1 = 6, utána P1 = 0), docs/vedett-karrier/launch/SECURITY_EVIDENCE.md
--
--  1. SECURITY DEFINER függvények search_path-e 'public, pg_temp' (eddig 'public': a pg_temp implicit ELŐRE kerül,
--     így egy ideiglenes tábla elfedhetné a sémabeli táblát): vk_is_validation_expert, vk_validation_decision_guard,
--     vk_validation_decision_log.
--  2. TRUNCATE / REFERENCES / TRIGGER visszavonása anon/authenticated-től a Karrier NÉZETEIN is (a 20261230000200
--     csak a táblákat fedte): vk_public_job_role_env_values, vk_validation_current_decisions, és minden vk_ nézet.
--  3. anon írási jog (INSERT/UPDATE/DELETE) visszavonása a Karrier tábláin: az alkalmazás anonként sosem ír, a
--     meglévő policyk anonnál teljesíthetetlenek (auth.uid() / service_role) – a visszavonás védelmi mélység.
--     A REFERENCES/TRIGGER jogok anon/authenticated-től is visszavonva (PostgREST nem használja).
-- Közös platformtáblát (profiles stb.) és más modult NEM érint.
-- =============================================================================
DO $$
DECLARE f text; t record;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.vk_is_validation_expert()', 'public.vk_validation_decision_guard()', 'public.vk_validation_decision_log()'] LOOP
    IF to_regprocedure(f) IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', f);
    END IF;
  END LOOP;

  FOR t IN SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
              AND (c.relname ~ '^(vk_|vkmm_)' OR c.relname IN ('career_profiles', 'career_profile_dimensions', 'career_interests', 'user_skills',
                   'work_preference_documents', 'job_role_env_values', 'job_families', 'job_family_env_profile', 'job_family_skills', 'skills', 'industries')) LOOP
    EXECUTE format('REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.%I FROM anon, authenticated', t.relname);
    IF t.relkind IN ('r', 'p', 'v') THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON public.%I FROM anon', t.relname);
    END IF;
  END LOOP;
END $$;
