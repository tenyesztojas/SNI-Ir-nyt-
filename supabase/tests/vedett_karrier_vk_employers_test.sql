-- ============================================================================
-- Védett Karrier – F1 jogosultsági tesztek (vk_employers)
--
-- ELDOBHATÓ, HELYI Postgres-adatbázison futtatandó, Supabase-szerű stubbal.
-- SOHA ne futtasd hosztolt (teszt vagy éles) Supabase-projekten.
--
-- Előfeltétel: a stub és a VK-migrációk már alkalmazva (lásd a futtató scriptet:
-- supabase/tests/vedett-karrier/run_vk_employers_test.sh).
-- Kimenet: minden ellenőrzés "PASS: …" NOTICE; az első hiba EXCEPTION-nel megáll.
-- ============================================================================

\set ON_ERROR_STOP 1
SET client_min_messages = notice;

-- ─────────────────────────────────────────────────────────────────────────────
-- Tesztsegédek (nem SECURITY DEFINER: a hívó szerepkörével futnak)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE SCHEMA t;
GRANT USAGE ON SCHEMA t TO anon, authenticated, service_role;

CREATE FUNCTION t.expect_error(p_sql text, p_pattern text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM ~* p_pattern OR SQLSTATE ~* p_pattern THEN
      RAISE NOTICE 'PASS: % (% %)', p_label, SQLSTATE, SQLERRM;
      RETURN;
    END IF;
    RAISE EXCEPTION 'FAIL: % – unexpected error: % %', p_label, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FAIL: % – expected an error, statement succeeded', p_label;
END $$;

CREATE FUNCTION t.expect_rows(p_sql text, p_expected bigint, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  EXECUTE 'SELECT count(*) FROM (' || p_sql || ') q' INTO v;
  IF v IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'FAIL: % – expected % rows, got %', p_label, p_expected, v;
  END IF;
  RAISE NOTICE 'PASS: % (% rows)', p_label, v;
END $$;

CREATE FUNCTION t.expect_ok(p_sql text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE NOTICE 'PASS: %', p_label;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'FAIL: % – % %', p_label, SQLSTATE, SQLERRM;
END $$;

-- Írási kísérlet, amely RLS miatt 0 sort érint (UPDATE/DELETE): hibát nem ad.
CREATE FUNCTION t.expect_affected(p_sql text, p_expected bigint, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v = ROW_COUNT;
  IF v IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'FAIL: % – expected % affected rows, got %', p_label, p_expected, v;
  END IF;
  RAISE NOTICE 'PASS: % (% affected)', p_label, v;
END $$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- Fiktív felhasználók
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO auth.users(id, email) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'pending@example.test'),
  ('b0000000-0000-4000-8000-000000000002', 'approved@example.test'),
  ('c0000000-0000-4000-8000-000000000003', 'rejected@example.test'),
  ('d0000000-0000-4000-8000-000000000004', 'suspended@example.test'),
  ('e0000000-0000-4000-8000-000000000005', 'other-approved@example.test'),
  ('f0000000-0000-4000-8000-000000000006', 'plain-user@example.test'),
  ('aa000000-0000-4000-8000-0000000000aa', 'admin@example.test');
INSERT INTO public.profiles(id, role) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'user'),
  ('b0000000-0000-4000-8000-000000000002', 'user'),
  ('c0000000-0000-4000-8000-000000000003', 'user'),
  ('d0000000-0000-4000-8000-000000000004', 'user'),
  ('e0000000-0000-4000-8000-000000000005', 'user'),
  ('f0000000-0000-4000-8000-000000000006', 'user'),
  ('aa000000-0000-4000-8000-0000000000aa', 'admin');

-- A régi (legacy) munkáltató (11…/12…) és a régi VK-munkakör (13…) a cutover ELŐTT jön létre
-- (vedett_karrier_legacy_seed.sql), ahogy élesben; itt már az archivált állapotot ellenőrizzük.

-- Egy munkavállalói kompatibilitási eredmény (a sima felhasználóé).
INSERT INTO public.vk_compatibility_results(user_id, career_profile_id, career_profile_version_hash,
  job_role_id, job_role_profile_version_hash)
VALUES ('f0000000-0000-4000-8000-000000000006', gen_random_uuid(), 'h1',
        '13000000-0000-4000-8000-000000000013', 'h2');

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Bejelentkezés nélküli hozzáférés (anon)
-- ─────────────────────────────────────────────────────────────────────────────
SET ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT t.expect_error('SELECT * FROM public.vk_employers', 'permission denied', 'anon: vk_employers olvasás tiltott');
SELECT t.expect_error('SELECT * FROM public.vk_employer_status_events', 'permission denied', 'anon: auditnapló olvasás tiltott');
SELECT t.expect_error($$INSERT INTO public.vk_employers(owner_user_id, organization_name, contact_email) VALUES ('f0000000-0000-4000-8000-000000000006','X Kft','x@example.test')$$, 'permission denied', 'anon: regisztráció tiltott');
SELECT t.expect_error($$SELECT public.vk_admin_set_employer_status('a0000000-0000-4000-8000-000000000001','approved',NULL)$$, 'permission denied', 'anon: admin RPC tiltott');
SELECT t.expect_error($$SELECT public.vk_employer_resubmit('X Kft','x@example.test',NULL)$$, 'permission denied', 'anon: resubmit RPC tiltott');
SELECT t.expect_rows('SELECT * FROM public.vk_compatibility_results', 0, 'anon: kompatibilitási eredmények nem láthatók');
RESET ROLE;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Regisztráció (authenticated)
-- ─────────────────────────────────────────────────────────────────────────────
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000001', false);
SELECT t.expect_ok($$INSERT INTO public.vk_employers(owner_user_id, organization_name, contact_email) VALUES ('a0000000-0000-4000-8000-000000000001','Függő Teszt Kft','pending@example.test')$$, 'A: saját regisztráció pending állapotban');
SELECT t.expect_rows($$SELECT * FROM public.vk_employers WHERE status = 'pending'$$, 1, 'A: saját rekord látható, pending');
SELECT t.expect_error($$INSERT INTO public.vk_employers(owner_user_id, organization_name, contact_email) VALUES ('a0000000-0000-4000-8000-000000000001','Második','p2@example.test')$$, 'duplicate key|unique', 'A: második regisztráció tiltott');

SELECT set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000006', false);
SELECT t.expect_error($$INSERT INTO public.vk_employers(owner_user_id, organization_name, contact_email, status) VALUES ('f0000000-0000-4000-8000-000000000006','Önjóváhagyó Kft','u@example.test','approved')$$, 'permission denied', 'kliensoldali státuszmanipuláció: approved beszúrás tiltott');
SELECT t.expect_error($$INSERT INTO public.vk_employers(owner_user_id, organization_name, contact_email) VALUES ('b0000000-0000-4000-8000-000000000002','Idegen nevében','u@example.test')$$, 'row-level security', 'más felhasználó azonosítójával regisztráció tiltott');
RESET ROLE;

-- Többi munkáltató regisztrációja a saját fiókjával
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('b0000000-0000-4000-8000-000000000002'::uuid, 'Jóváhagyott Teszt Kft', 'approved@example.test'),
    ('c0000000-0000-4000-8000-000000000003'::uuid, 'Elutasított Teszt Kft', 'rejected@example.test'),
    ('d0000000-0000-4000-8000-000000000004'::uuid, 'Felfüggesztett Teszt Kft', 'suspended@example.test'),
    ('e0000000-0000-4000-8000-000000000005'::uuid, 'Másik Teszt Kft', 'other@example.test'),
    ('aa000000-0000-4000-8000-0000000000aa'::uuid, 'Admin Saját Kft', 'admin@example.test')
  ) v(uid, name, mail) LOOP
    PERFORM set_config('request.jwt.claim.sub', r.uid::text, true);
    SET LOCAL ROLE authenticated;
    INSERT INTO public.vk_employers(owner_user_id, organization_name, contact_email)
    VALUES (r.uid, r.name, r.mail);
    RESET ROLE;
  END LOOP;
END $$;
-- Azonosító-térkép a tesztekhez (a szereplők egymás rekordját RLS miatt nem látják)
CREATE TABLE t.ids AS SELECT owner_user_id, id FROM public.vk_employers;
GRANT SELECT ON t.ids TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Jóváhagyásra váró munkáltató
-- ─────────────────────────────────────────────────────────────────────────────
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000001', false);
SELECT t.expect_error($$UPDATE public.vk_employers SET status = 'approved'$$, 'permission denied', 'pending: saját státusz módosítása tiltott (oszlopjog)');
SELECT t.expect_ok($$UPDATE public.vk_employers SET organization_name = 'Függő Teszt Kft (javított)'$$, 'pending: adatjavítás megengedett');
SELECT t.expect_error($$INSERT INTO public.vk_employer_workplaces(vk_employer_id, name_hu) SELECT id, 'Telephely' FROM public.vk_employers$$, 'row-level security', 'pending: telephely létrehozása tiltott');
SELECT t.expect_error($$INSERT INTO public.vk_job_roles(vk_employer_id, title_hu) SELECT id, 'Munkakör' FROM public.vk_employers$$, 'row-level security', 'pending: munkakör létrehozása tiltott');
SELECT t.expect_error($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers), 'approved', NULL)$$, 'not_admin', 'pending: önjóváhagyás RPC-vel tiltott');
SELECT t.expect_rows($$SELECT * FROM public.vk_employers$$, 1, 'pending: csak a saját munkáltatói rekord látható');
RESET ROLE;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Adminisztrátori döntések
-- ─────────────────────────────────────────────────────────────────────────────
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000006', false);
SELECT t.expect_error($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers LIMIT 1), 'approved', NULL)$$, 'not_admin|employer_not_found', 'jogosulatlan jóváhagyás (nem admin) tiltott');
SELECT t.expect_error($$SELECT public.vk_admin_set_employer_status((SELECT id FROM t.ids WHERE owner_user_id = 'b0000000-0000-4000-8000-000000000002'), 'approved', NULL)$$, 'not_admin', 'nem admin más munkáltató azonosítójával sem hagyhat jóvá');

