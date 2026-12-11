-- ============================================================================
-- Regressziós teszt – job_role_env_values.employer_note szivárgás (20261211000100)
-- ELDOBHATÓ, HELYI Postgres; soha ne futtasd hosztolt projekten.
-- Futtató: supabase/tests/security/run_env_note_privacy_test.sh
-- :fixed = 0 → a hibát reprodukálni kell; :fixed = 1 → a hozzáférésnek el kell buknia.
-- ============================================================================
\set ON_ERROR_STOP 1
CREATE SCHEMA IF NOT EXISTS t;
GRANT USAGE ON SCHEMA t TO anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION t.expect_error(p_sql text, p_pattern text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM ~* p_pattern OR SQLSTATE ~* p_pattern THEN RAISE NOTICE 'PASS: % (%)', p_label, SQLERRM; RETURN; END IF;
    RAISE EXCEPTION 'FAIL: % – unexpected error: % %', p_label, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FAIL: % – expected an error, statement succeeded', p_label;
END $$;
CREATE OR REPLACE FUNCTION t.expect_value(p_sql text, p_expected text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN EXECUTE p_sql INTO v;
  IF v IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'FAIL: % – expected %, got %', p_label, p_expected, v; END IF;
  RAISE NOTICE 'PASS: % (%)', p_label, v;
END $$;
CREATE OR REPLACE FUNCTION t.expect_ok(p_sql text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'PASS: %', p_label;
EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'FAIL: % – % %', p_label, SQLSTATE, SQLERRM; END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO anon, authenticated, service_role;

-- Szintetikus szereplők: jóváhagyott munkáltató (owner), másik felhasználó (other)
INSERT INTO auth.users(id, email) VALUES
  ('41000000-0000-4000-8000-000000000041', 'note-owner@example.test'),
  ('42000000-0000-4000-8000-000000000042', 'note-other@example.test');
INSERT INTO public.profiles(id, role) VALUES
  ('41000000-0000-4000-8000-000000000041', 'user'),
  ('42000000-0000-4000-8000-000000000042', 'user');
-- A munkáltatói rekord jóváhagyott állapotát a teszt-előkészítés állítja be (superuser, RPC-jelzővel).
SELECT set_config('vk.employer_status_rpc', 'on', false);
INSERT INTO public.vk_employers(id, owner_user_id, organization_name, contact_email, status)
VALUES ('43000000-0000-4000-8000-000000000043', '41000000-0000-4000-8000-000000000041', 'Szintetikus Megjegyzés Kft', 'note-owner@example.test', 'approved');
SELECT set_config('vk.employer_status_rpc', 'off', false);
INSERT INTO public.vk_job_roles(id, vk_employer_id, title_hu, status)
VALUES ('44000000-0000-4000-8000-000000000044', '43000000-0000-4000-8000-000000000043', 'Szintetikus munkakör', 'active');
INSERT INTO public.job_role_env_values(job_role_id, sub_dimension_code, ordinal_value, employer_note, public_context_note)
SELECT '44000000-0000-4000-8000-000000000044', code, 3, 'BELSO-TITOK', 'publikus kontextus'
FROM public.vkmm_sub_dimensions WHERE comparison_type IN ('HIGHER_IS_MORE_DEMANDING','RANGE_PREFERENCE') ORDER BY code LIMIT 1;

\if :fixed
  SET ROLE anon;
  SELECT t.expect_error($$SELECT employer_note FROM public.job_role_env_values$$, 'permission denied', 'JAVÍTVA anon: employer_note oszlop nem olvasható');
  SELECT t.expect_error($$SELECT * FROM public.job_role_env_values$$, 'permission denied', 'JAVÍTVA anon: select * (PostgREST alapértelmezés) elutasítva');
  SELECT t.expect_value($$SELECT public_context_note FROM public.job_role_env_values LIMIT 1$$, 'publikus kontextus', 'JAVÍTVA anon: publikus oszlopok továbbra is olvashatók');
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_public_job_role_env_values$$, '1', 'JAVÍTVA anon: publikus nézet működik');
  SELECT t.expect_error($$SELECT * FROM public.vk_get_own_job_role_env_notes('44000000-0000-4000-8000-000000000044')$$, 'permission denied', 'JAVÍTVA anon: tulajdonosi RPC tiltott');
  RESET ROLE;
  SET ROLE authenticated;
  SELECT set_config('request.jwt.claim.sub', '42000000-0000-4000-8000-000000000042', false);
  SELECT t.expect_error($$SELECT employer_note FROM public.job_role_env_values$$, 'permission denied', 'JAVÍTVA más felhasználó: employer_note nem olvasható');
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_get_own_job_role_env_notes('44000000-0000-4000-8000-000000000044')$$, '0', 'JAVÍTVA más felhasználó: tulajdonosi RPC üres');
  SELECT t.expect_error($$SELECT 1 FROM public.job_role_env_values WHERE employer_note = 'BELSO-TITOK'$$, 'permission denied', 'JAVÍTVA más felhasználó: szűrés employer_note-ra sem megy');
  SELECT set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000041', false);
  SELECT t.expect_value($$SELECT employer_note FROM public.vk_get_own_job_role_env_notes('44000000-0000-4000-8000-000000000044')$$, 'BELSO-TITOK', 'JAVÍTVA tulajdonos: saját megjegyzés RPC-vel olvasható');
  -- A kód útvonala: upsert employer_note NÉLKÜL, majd külön UPDATE a megjegyzésre.
  SELECT t.expect_ok($$INSERT INTO public.job_role_env_values(job_role_id, sub_dimension_code, ordinal_value)
     SELECT '44000000-0000-4000-8000-000000000044', code, 2 FROM public.vkmm_sub_dimensions
      WHERE comparison_type IN ('HIGHER_IS_MORE_DEMANDING','RANGE_PREFERENCE') ORDER BY code OFFSET 1 LIMIT 1
     ON CONFLICT (job_role_id, sub_dimension_code) DO UPDATE SET ordinal_value = EXCLUDED.ordinal_value$$,
     'JAVÍTVA tulajdonos: érték upsert (employer_note nélkül) működik');
  SELECT t.expect_ok($$UPDATE public.job_role_env_values SET employer_note = 'uj-megjegyzes'
     WHERE job_role_id = '44000000-0000-4000-8000-000000000044' AND ordinal_value = 2$$,
     'JAVÍTVA tulajdonos: megjegyzés írása külön UPDATE-tel működik');
  SELECT t.expect_error($$INSERT INTO public.job_role_env_values(job_role_id, sub_dimension_code, ordinal_value, employer_note)
     SELECT '44000000-0000-4000-8000-000000000044', code, 2, 'x' FROM public.vkmm_sub_dimensions
      WHERE comparison_type IN ('HIGHER_IS_MORE_DEMANDING','RANGE_PREFERENCE') ORDER BY code LIMIT 1
     ON CONFLICT (job_role_id, sub_dimension_code) DO UPDATE SET employer_note = EXCLUDED.employer_note$$,
     'permission denied', 'JAVÍTVA: employer_note-ot az upsert nem írhatja (SELECT-jog kellene) – ezért a kód külön UPDATE-et használ');
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_get_own_job_role_env_notes('44000000-0000-4000-8000-000000000044') WHERE employer_note IS NOT NULL$$, '2', 'JAVÍTVA tulajdonos: mindkét megjegyzés visszaolvasható');
  SELECT t.expect_error($$INSERT INTO public.job_role_env_values(job_role_id, sub_dimension_code, ordinal_value, employer_note)
     SELECT '44000000-0000-4000-8000-000000000044', code, 2, 'x' FROM public.vkmm_sub_dimensions
      WHERE comparison_type IN ('HIGHER_IS_MORE_DEMANDING','RANGE_PREFERENCE') ORDER BY code OFFSET 2 LIMIT 1 RETURNING *$$,
     'permission denied', 'JAVÍTVA tulajdonos: RETURNING * sem szivárogtat (ezért a kód nem kér vissza)');
  RESET ROLE;
  SET ROLE service_role;
  SELECT t.expect_value($$SELECT count(*)::text FROM public.job_role_env_values WHERE employer_note IS NOT NULL$$, '2', 'JAVÍTVA service_role: szerveroldali hozzáférés változatlan');
  RESET ROLE;
  DO $$ BEGIN RAISE NOTICE 'ALL EMPLOYER_NOTE PRIVACY TESTS PASSED (fixed)'; END $$;
\else
  SET ROLE anon;
  SELECT t.expect_value($$SELECT employer_note FROM public.job_role_env_values LIMIT 1$$, 'BELSO-TITOK', 'HIBA REPRODUKÁLVA anon: belső megjegyzés olvasható');
  RESET ROLE;
  SET ROLE authenticated;
  SELECT set_config('request.jwt.claim.sub', '42000000-0000-4000-8000-000000000042', false);
  SELECT t.expect_value($$SELECT employer_note FROM public.job_role_env_values LIMIT 1$$, 'BELSO-TITOK', 'HIBA REPRODUKÁLVA más felhasználó: belső megjegyzés olvasható');
  RESET ROLE;
  DO $$ BEGIN RAISE NOTICE 'EMPLOYER_NOTE LEAK REPRODUCED (unfixed)'; END $$;
\endif
