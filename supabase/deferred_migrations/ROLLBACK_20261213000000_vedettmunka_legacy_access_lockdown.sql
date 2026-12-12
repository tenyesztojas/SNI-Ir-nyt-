-- ============================================================================
-- VISSZAÁLLÍTÁS – F2 legacy lockdown (20261213000000). Csak tulajdonosi döntéssel, a F2 kódcommit
-- revertjével együtt futtasd. A táblaszintű jogokat a Supabase alapértelmezése szerint adja vissza; az
-- RLS-szabályok változatlanok voltak. A biztonsági hotfix (önjóváhagyási trigger, employer_note oszlopjog,
-- jóváhagyáshoz kötött írás) érintetlen marad, ezért a visszaállítás nem nyitja újra a javított hibákat.
-- ============================================================================
BEGIN;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['employers','job_posts','job_alerts','job_applications_log','job_reports',
                           'vm_admin_audit_log','vm_consent_log','vm_job_attributes','vm_job_attribute_values',
                           'vm_work_profiles'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO anon, authenticated', t);
      EXECUTE format('COMMENT ON TABLE public.%I IS NULL', t);
    END IF;
  END LOOP;
END $$;
COMMIT;
