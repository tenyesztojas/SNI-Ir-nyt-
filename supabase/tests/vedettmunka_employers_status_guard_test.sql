-- ============================================================================
-- Regressziós teszt – régi employers önjóváhagyás (20261211000000)
-- ELDOBHATÓ, HELYI Postgres; soha ne futtasd hosztolt projekten.
-- Futtató: supabase/tests/vedett-karrier/run_security_tests.sh
--
-- Változó: :fixed = 0 → a javítás ELŐTTI állapot (a hibát reprodukálni kell)
--          :fixed = 1 → a javítás UTÁNI állapot (a megkerülésnek el kell buknia)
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
  ('31000000-0000-4000-8000-000000000031', 'vm-employer@example.test'),
  ('32000000-0000-4000-8000-000000000032', 'vm-employer2@example.test'),
  ('3a000000-0000-4000-8000-00000000003a', 'vm-admin@example.test');
INSERT INTO public.profiles(id, role) VALUES
  ('31000000-0000-4000-8000-000000000031', 'user'),
  ('32000000-0000-4000-8000-000000000032', 'user'),
  ('3a000000-0000-4000-8000-00000000003a', 'admin');

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '31000000-0000-4000-8000-000000000031', false);
SELECT t.expect_ok($$INSERT INTO public.employers(id, user_id, company_name, address, contact_name, contact_email)
  VALUES ('33000000-0000-4000-8000-000000000033', '31000000-0000-4000-8000-000000000031', 'Szintetikus Kft', 'Teszt u. 1.', 'Teszt', 'vm-employer@example.test')$$,
  'munkáltató: normál regisztráció (pending_review) működik');

\if :fixed
  SELECT t.expect_error($$UPDATE public.employers SET status = 'approved' WHERE user_id = '31000000-0000-4000-8000-000000000031'$$,
    'only be changed by an administrator', 'JAVÍTVA: saját státusz approved-ra állítása tiltott');
  SELECT t.expect_error($$UPDATE public.employers SET admin_note = 'jóváhagyva' WHERE user_id = '31000000-0000-4000-8000-000000000031'$$,
    'only be changed by an administrator', 'JAVÍTVA: admin_note írása tiltott');
  SELECT set_config('request.jwt.claim.sub', '32000000-0000-4000-8000-000000000032', false);
  SELECT t.expect_error($$INSERT INTO public.employers(user_id, company_name, address, contact_name, contact_email, status)
    VALUES ('32000000-0000-4000-8000-000000000032', 'Önjóváhagyó Kft', 'x', 'x', 'x@example.test', 'approved')$$,
    'must start as pending_review', 'JAVÍTVA: approved státuszú regisztráció tiltott');
  SELECT set_config('request.jwt.claim.sub', '31000000-0000-4000-8000-000000000031', false);
  SELECT t.expect_ok($$UPDATE public.employers SET company_name = 'Szintetikus Kft (javított)' WHERE user_id = '31000000-0000-4000-8000-000000000031'$$,
    'JAVÍTVA: saját üzleti adat módosítása továbbra is működik');
  RESET ROLE;
  SELECT t.expect_value($$SELECT status FROM public.employers WHERE id = '33000000-0000-4000-8000-000000000033'$$, 'pending_review', 'JAVÍTVA: a státusz változatlan maradt');

  -- Admin (authenticated + profiles.role = admin) továbbra is dönthet
  SET ROLE authenticated;
  SELECT set_config('request.jwt.claim.sub', '3a000000-0000-4000-8000-00000000003a', false);
  SELECT t.expect_ok($$UPDATE public.employers SET status = 'approved', admin_note = 'ok' WHERE id = '33000000-0000-4000-8000-000000000033'$$,
    'JAVÍTVA: admin jóváhagyása működik');
  RESET ROLE;
  -- Szerveroldali admin művelet (service_role) továbbra is működik
  SET ROLE service_role;
  SELECT t.expect_ok($$UPDATE public.employers SET status = 'suspended' WHERE id = '33000000-0000-4000-8000-000000000033'$$,
    'JAVÍTVA: service_role (admin server action) státuszváltása működik');
  RESET ROLE;
  -- Felfüggesztett munkáltató sem állíthatja vissza magát
  SET ROLE authenticated;
  SELECT set_config('request.jwt.claim.sub', '31000000-0000-4000-8000-000000000031', false);
  SELECT t.expect_error($$UPDATE public.employers SET status = 'approved' WHERE user_id = '31000000-0000-4000-8000-000000000031'$$,
    'only be changed by an administrator', 'JAVÍTVA: felfüggesztett munkáltató nem állíthatja vissza magát');
  RESET ROLE;
  DO $$ BEGIN RAISE NOTICE 'ALL LEGACY EMPLOYER GUARD TESTS PASSED (fixed)'; END $$;
\else
  SELECT t.expect_ok($$UPDATE public.employers SET status = 'approved' WHERE user_id = '31000000-0000-4000-8000-000000000031'$$,
    'HIBA REPRODUKÁLVA: munkáltató saját magát jóváhagyja');
  RESET ROLE;
  SELECT t.expect_value($$SELECT status FROM public.employers WHERE id = '33000000-0000-4000-8000-000000000033'$$, 'approved', 'HIBA REPRODUKÁLVA: a státusz approved lett');
  SET ROLE authenticated;
  SELECT set_config('request.jwt.claim.sub', '32000000-0000-4000-8000-000000000032', false);
  SELECT t.expect_ok($$INSERT INTO public.employers(user_id, company_name, address, contact_name, contact_email, status)
    VALUES ('32000000-0000-4000-8000-000000000032', 'Önjóváhagyó Kft', 'x', 'x', 'x@example.test', 'approved')$$,
    'HIBA REPRODUKÁLVA: approved státuszú regisztráció');
  RESET ROLE;
  DO $$ BEGIN RAISE NOTICE 'LEGACY EMPLOYER VULNERABILITY REPRODUCED (unfixed)'; END $$;
\endif