SELECT set_config('request.jwt.claim.sub', 'aa000000-0000-4000-8000-0000000000aa', false);
SELECT t.expect_rows($$SELECT * FROM public.vk_employers$$, 6, 'admin: minden munkáltató látható');
SELECT t.expect_error($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'aa000000-0000-4000-8000-0000000000aa'), 'approved', NULL)$$, 'self_review_forbidden', 'admin: saját munkáltatói rekord jóváhagyása tiltott');
SELECT t.expect_error($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'c0000000-0000-4000-8000-000000000003'), 'rejected', 'rövid')$$, 'reason_required', 'admin: elutasítás indoklás nélkül tiltott');
SELECT t.expect_error($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'd0000000-0000-4000-8000-000000000004'), 'suspended', 'Felfüggesztés jóváhagyás előtt')$$, 'invalid_transition', 'admin: pending → suspended átmenet tiltott');
SELECT t.expect_error($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'b0000000-0000-4000-8000-000000000002'), 'pending', NULL)$$, 'invalid_status', 'admin: ismeretlen célállapot tiltott');
SELECT t.expect_error($$UPDATE public.vk_employers SET status = 'approved' WHERE owner_user_id = 'b0000000-0000-4000-8000-000000000002'$$, 'permission denied', 'admin: közvetlen státusz-UPDATE is tiltott (csak RPC)');
SELECT t.expect_ok($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'b0000000-0000-4000-8000-000000000002'), 'approved', NULL)$$, 'admin: B jóváhagyása');
SELECT t.expect_ok($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'e0000000-0000-4000-8000-000000000005'), 'approved', NULL)$$, 'admin: E jóváhagyása');
SELECT t.expect_ok($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'd0000000-0000-4000-8000-000000000004'), 'approved', NULL)$$, 'admin: D jóváhagyása (felfüggesztéshez)');
SELECT t.expect_ok($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'c0000000-0000-4000-8000-000000000003'), 'rejected', 'A megadott weboldal nem azonosítható.')$$, 'admin: C indokolt elutasítása');
SELECT t.expect_error($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'c0000000-0000-4000-8000-000000000003'), 'approved', NULL)$$, 'invalid_transition', 'admin: rejected → approved közvetlenül tiltott');
RESET ROLE;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Jóváhagyott munkáltató
-- ─────────────────────────────────────────────────────────────────────────────
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false);
SELECT t.expect_ok($$INSERT INTO public.vk_employer_workplaces(id, vk_employer_id, name_hu) SELECT '21000000-0000-4000-8000-000000000021', id, 'B telephely' FROM public.vk_employers$$, 'approved: telephely létrehozása');
SELECT t.expect_ok($$INSERT INTO public.vk_job_roles(id, vk_employer_id, workplace_id, title_hu) SELECT '22000000-0000-4000-8000-000000000022', id, '21000000-0000-4000-8000-000000000021', 'B munkakör' FROM public.vk_employers$$, 'approved: munkakör létrehozása (draft)');
SELECT t.expect_ok($$INSERT INTO public.job_role_env_values(job_role_id, sub_dimension_code, ordinal_value, employer_note) SELECT '22000000-0000-4000-8000-000000000022', code, 3, 'belső megjegyzés' FROM public.vkmm_sub_dimensions ORDER BY code LIMIT 1$$, 'approved: munkakörnyezeti érték mentése');
SELECT t.expect_affected($$UPDATE public.vk_job_roles SET status = 'active', published_at = now() WHERE id = '22000000-0000-4000-8000-000000000022'$$, 1, 'approved: munkakör aktiválása');
SELECT t.expect_ok($$INSERT INTO public.vk_opportunities(id, vk_employer_id, job_role_id, description_hu, application_method, application_url, status) SELECT '23000000-0000-4000-8000-000000000023', id, '22000000-0000-4000-8000-000000000022', 'Leírás', 'EXTERNAL_URL', 'https://example.test/jelentkezes', 'active' FROM public.vk_employers$$, 'approved: lehetőség létrehozása');
SELECT t.expect_error($$INSERT INTO public.vk_job_roles(vk_employer_id, employer_id, title_hu) SELECT id, '12000000-0000-4000-8000-000000000012', 'Vegyes' FROM public.vk_employers$$, 'row-level security|legacy employer binding is closed', 'approved: régi employer_id beállítása új sorban tiltott');
SELECT t.expect_error($$UPDATE public.vk_employers SET status = 'suspended'$$, 'permission denied', 'approved: saját státusz módosítása tiltott');
SELECT t.expect_affected($$UPDATE public.vk_employers SET organization_name = 'Átnevezett Kft'$$, 0, 'approved: cégadat módosítása új bírálat nélkül nem megy (0 sor)');
SELECT t.expect_rows($$SELECT * FROM public.vk_compatibility_results$$, 0, 'munkáltató: munkavállalói kompatibilitási eredmény nem látható');
SELECT t.expect_rows($$SELECT * FROM public.career_profiles$$, 0, 'munkáltató: munkavállalói karrierprofil nem látható');
SELECT t.expect_rows($$SELECT * FROM public.work_preference_documents$$, 0, 'munkáltató: preferencialap nem látható');
RESET ROLE;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Másik munkáltató adatainak elérése
-- ─────────────────────────────────────────────────────────────────────────────
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000005', false);
SELECT t.expect_rows($$SELECT * FROM public.vk_employers WHERE owner_user_id = 'b0000000-0000-4000-8000-000000000002'$$, 0, 'másik munkáltató: B fiókadatai nem láthatók');
SELECT t.expect_rows($$SELECT * FROM public.vk_employer_workplaces WHERE id = '21000000-0000-4000-8000-000000000021'$$, 0, 'másik munkáltató: B telephelye nem látható');
SELECT t.expect_affected($$UPDATE public.vk_job_roles SET title_hu = 'Eltérítve' WHERE id = '22000000-0000-4000-8000-000000000022'$$, 0, 'másik munkáltató: B munkaköre nem módosítható');
SELECT t.expect_affected($$UPDATE public.vk_opportunities SET status = 'closed' WHERE id = '23000000-0000-4000-8000-000000000023'$$, 0, 'másik munkáltató: B lehetősége nem zárható le');
SELECT t.expect_error($$INSERT INTO public.vk_job_roles(title_hu) VALUES ('Tulajdonos nélkül')$$, 'row-level security|ck_vk_job_role_has_owner', 'tulajdonos nélküli munkakör tiltott');
SELECT t.expect_error($$INSERT INTO public.vk_job_roles(vk_employer_id, title_hu) SELECT id, 'Idegen nevében' FROM t.ids WHERE owner_user_id = 'b0000000-0000-4000-8000-000000000002'$$, 'does not belong to the caller', 'másik munkáltató: B azonosítójával munkakör tiltott (közvetlen API-hívás)');
SELECT t.expect_error($$INSERT INTO public.vk_employer_workplaces(vk_employer_id, name_hu) SELECT id, 'Idegen telephely' FROM t.ids WHERE owner_user_id = 'b0000000-0000-4000-8000-000000000002'$$, 'does not belong to the caller', 'másik munkáltató: B azonosítójával telephely tiltott');
SELECT t.expect_error($$INSERT INTO public.vk_opportunities(vk_employer_id, job_role_id, description_hu, application_method, application_email) SELECT id, '22000000-0000-4000-8000-000000000022', 'x', 'EMAIL', 'x@example.test' FROM public.vk_employers$$, 'belongs to another employer|row-level security', 'másik munkáltató: B munkakörére lehetőség tiltott');
SELECT t.expect_error($$SELECT employer_note FROM public.job_role_env_values WHERE job_role_id = '22000000-0000-4000-8000-000000000022'$$, 'permission denied', 'F1.1: aktív munkakör employer_note mezője más munkáltatónak nem olvasható');
RESET ROLE;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Publikus láthatóság + felfüggesztett munkáltató
-- ─────────────────────────────────────────────────────────────────────────────
SET ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT t.expect_rows($$SELECT * FROM public.vk_job_roles WHERE id = '22000000-0000-4000-8000-000000000022'$$, 1, 'anon: jóváhagyott munkáltató aktív munkaköre látható');
SELECT t.expect_rows($$SELECT * FROM public.vk_opportunities WHERE id = '23000000-0000-4000-8000-000000000023'$$, 1, 'anon: jóváhagyott munkáltató aktív lehetősége látható');
SELECT t.expect_rows($$SELECT * FROM public.vk_public_job_role_env_values WHERE job_role_id = '22000000-0000-4000-8000-000000000022'$$, 1, 'anon: publikus nézet látja az értéket');
SELECT t.expect_rows($$SELECT * FROM public.vk_job_roles WHERE id = '13000000-0000-4000-8000-000000000013'$$, 0, 'F1.2 anon: az archivált régi munkakör nem publikus');
RESET ROLE;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aa000000-0000-4000-8000-0000000000aa', false);
SELECT t.expect_error($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'b0000000-0000-4000-8000-000000000002'), 'suspended', NULL)$$, 'reason_required', 'admin: felfüggesztés indoklás nélkül tiltott');
SELECT t.expect_ok($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'b0000000-0000-4000-8000-000000000002'), 'suspended', 'Bejelentés vizsgálata folyamatban.')$$, 'admin: B indokolt felfüggesztése');
RESET ROLE;

