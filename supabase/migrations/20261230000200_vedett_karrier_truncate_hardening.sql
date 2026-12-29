-- Védett Karrier – F21 keményítés: TRUNCATE-jog visszavonása a Karrier tábláin (anon, authenticated).
-- ADDITÍV, IDEMPOTENS. Csak jogot VESZ EL, amelyet a Supabase alapértelmezett jogosztása adott; a PostgREST
-- TRUNCATE-et nem tesz elérhetővé, az alkalmazás nem használja – a változás védelmi mélységet ad (pl. egy jövőbeli
-- SECURITY INVOKER függvény vagy közvetlen DB-kapcsolat ellen). Közös platformtáblát (pl. profiles) NEM érint.
-- A visszafelé-kompatibilitást a 0a57e17 production kód tesztjei ezen a sémán igazolják.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'career_interests','career_profile_dimensions','career_profiles','industries','job_families','job_family_env_profile',
    'job_family_skills','job_role_env_values','skills','user_skills','work_preference_documents','vkmm_dimensions','vkmm_sub_dimensions'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE TRUNCATE ON public.%I FROM anon, authenticated', t);
    END IF;
  END LOOP;
  -- minden vk_ előtagú Karrier-tábla (a jövőben hozzáadottakat a migrációjuk REVOKE ALL-lal kezeli)
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND c.relname LIKE 'vk\_%' LOOP
    EXECUTE format('REVOKE TRUNCATE ON public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;

-- higiénia: a tömeges döntés (SECURITY INVOKER) keresési útvonala is pg_temp-pel zárul, mint a többi Karrier-függvényé
DO $$ BEGIN
  IF to_regprocedure('public.vk_validation_bulk_decide(uuid[], text, text, text)') IS NOT NULL THEN
    ALTER FUNCTION public.vk_validation_bulk_decide(uuid[], text, text, text) SET search_path = public, pg_temp;
  END IF;
END $$;
