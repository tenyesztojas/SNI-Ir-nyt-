-- ============================================================================
-- Karrier tesztkörnyezet – 00: közös Védett Sarok alapséma (csak a szükséges rész)
--
-- Forrás: supabase/schema.sql (profiles, is_admin, set_updated_at, handle_new_user,
-- prevent_role_self_escalation, profiles RLS), valamint a profiles oszlopbővítések
-- (003_display_name_choice, 004_newsletter, 20260909_vedett_route_beta_access).
-- Általános infrastruktúra (CLEAN_ROOM_BOUNDARY: átvehető). Más modul táblái nincsenek benne.
-- ÜRES, CSAK A VÉDETT KARRIERHEZ LÉTREHOZOTT teszt-Supabase projektbe. Idempotens.
-- ============================================================================

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles
  add column if not exists first_name text,
  add column if not exists show_first_name boolean not null default false,
  add column if not exists newsletter_subscribed boolean not null default false,
  add column if not exists pilot_access text[] not null default '{}';

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- Új auth.users sor → profiles sor (a regisztráció után a felhasználó azonnal használható).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name, role)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)), 'user')
  on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Saját szerepkör/pilotjog emelése tilos (admint a tulajdonos jelöli ki SQL-ből / service_role-lal).
create or replace function public.prevent_role_self_escalation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.role is distinct from old.role then new.role = old.role; end if;
    if new.pilot_access is distinct from old.pilot_access then new.pilot_access = old.pilot_access; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_prevent_role_escalation on public.profiles;
create trigger profiles_prevent_role_escalation before update on public.profiles
  for each row execute function public.prevent_role_self_escalation();

alter table public.profiles enable row level security;
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin" on public.profiles
  for select using (id = auth.uid() or public.is_admin());
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (id = auth.uid() or public.is_admin());
