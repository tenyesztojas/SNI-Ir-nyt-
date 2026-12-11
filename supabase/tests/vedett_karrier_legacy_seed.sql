-- ============================================================================
-- Tesztelőkészítés: a cutover ELŐTTI éles állapot modellje (szintetikus adatokkal).
-- 1 régi munkáltató + 1 aktív régi VK-munkakör környezeti értékkel, telephellyel és
-- aktív lehetőséggel. A cutover migráció ezt archiválja. ELDOBHATÓ, HELYI Postgres.
-- ============================================================================
\set ON_ERROR_STOP 1
INSERT INTO auth.users(id, email) VALUES ('11000000-0000-4000-8000-000000000011', 'legacy@example.test');
INSERT INTO public.profiles(id, role) VALUES ('11000000-0000-4000-8000-000000000011', 'user');
INSERT INTO public.employers(id, user_id, company_name, address, contact_name, contact_email, status)
VALUES ('12000000-0000-4000-8000-000000000012', '11000000-0000-4000-8000-000000000011',
        'Legacy Teszt Kft.', 'Teszt utca 1.', 'Legacy', 'legacy@example.test', 'approved');
INSERT INTO public.vk_employer_workplaces(id, employer_id, name_hu)
VALUES ('14000000-0000-4000-8000-000000000014', '12000000-0000-4000-8000-000000000012', 'Régi telephely');
INSERT INTO public.vk_job_roles(id, employer_id, workplace_id, title_hu, status)
VALUES ('13000000-0000-4000-8000-000000000013', '12000000-0000-4000-8000-000000000012',
        '14000000-0000-4000-8000-000000000014', 'Régi munkakör', 'active');
INSERT INTO public.job_role_env_values(job_role_id, sub_dimension_code, ordinal_value, employer_note)
SELECT '13000000-0000-4000-8000-000000000013', code, 2, 'régi belső megjegyzés'
  FROM public.vkmm_sub_dimensions WHERE comparison_type = 'HIGHER_IS_MORE_DEMANDING' ORDER BY code LIMIT 1;
INSERT INTO public.vk_opportunities(id, employer_id, job_role_id, description_hu, application_method, application_email, status)
VALUES ('15000000-0000-4000-8000-000000000015', '12000000-0000-4000-8000-000000000012',
        '13000000-0000-4000-8000-000000000013', 'Régi lehetőség', 'EMAIL', 'legacy@example.test', 'active');
