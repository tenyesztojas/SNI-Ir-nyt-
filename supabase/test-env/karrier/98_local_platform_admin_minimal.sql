-- ============================================================================
-- Karrier tesztkörnyezet – 98: a platform ADMIN kezdőlapjának (/admin) minimális TECHNIKAI táblái,
-- CSAK HELYI TESZTHEZ / UAT-HOZ (F32).
--
-- Miért kell: a helyi, Karrier-központú stackben nincs a Védett Helyek sémája; a fejléc „Admin” menüpontja a
-- platform /admin oldalára visz, amely a public.reports hiánya miatt szerveroldali hibával (PGRST205) összeomlott –
-- így a tulajdonos a menüből nem jutott el a Védett Karrier adminfelületére. Hiányzó helyi platform-fixture,
-- NEM Karrier-regresszió (productionben a táblák léteznek).
-- Forrás: a production séma repóbeli definíciói VÁLTOZTATÁS NÉLKÜL – supabase/schema.sql (reviews, reports + RLS),
-- supabase/migrations/002_github_auth_and_moderation.sql (reviews-oszlopok), supabase/migration_pwa_stats.sql.
-- ÜRES táblák; a Védett Helyek / Védett Család / Védett Útvonal üzleti logikája nem változik.
-- Függőség: 96_local_platform_home_minimal.sql (places) után. Idempotens. Hosztolt vagy production projektben NEM futtatandó.
-- ============================================================================
create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.places (id) on delete cascade,
  author_id uuid references public.profiles (id) on delete set null,
  title text not null,
  overall_rating int not null check (overall_rating between 1 and 5),
  noise_rating int not null check (noise_rating between 1 and 5),
  crowd_rating int not null check (crowd_rating between 1 and 5),
  staff_empathy_rating int not null check (staff_empathy_rating between 1 and 5),
  safety_rating int not null check (safety_rating between 1 and 5),
  quiet_space_rating int not null check (quiet_space_rating between 1 and 5),
  positive_text text not null,
  warning_text text,
  would_return boolean not null default true,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.places (id) on delete cascade,
  review_id uuid references public.reviews (id) on delete cascade,
  reported_by uuid references public.profiles (id) on delete set null,
  report_type text not null default 'egyeb'
    check (report_type in ('hibas_adat', 'nem_mukodik', 'nem_megfelelo_tartalom', 'egyeb')),
  description text not null,
  status text not null default 'pending' check (status in ('pending', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);


alter table public.reviews
  add column if not exists admin_note text,
  add column if not exists edited_count integer not null default 0,
  add column if not exists source_ip_hash text,
  add column if not exists risk_score integer not null default 0,
  add column if not exists published_at timestamptz;
alter table public.reviews drop constraint if exists reviews_status_check;
alter table public.reviews add constraint reviews_status_check check (status in ('pending', 'approved', 'rejected', 'redacted'));

create index if not exists reviews_place_id_idx on public.reviews (place_id);
create index if not exists reviews_status_idx on public.reviews (status);
create index if not exists reports_status_idx on public.reports (status);
create index if not exists reports_place_id_idx on public.reports (place_id);

alter table public.reviews enable row level security;
alter table public.reports enable row level security;

drop policy if exists "reviews_select_approved_or_own_or_admin" on public.reviews;
create policy "reviews_select_approved_or_own_or_admin" on public.reviews
  for select using (
    status = 'approved' or author_id = auth.uid() or public.is_admin()
  );

drop policy if exists "reviews_insert_authenticated" on public.reviews;
create policy "reviews_insert_authenticated" on public.reviews
  for insert to authenticated
  with check (author_id = auth.uid() and status = 'pending');

drop policy if exists "reviews_update_admin_only" on public.reviews;
create policy "reviews_update_admin_only" on public.reviews
  for update using (public.is_admin());

drop policy if exists "reports_select_own_or_admin" on public.reports;
create policy "reports_select_own_or_admin" on public.reports
  for select using (reported_by = auth.uid() or public.is_admin());

drop policy if exists "reports_insert_authenticated" on public.reports;
create policy "reports_insert_authenticated" on public.reports
  for insert to authenticated
  with check (reported_by = auth.uid());

drop policy if exists "reports_update_admin_only" on public.reports;
create policy "reports_update_admin_only" on public.reports
  for update using (public.is_admin());

create table if not exists public.pwa_stats (
  id          uuid default gen_random_uuid() primary key,
  event_type  text not null check (event_type in ('install', 'session')),
  platform    text check (platform in ('android', 'ios', 'other')),
  created_at  timestamptz default now()
);
alter table public.pwa_stats enable row level security;
drop policy if exists "pwa_insert_anon" on public.pwa_stats;
create policy "pwa_insert_anon" on public.pwa_stats for insert to anon, authenticated with check (true);
drop policy if exists "pwa_select_admin" on public.pwa_stats;
create policy "pwa_select_admin" on public.pwa_stats for select using (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'));

grant select, insert, update on public.reviews, public.reports to authenticated;
grant select on public.reviews to anon;
grant insert on public.pwa_stats to anon, authenticated;
grant select on public.pwa_stats to authenticated;
notify pgrst, 'reload schema';
