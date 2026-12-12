-- ============================================================================
-- Karrier tesztkörnyezet – 01: minimális TECHNIKAI régi `employers` tábla
--
-- Miért kell: a VK alapmigrációk (20260903_*) FK-val hivatkoznak a public.employers(id)
-- oszlopra, a biztonsági hotfix és az F1 leválasztás pedig a status/admin_note mezőkre.
-- Mit NEM tartalmaz: a régi VédettMunka üzleti mezőit (befogadási nyilatkozatok,
-- állástípus-leírás, ÁSZF-elfogadás stb.), kérdőíveit, seed-adatait – ezek nem kerülnek át.
-- A négy RLS-policy a 20260829_vedettmunka.sql technikai definíciója (a hotfix
-- tesztelhetőségéhez: a javítás előtti viselkedést is ugyanaz a policy adja).
-- Idempotens. Csak a Karrier teszt-Supabase projektbe.
-- ============================================================================

create table if not exists public.employers (
  id            uuid        primary key default gen_random_uuid(),
  user_id       uuid        not null references auth.users(id) on delete cascade,
  company_name  text        not null,
  address       text        not null default '',
  contact_name  text        not null default '',
  contact_email text        not null default '',
  status        text        not null default 'pending_review'
                            check (status in ('pending_review','approved','rejected','suspended')),
  admin_note    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table public.employers enable row level security;

drop policy if exists "employers: saját olvasás" on public.employers;
create policy "employers: saját olvasás" on public.employers for select using (auth.uid() = user_id);
drop policy if exists "employers: saját létrehozás" on public.employers;
create policy "employers: saját létrehozás" on public.employers for insert with check (auth.uid() = user_id);
drop policy if exists "employers: saját frissítés" on public.employers;
create policy "employers: saját frissítés" on public.employers for update using (auth.uid() = user_id);
drop policy if exists "employers: admin kezelés" on public.employers;
create policy "employers: admin kezelés" on public.employers for all
  using (exists (select 1 from public.profiles where profiles.id = auth.uid() and profiles.role = 'admin'));

create index if not exists employers_status_idx on public.employers (status);