SET ROLE anon;
SELECT t.expect_rows($$SELECT * FROM public.vk_job_roles WHERE id = '22000000-0000-4000-8000-000000000022'$$, 0, 'anon: felfüggesztett munkáltató munkaköre rejtett');
SELECT t.expect_rows($$SELECT * FROM public.vk_opportunities WHERE id = '23000000-0000-4000-8000-000000000023'$$, 0, 'anon: felfüggesztett munkáltató lehetősége rejtett');
SELECT t.expect_rows($$SELECT * FROM public.vk_public_job_role_env_values WHERE job_role_id = '22000000-0000-4000-8000-000000000022'$$, 0, 'anon: publikus nézet sem mutatja');
SELECT t.expect_rows($$SELECT id FROM public.job_role_env_values WHERE job_role_id = '22000000-0000-4000-8000-000000000022'$$, 0, 'anon: közvetlen táblaolvasás sem mutatja');
RESET ROLE;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false);
SELECT t.expect_rows($$SELECT * FROM public.vk_job_roles WHERE id = '22000000-0000-4000-8000-000000000022'$$, 1, 'suspended: saját munkakör olvasható');
SELECT t.expect_rows($$SELECT * FROM public.vk_employers WHERE status = 'suspended' AND status_reason IS NOT NULL$$, 1, 'suspended: saját státusz és indoklás látható');
SELECT t.expect_affected($$UPDATE public.vk_job_roles SET title_hu = 'Módosítás' WHERE id = '22000000-0000-4000-8000-000000000022'$$, 0, 'suspended: munkakör nem módosítható');
SELECT t.expect_error($$INSERT INTO public.vk_employer_workplaces(vk_employer_id, name_hu) SELECT id, 'Új telephely' FROM public.vk_employers$$, 'row-level security', 'suspended: új telephely tiltott');
SELECT t.expect_affected($$UPDATE public.vk_opportunities SET description_hu = 'x' WHERE id = '23000000-0000-4000-8000-000000000023'$$, 0, 'suspended: lehetőség nem módosítható');
SELECT t.expect_affected($$DELETE FROM public.job_role_env_values WHERE job_role_id = '22000000-0000-4000-8000-000000000022'$$, 0, 'suspended: munkakörnyezeti érték nem törölhető');
RESET ROLE;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aa000000-0000-4000-8000-0000000000aa', false);
SELECT t.expect_ok($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'b0000000-0000-4000-8000-000000000002'), 'approved', NULL)$$, 'admin: B visszaállítása');
SELECT t.expect_ok($$SELECT public.vk_admin_set_employer_status((SELECT id FROM public.vk_employers WHERE owner_user_id = 'd0000000-0000-4000-8000-000000000004'), 'suspended', 'Teszt felfüggesztés indoklással.')$$, 'admin: D felfüggesztése');
RESET ROLE;
SET ROLE anon;
SELECT t.expect_rows($$SELECT * FROM public.vk_job_roles WHERE id = '22000000-0000-4000-8000-000000000022'$$, 1, 'anon: visszaállítás után ismét látható');
RESET ROLE;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. Elutasított munkáltató és újrabeküldés
-- ─────────────────────────────────────────────────────────────────────────────
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c0000000-0000-4000-8000-000000000003', false);
SELECT t.expect_rows($$SELECT * FROM public.vk_employers WHERE status = 'rejected' AND status_reason = 'A megadott weboldal nem azonosítható.'$$, 1, 'rejected: indoklás látható a tulajdonosnak');
SELECT t.expect_error($$INSERT INTO public.vk_job_roles(vk_employer_id, title_hu) SELECT id, 'x' FROM public.vk_employers$$, 'row-level security', 'rejected: munkakör tiltott');
SELECT t.expect_affected($$UPDATE public.vk_employers SET organization_name = 'Közvetlen javítás'$$, 0, 'rejected: közvetlen adatmódosítás nem megy');
SELECT t.expect_ok($$SELECT public.vk_employer_resubmit('Elutasított Teszt Kft (javítva)', 'rejected@example.test', 'https://example.test')$$, 'rejected: újrabeküldés RPC-vel');
SELECT t.expect_rows($$SELECT * FROM public.vk_employers WHERE status = 'pending' AND status_reason IS NULL$$, 1, 'rejected → pending, indoklás törölve');
SELECT t.expect_error($$SELECT public.vk_employer_resubmit('Újra', 'rejected@example.test', NULL)$$, 'invalid_transition', 'pending állapotban újrabeküldés tiltott');
SELECT t.expect_error($$SELECT public.vk_employer_resubmit('X', 'x@example.test', 'http://nem-biztonsagos.test')$$, 'invalid_transition|check constraint', 'resubmit: csak saját, rejected rekordon');
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000006', false);
SELECT t.expect_error($$SELECT public.vk_employer_resubmit('Idegen', 'x@example.test', NULL)$$, 'employer_not_found', 'resubmit: munkáltatói fiók nélkül nem megy (más rekordját nem éri el)');
RESET ROLE;

