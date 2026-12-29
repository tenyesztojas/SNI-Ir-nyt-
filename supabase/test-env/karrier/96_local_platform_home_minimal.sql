-- ============================================================================
-- Karrier tesztkörnyezet – 96: a platform kezdőoldalának (/, Védett Helyek) minimális
-- TECHNIKAI táblái, CSAK HELYI TESZTHEZ (F25.6).
--
-- Miért kell: a helyi, Karrier-központú stackben nincs a Védett Helyek sémája, ezért a
-- platform kezdőoldala (/) – amelyre pl. a fejléc logója vagy kijelentkezés után a
-- böngésző navigál – PGRST205 hibával 500-at adott („public.categories / public.places
-- not found”). Ez hiányzó helyi platform-fixture volt, NEM Karrier-regresszió.
-- Forrás: a production séma repóbeli definíciói VÁLTOZTATÁS NÉLKÜL – supabase/schema.sql
-- (categories, places) és supabase/migrations/20240702_programs.sql (programs), a
-- production RLS-olvasási szabályaival. ÜRES táblák: Védett Helyek adat nem kerül ide,
-- a Védett Helyek / Védett Család / Védett Útvonal üzleti logikája nem változik.
-- Idempotens. Hosztolt vagy production projektben NEM futtatandó.
-- ============================================================================
create table if not exists public.categories (
  slug text primary key,
  name text not null,
  icon text not null,
  sort_order int not null default 0
);

create table if not exists public.places (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  category text not null references public.categories (slug),
  city text not null,
  postal_code text,
  address text not null,
  latitude double precision,
  longitude double precision,
  phone text,
  website text,
  description text not null,
  why_friendly text not null,
  own_experience text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'archived')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.programs (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  location    text not null,
  event_date  text not null,
  description text not null,
  url         text,
  contact     text,
  status      text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at  timestamptz not null default now()
);

alter table public.categories enable row level security;
alter table public.places enable row level security;
alter table public.programs enable row level security;
-- csak olvasás (a kezdőoldalhoz); írási policy szándékosan nincs
drop policy if exists "categories readable (local test)" on public.categories;
create policy "categories readable (local test)" on public.categories for select using (true);
drop policy if exists "approved places readable (local test)" on public.places;
create policy "approved places readable (local test)" on public.places for select using (status = 'approved');
drop policy if exists "approved programs visible to all" on public.programs;
create policy "approved programs visible to all" on public.programs for select using (status = 'approved');
revoke insert, update, delete, truncate on public.categories, public.places, public.programs from anon, authenticated;
grant select on public.categories, public.places, public.programs to anon, authenticated;
