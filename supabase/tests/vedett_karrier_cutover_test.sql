-- ============================================================================
-- Védett Karrier – F1.2 cutover tesztek (archiválás, kaszkádvédelem, átmeneti rés,
-- visszaállítás). ELDOBHATÓ, HELYI Postgres; soha ne futtasd hosztolt projekten.
-- Futtató: supabase/tests/vedett-karrier/run_vk_cutover_test.sh
-- :phase = A (cutover előtt) | B (cutover után) | C (visszaállítás után)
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

SELECT :'phase' = 'A' AS is_a, :'phase' = 'B' AS is_b, :'phase' = 'C' AS is_c \gset

\if :is_a
  -- Átmeneti állapot (hotfix + additív migráció, cutover előtt). A hotfix óta a régi úton
  -- csak JÓVÁHAGYOTT régi munkáltató írhat (ez a meglévő, jogosult működés); jóvá nem
  -- hagyott munkáltató nem. Az ajánlott telepítés az F1-et atomi egységként alkalmazza.
  SET ROLE authenticated;
  SELECT set_config('request.jwt.claim.sub', '11000000-0000-4000-8000-000000000011', false);
  SELECT t.expect_ok($$INSERT INTO public.vk_job_roles(id, employer_id, title_hu, status)
     VALUES ('16000000-0000-4000-8000-000000000016', '12000000-0000-4000-8000-000000000012', 'Átmeneti régi munkakör', 'active')$$,
     'ÁTMENETI ÁLLAPOT: jóváhagyott régi munkáltató a régi úton még írhat (F1 előtti, jogosult működés)');
  RESET ROLE;
  UPDATE public.employers SET status = 'pending_review' WHERE id = '12000000-0000-4000-8000-000000000012';
  SET ROLE authenticated;
  SELECT t.expect_error($$INSERT INTO public.vk_job_roles(employer_id, title_hu, status)
     VALUES ('12000000-0000-4000-8000-000000000012', 'Jóváhagyás nélkül', 'active')$$, 'row-level security',
     'ÁTMENETI ÁLLAPOT: jóvá nem hagyott régi munkáltató a hotfix óta nem írhat (fail-closed)');
  RESET ROLE;
  UPDATE public.employers SET status = 'approved' WHERE id = '12000000-0000-4000-8000-000000000012';
  SET ROLE anon;
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_job_roles WHERE employer_id IS NOT NULL$$, '2', 'ÁTMENETI ÁLLAPOT: a jóváhagyott régi munkáltató aktív munkakörei a régi szabály szerint publikusak');
  RESET ROLE;
  DO $$ BEGIN RAISE NOTICE 'PHASE A DONE'; END $$;
\endif

\if :is_b
  -- Archiválás: semmi nem törlődött, minden régi sor archivált
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_job_roles WHERE employer_id IS NOT NULL$$, '2', 'F1.2: a régi munkakörök megmaradtak (nincs törlés)');
  SELECT t.expect_value($$SELECT string_agg(status || '/' || legacy_archived_from_status, ',' ORDER BY id) FROM public.vk_job_roles WHERE legacy_archived_at IS NOT NULL$$, 'archived/active,archived/active', 'F1.2: munkakörök archiválva, előző állapot mentve');
  SELECT t.expect_value($$SELECT status || '/' || legacy_archived_from_status FROM public.vk_opportunities WHERE id = '15000000-0000-4000-8000-000000000015'$$, 'closed/active', 'F1.2: régi lehetőség lezárva, előző állapot mentve');
  SELECT t.expect_value($$SELECT is_active::text || '/' || legacy_archived_from_is_active::text FROM public.vk_employer_workplaces WHERE id = '14000000-0000-4000-8000-000000000014'$$, 'false/true', 'F1.2: régi telephely inaktív, előző állapot mentve');
  SELECT t.expect_value($$SELECT count(*)::text FROM public.job_role_env_values WHERE job_role_id = '13000000-0000-4000-8000-000000000013' AND employer_note IS NOT NULL$$, '1', 'F1.2: kapcsolódó környezeti érték és belső megjegyzés megmaradt');
  SELECT t.expect_value($$SELECT string_agg(DISTINCT confdeltype::text, ',') FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.employers'::regclass AND conrelid IN ('public.vk_employer_workplaces'::regclass,'public.vk_job_roles'::regclass,'public.vk_opportunities'::regclass)$$, 'n', 'F1.2: régi FK-k ON DELETE SET NULL (nincs kaszkádtörlés)');
  SELECT t.expect_value($$SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('vk_employer_workplaces','vk_job_roles','vk_opportunities','job_role_env_values') AND (coalesce(qual,'') || coalesce(with_check,'')) ~* '\memployers\M'$$, '0', 'F1.2: egyetlen VK-policy sem hivatkozik a régi employers táblára');
  SELECT t.expect_value($$SELECT count(*)::text FROM pg_views WHERE schemaname = 'public' AND definition ~* '\memployers\M' AND viewname LIKE 'vk%'$$, '0', 'F1.2: VK-nézet sem hivatkozik a régi employers táblára');

  SET ROLE anon;
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_job_roles$$, '0', 'F1.2 anon: archivált régi munkakör nem publikus');
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_opportunities$$, '0', 'F1.2 anon: lezárt régi lehetőség nem publikus');
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_public_job_role_env_values$$, '0', 'F1.2 anon: publikus nézet üres');
  RESET ROLE;

  SET ROLE authenticated;
  SELECT set_config('request.jwt.claim.sub', '11000000-0000-4000-8000-000000000011', false);
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_job_roles$$, '0', 'F1.2 régi munkáltató: nincs kerülő olvasási út');
  SELECT t.expect_error($$INSERT INTO public.vk_job_roles(employer_id, title_hu, status) VALUES ('12000000-0000-4000-8000-000000000012', 'Kerülőút', 'active')$$, 'row-level security|legacy employer binding is closed', 'F1.2 régi munkáltató: nincs kerülő írási út');
  SELECT t.expect_error($$INSERT INTO public.vk_employer_workplaces(employer_id, name_hu) VALUES ('12000000-0000-4000-8000-000000000012', 'Kerülőút')$$, 'row-level security|legacy employer binding is closed', 'F1.2 régi munkáltató: telephely sem hozható létre');
  RESET ROLE;

  -- Régi munkáltató törlése (pl. fióktörlés) – az archivált sorok megmaradnak
  DELETE FROM public.employers WHERE id = '12000000-0000-4000-8000-000000000012';
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_job_roles WHERE legacy_archived_at IS NOT NULL AND employer_id IS NULL$$, '2', 'F1.2: régi munkáltató törlése után is megmaradtak (employer_id NULL)');
  SELECT t.expect_value($$SELECT count(*)::text FROM public.job_role_env_values WHERE job_role_id = '13000000-0000-4000-8000-000000000013'$$, '1', 'F1.2: környezeti érték a munkáltató törlése után is megmaradt');
  SELECT t.expect_value($$SELECT count(*)::text FROM public.vk_compatibility_results WHERE job_role_id = '13000000-0000-4000-8000-000000000013'$$, '1', 'F1.2: munkavállalói kompatibilitási eredmény megmaradt');
  -- Új sor tulajdonos nélkül nem jöhet létre még szerveroldalon sem
  SELECT t.expect_error($$INSERT INTO public.vk_job_roles(title_hu, status) VALUES ('Tulajdonos nélkül', 'draft')$$, 'ck_vk_job_role_has_owner', 'F1.2: tulajdonos nélküli új munkakör (service szinten is) tiltott');
  DO $$ BEGIN RAISE NOTICE 'PHASE B DONE'; END $$;
