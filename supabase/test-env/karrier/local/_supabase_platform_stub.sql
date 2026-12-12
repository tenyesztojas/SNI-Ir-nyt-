-- ============================================================================
-- CSAK HELYI ÖNELLENŐRZÉSHEZ: a hosztolt Supabase platform objektumainak minimális
-- utánzata (szerepkörök, auth séma, auth.users, auth.uid/role/email, alapjogok).
-- Hosztolt projektben NEM futtatandó (ott ezek a platform részei).
-- ============================================================================
do $$ begin
  if not exists (select from pg_roles where rolname = 'anon') then
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  end if;
end $$;
create schema if not exists auth; create schema if not exists extensions;
create extension if not exists pgcrypto schema extensions;
create table if not exists auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb, email_confirmed_at timestamptz);
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true),''), current_user::text) $$;
create or replace function auth.email() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.email', true),'') $$;
grant usage on schema public, auth, extensions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