-- ─────────────────────────────────────────────────────────────────────────────
-- 9. Auditnapló
-- ─────────────────────────────────────────────────────────────────────────────
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aa000000-0000-4000-8000-0000000000aa', false);
SELECT t.expect_rows($$SELECT * FROM public.vk_employer_status_events$$, 8, 'admin: minden státuszesemény naplózva (7 admin + 1 owner)');
SELECT t.expect_rows($$SELECT * FROM public.vk_employer_status_events WHERE actor_kind = 'admin' AND to_status = 'rejected' AND reason IS NOT NULL$$, 1, 'admin: elutasítás indoklással naplózva');
SELECT t.expect_error($$UPDATE public.vk_employer_status_events SET reason = 'átírva'$$, 'permission denied', 'admin: auditnapló nem módosítható');
SELECT t.expect_error($$DELETE FROM public.vk_employer_status_events$$, 'permission denied', 'admin: auditnapló nem törölhető');
SELECT set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false);
SELECT t.expect_rows($$SELECT * FROM public.vk_employer_status_events$$, 3, 'B: csak a saját eseményei láthatók');
SELECT set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000006', false);
SELECT t.expect_rows($$SELECT * FROM public.vk_employer_status_events$$, 0, 'munkáltató nélküli felhasználó: nincs esemény');
RESET ROLE;
SET ROLE service_role;
SELECT t.expect_error($$DELETE FROM public.vk_employer_status_events$$, 'append-only', 'service_role: auditnapló törlése is tiltott (trigger)');
SELECT t.expect_error($$UPDATE public.vk_employers SET status = 'approved' WHERE owner_user_id = 'c0000000-0000-4000-8000-000000000003'$$, 'only change via', 'service_role: közvetlen státuszváltás is tiltott (trigger)');
RESET ROLE;

