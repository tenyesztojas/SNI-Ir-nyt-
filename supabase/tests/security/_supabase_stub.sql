-- ELDOBHATÓ, HELYI Postgres: Supabase-szerű auth/szerepkör stub a biztonsági regressziós tesztekhez. NEM production, nem hosztolt projekt.
do $$ begin if not exists (select from pg_roles where rolname=$q$anon$q$) then create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; end if; end $$;
create schema auth; create schema extensions;
create extension pgcrypto schema extensions;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true),''), current_user::text) $$;
create function auth.email() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.email', true),'') $$;
create table public.profiles(id uuid primary key references auth.users(id) on delete cascade, display_name text not null default 'x', role text not null default 'user' check (role in ('user','admin')), pilot_access text[] not null default '{}');
alter table public.profiles enable row level security;
create policy profiles_self on public.profiles for select using (id = auth.uid());
grant usage on schema public, auth, extensions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
grant select on public.profiles to anon, authenticated, service_role;
set search_path = public, extensions;
