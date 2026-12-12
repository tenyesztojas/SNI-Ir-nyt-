-- ============================================================================
-- Regressziós teszt – VK írás jóváhagyás nélkül, régi tulajdonmodell (20261211000060)
-- ELDOBHATÓ, HELYI Postgres; soha ne futtasd hosztolt projekten.
-- Futtató: supabase/tests/security/run_legacy_write_approval_test.sh
-- :fixed = 0 → a hibát reprodukálni kell; :fixed = 1 → a megkerülésnek el kell buknia.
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
CREATE OR REPLACE FUNCTION t.expect_ok(p_sql text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'PASS: %', p_label;
EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'FAIL: % – % %', p_label, SQLSTATE, SQLERRM; END $$;
CREATE OR REPLACE FUNCTION t.expect_value(p_sql text, p_expected text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN EXECUTE p_sql INTO v;
  IF v IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'FAIL: % – expected %, got %', p_label, p_expected, v; END IF;
  RAISE NOTICE 'PASS: % (%)', p_label, v;
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO anon, authenticated, service_role;

INSERT INTO auth.users(id, email) VALUES
  ('51000000-0000-4000-8000-000000000051', 'pending-legacy@example.test'),
  ('52000000-0000-4000-8000-000000000052', 'approved-legacy@example.test');
INSERT INTO public.profiles(id, role) VALUES
  ('51000000-0000-4000-8000-000000000051', 'user'),
  ('52000000-0000-4000-8000-000000000052', 'user');
INSERT INTO public.employers(id, user_id, company_name, address, contact_name, contact_email, status) VALUES
  ('53000000-0000-4000-8000-000000000053', '51000000-0000-4000-8000-000000000051', 'Függő Szintetikus Kft', 'x', 'x', 'pending-legacy@example.test', 'pending_review'),
  ('54000000-0000-4000-8000-000000000054', '52000000-0000-4000-8000-000000000052', 'Jóváhagyott Szintetikus Kft', 'x', 'x', 'approved-legacy@example.test', 'approved');

SET ROLE authenticated;
\if :fixed
  SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000051', false);
  SELECT t.expect_error($$INSERT INTO public.vk_job_roles(employer_id, title_hu, status) VALUES ('53000000-0000-4000-8000-000000000053', 'Önpublikált', 'active')$$, 'row-level security', 'JAVÍTVA függő munkáltató: munkakör tiltott');
  SELECT t.expect_error($$INSERT INTO public.vk_employer_workplaces(employer_id, name_hu) VALUES ('53000000-0000-4000-8000-000000000053', 'Telephely')$$, 'row-level security', 'JAVÍTVA függő munkáltató: telephely tiltott');
  SELECT set_config('request.jwt.claim.sub', '52000000-0000-4000-8000-000000000052', false);
  SELECT t.expect_ok($$INSERT INTO public.vk_job_roles(id, employer_id, title_hu, status) VALUES ('55000000-0000-4000-8000-000000000055', '54000000-0000-4000-8000-000000000054', 'Jóváhagyott munkakör', 'draft')$$, 'JAVÍTVA jóváhagyott munkáltató: munkakör továbbra is létrehozható');
  SELECT t.expect_ok($$INSERT INTO public.vk_opportunities(employer_id, job_role_id, description_hu, application_method, application_email) VALUES ('54000000-0000-4000-8000-000000000054', '55000000-0000-4000-8000-000000000055', 'x', 'EMAIL', 'approved-legacy@example.test')$$, 'JAVÍTVA jóváhagyott munkáltató: lehetőség továbbra is létrehozható');
  RESET ROLE;
  -- Felfüggesztés után a jóváhagyott munkáltató sem írhat
  UPDATE public.employers SET status = 'suspended' WHERE id = '54000000-0000-4000-8000-000000000054';
  SET ROLE authenticated;
  SELECT set_config('request.jwt.claim.sub', '52000000-0000-4000-8000-000000000052', false);
  SELECT t.expect_value($$WITH u AS (UPDATE public.vk_job_roles SET status = 'active' WHERE id = '55000000-0000-4000-8000-000000000055' RETURNING 1) SELECT count(*)::text FROM u$$, '0', 'JAVÍTVA felfüggesztett munkáltató: munkakör nem aktiválható');
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_job_roles WHERE id = '55000000-0000-4000-8000-000000000055'$$, '1', 'JAVÍTVA felfüggesztett munkáltató: saját sor olvasható marad');
  RESET ROLE;
  DO $$ BEGIN RAISE NOTICE 'ALL LEGACY WRITE APPROVAL TESTS PASSED (fixed)'; END $$;
\else
  SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000051', false);
  SELECT t.expect_ok($$INSERT INTO public.vk_job_roles(id, employer_id, title_hu, status) VALUES ('56000000-0000-4000-8000-000000000056', '53000000-0000-4000-8000-000000000053', 'Önpublikált', 'active')$$, 'HIBA REPRODUKÁLVA: függő munkáltató aktív munkakört hoz létre');
  RESET ROLE;
  SET ROLE anon;
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_job_roles WHERE id = '56000000-0000-4000-8000-000000000056'$$, '1', 'HIBA REPRODUKÁLVA: a jóvá nem hagyott munkakör nyilvánosan látszik');
  RESET ROLE;
  DO $$ BEGIN RAISE NOTICE 'LEGACY WRITE WITHOUT APPROVAL REPRODUCED (unfixed)'; END $$;
\endif
