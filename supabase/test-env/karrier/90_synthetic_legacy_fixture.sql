-- ============================================================================
-- Karrier tesztkörnyezet – 90: szintetikus régi kötésű fixture (OPCIONÁLIS)
-- A biztonsági hotfix UTÁN, az F1 atomi telepítő ELŐTT alkalmazandó, hogy a leválasztás
-- (archiválás, kaszkádvédelem) a hosztolt tesztprojektben is ellenőrizhető legyen.
-- Paraméter: :legacy_user_id (a „legacy” tesztfiók auth.users azonosítója) – az
-- apply-db.mjs adja át; az SQL Editorban kézzel cserélendő.
-- Csak „E2E-SZINTETIKUS” adatok. Idempotens (fix azonosítók, ON CONFLICT DO NOTHING).
-- ============================================================================
insert into public.employers(id, user_id, company_name, status)
values ('e2e00000-0000-4000-8000-0000000000e1', :'legacy_user_id', 'E2E-SZINTETIKUS régi munkáltató', 'approved')
on conflict (id) do nothing;
insert into public.vk_employer_workplaces(id, employer_id, name_hu)
values ('e2e00000-0000-4000-8000-0000000000e2', 'e2e00000-0000-4000-8000-0000000000e1', 'E2E-SZINTETIKUS régi telephely')
on conflict (id) do nothing;
insert into public.vk_job_roles(id, employer_id, workplace_id, title_hu, status)
values ('e2e00000-0000-4000-8000-0000000000e3', 'e2e00000-0000-4000-8000-0000000000e1',
        'e2e00000-0000-4000-8000-0000000000e2', 'E2E-SZINTETIKUS régi munkakör', 'active')
on conflict (id) do nothing;
