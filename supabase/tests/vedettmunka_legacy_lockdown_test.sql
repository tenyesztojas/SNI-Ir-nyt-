-- F2 – régi VédettMunka hozzáférés-lezárás regressziós tesztje (ELDOBHATÓ, HELYI Postgres).
-- :phase = before | after | rollback
\set ON_ERROR_STOP 1
CREATE SCHEMA IF NOT EXISTS t;
GRANT USAGE ON SCHEMA t TO anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION t.can(p_role text, p_tab text, p_priv text) RETURNS boolean LANGUAGE sql AS
$$ SELECT has_table_privilege(p_role, 'public.' || p_tab, p_priv) $$;
DO $$
DECLARE
  phase text := current_setting('t.phase');
  tabs text[] := ARRAY['employers','job_posts','job_alerts','job_applications_log','job_reports',
                       'vm_admin_audit_log','vm_consent_log','vm_job_attributes','vm_job_attribute_values','vm_work_profiles'];
  tb text; r text; p text; n_open int := 0;
BEGIN
  FOREACH tb IN ARRAY tabs LOOP
    IF to_regclass('public.' || tb) IS NULL THEN RAISE EXCEPTION 'FAIL: hiányzó tábla a tesztben: %', tb; END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      FOREACH p IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
        IF t.can(r, tb, p) THEN n_open := n_open + 1; END IF;
      END LOOP;
    END LOOP;
    IF NOT t.can('service_role', tb, 'SELECT') THEN RAISE EXCEPTION 'FAIL: service_role nem olvashatja: %', tb; END IF;
  END LOOP;
  IF phase = 'before' THEN
    IF n_open = 0 THEN RAISE EXCEPTION 'FAIL: a lezárás előtt is zárt (a teszt nem reprodukál)'; END IF;
    RAISE NOTICE 'REPRODUCED: lezárás előtt % kliensjog nyitott a régi táblákon', n_open;
  ELSIF phase = 'after' THEN
    IF n_open > 0 THEN RAISE EXCEPTION 'FAIL: lezárás után % kliensjog maradt', n_open; END IF;
    RAISE NOTICE 'PASS: anon/authenticated semmilyen jogot nem kap a 10 régi táblán; service_role olvas';
  ELSE
    IF n_open = 0 THEN RAISE EXCEPTION 'FAIL: a visszaállítás nem adta vissza a jogokat'; END IF;
    RAISE NOTICE 'PASS: visszaállítás után a táblajogok visszaálltak (% db)', n_open;
  END IF;
END $$;
-- Adatmegőrzés: a sorok megmaradnak
DO $$ BEGIN
  IF (SELECT count(*) FROM public.employers) < 1 THEN RAISE EXCEPTION 'FAIL: adat elveszett'; END IF;
  RAISE NOTICE 'PASS: a régi adatok megmaradtak';
END $$;
-- Hotfix-védelem (a visszaállítás után is)
DO $$ BEGIN
  IF current_setting('t.phase') <> 'before' AND NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.employers'::regclass AND tgname = 'trg_vm_employers_status_guard') THEN
    RAISE EXCEPTION 'FAIL: a hotfix trigger hiányzik';
  END IF;
  IF current_setting('t.phase') <> 'before' THEN RAISE NOTICE 'PASS: a hotfix önjóváhagyási trigger megvan'; END IF;
END $$;