\endif

\if :is_c
  SELECT t.expect_value($$SELECT string_agg(status, ',' ORDER BY id) FROM public.vk_job_roles WHERE legacy_archived_at IS NOT NULL$$, 'active,active', 'VISSZAÁLLÍTÁS: munkakörök eredeti állapota');
  SELECT t.expect_value($$SELECT status FROM public.vk_opportunities WHERE id = '15000000-0000-4000-8000-000000000015'$$, 'active', 'VISSZAÁLLÍTÁS: lehetőség eredeti állapota');
  SELECT t.expect_value($$SELECT is_active::text FROM public.vk_employer_workplaces WHERE id = '14000000-0000-4000-8000-000000000014'$$, 'true', 'VISSZAÁLLÍTÁS: telephely eredeti állapota');
  SELECT t.expect_value($$SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public' AND (coalesce(qual,'') || coalesce(with_check,'')) ~* '\memployers\M' AND tablename IN ('vk_employer_workplaces','vk_job_roles','vk_opportunities','job_role_env_values')$$, '9', 'VISSZAÁLLÍTÁS: mind a 9 régi policy visszakerült');
  SELECT t.expect_value($$SELECT string_agg(DISTINCT confdeltype::text, ',') FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.employers'::regclass AND conrelid IN ('public.vk_employer_workplaces'::regclass,'public.vk_job_roles'::regclass,'public.vk_opportunities'::regclass)$$, 'c', 'VISSZAÁLLÍTÁS: FK-k eredeti (CASCADE) viselkedése');
  SELECT t.expect_value($$SELECT count(*)::text FROM public.job_role_env_values$$, '1', 'VISSZAÁLLÍTÁS: adatvesztés nincs');
  -- A visszaállítás nem nyitja újra a hotfixszel javított sérülékenységeket
  SELECT t.expect_value($$SELECT count(*)::text FROM pg_trigger WHERE tgrelid = 'public.employers'::regclass AND tgname = 'trg_vm_employers_status_guard'$$, '1', 'VISSZAÁLLÍTÁS: az employers önjóváhagyás elleni trigger megmaradt');
  SELECT t.expect_value($$SELECT has_column_privilege('anon', 'public.job_role_env_values', 'employer_note', 'SELECT')::text$$, 'false', 'VISSZAÁLLÍTÁS: employer_note továbbra sem olvasható');
  SELECT t.expect_value($$SELECT count(*)::text FROM pg_policies WHERE policyname IN ('vk_employer_workplaces: employer_write_own','vk_job_roles: employer_write_own','job_role_env_values: employer_write_own','vk_opp_employer_own_insert','vk_opp_employer_own_update') AND (coalesce(qual,'') || coalesce(with_check,'')) ~* 'approved'$$, '5', 'VISSZAÁLLÍTÁS: a régi írási policyk a javított (jóváhagyást követelő) változatban térnek vissza');
  UPDATE public.employers SET status = 'pending_review' WHERE id = '12000000-0000-4000-8000-000000000012';
  SET ROLE authenticated;
  SELECT set_config('request.jwt.claim.sub', '11000000-0000-4000-8000-000000000011', false);
  SELECT t.expect_error($$INSERT INTO public.vk_job_roles(employer_id, title_hu, status) VALUES ('12000000-0000-4000-8000-000000000012', 'x', 'active')$$, 'row-level security', 'VISSZAÁLLÍTÁS után: jóvá nem hagyott régi munkáltató nem írhat');
  SELECT t.expect_error($$UPDATE public.employers SET status = 'approved' WHERE id = '12000000-0000-4000-8000-000000000012'$$, 'only be changed by an administrator', 'VISSZAÁLLÍTÁS után: önjóváhagyás továbbra is tiltott');
  RESET ROLE;
  DO $$ BEGIN RAISE NOTICE 'PHASE C DONE'; END $$;
\endif