-- ─────────────────────────────────────────────────────────────────────────────
-- 10. Régi munkáltató nem kötheti magát új munkáltatóhoz
-- ─────────────────────────────────────────────────────────────────────────────
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11000000-0000-4000-8000-000000000011', false);
SELECT t.expect_rows($$SELECT * FROM public.vk_job_roles WHERE id = '13000000-0000-4000-8000-000000000013'$$, 0, 'F1.2 régi munkáltató: a régi policyk megszűntek, az archivált sort sem látja');
SELECT t.expect_affected($$UPDATE public.vk_job_roles SET vk_employer_id = (SELECT id FROM t.ids WHERE owner_user_id = 'b0000000-0000-4000-8000-000000000002'), status = 'active' WHERE id = '13000000-0000-4000-8000-000000000013'$$, 0, 'F1.2 régi munkáltató: archivált sor nem módosítható / nem köthető át');
SELECT t.expect_error($$INSERT INTO public.vk_job_roles(employer_id, title_hu, status) VALUES ('12000000-0000-4000-8000-000000000012', 'Kerülőút', 'active')$$, 'row-level security|legacy employer binding is closed', 'F1.2 régi munkáltató: régi kötésű új munkakör tiltott');
SELECT t.expect_error($$INSERT INTO public.vk_job_roles(employer_id, vk_employer_id, title_hu) VALUES ('12000000-0000-4000-8000-000000000012', (SELECT id FROM t.ids WHERE owner_user_id = 'b0000000-0000-4000-8000-000000000002'), 'x')$$, 'does not belong to the caller|row-level security|legacy employer binding is closed', 'régi munkáltató: új sor idegen vk_employerrel tiltott');
SELECT t.expect_error($$INSERT INTO public.vk_opportunities(employer_id, job_role_id, description_hu, application_method, application_email, status) VALUES ('12000000-0000-4000-8000-000000000012', '13000000-0000-4000-8000-000000000013', 'x', 'EMAIL', 'x@example.test', 'active')$$, 'row-level security|legacy employer binding is closed', 'F1.2 régi munkáltató: régi kötésű lehetőség tiltott');
SELECT t.expect_rows($$SELECT * FROM public.vk_employers$$, 0, 'régi munkáltató: vk_employers rekordot nem lát');
RESET ROLE;

-- Fiók törlése: kaszkád + az auditnapló megmarad (employer_id NULL)
DELETE FROM auth.users WHERE id = 'e0000000-0000-4000-8000-000000000005';
SELECT t.expect_rows($$SELECT * FROM public.vk_employers WHERE owner_user_id = 'e0000000-0000-4000-8000-000000000005'$$, 0, 'fióktörlés: munkáltatói rekord törlődik');
SELECT t.expect_rows($$SELECT * FROM public.vk_employer_status_events WHERE employer_id IS NULL$$, 1, 'fióktörlés: auditesemény megmarad, employer_id nélkül');

DO $$ BEGIN RAISE NOTICE 'ALL VK EMPLOYER AUTHORIZATION TESTS PASSED'; END $$;
