-- GymLog Multi-User Auth, Profiles & Per-User Workout Sync Migration
-- Paste and run once in your Supabase SQL Editor.

-- 1. User Profiles table (linked 1:1 with Supabase auth.users)
create table if not exists public.user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null default '',
  default_rest_seconds integer not null default 120
    check (default_rest_seconds >= 30 and default_rest_seconds <= 600),
  bodyweight_kg numeric(5, 2)
    check (bodyweight_kg is null or (bodyweight_kg >= 20 and bodyweight_kg <= 350)),
  training_goal text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_profiles enable row level security;

grant usage on schema public to authenticated;
revoke all on public.user_profiles from anon;
grant select, insert, update, delete on public.user_profiles to authenticated;

drop policy if exists "Users can view own profile" on public.user_profiles;
create policy "Users can view own profile"
  on public.user_profiles
  for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "Users can insert own profile" on public.user_profiles;
create policy "Users can insert own profile"
  on public.user_profiles
  for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.user_profiles;
create policy "Users can update own profile"
  on public.user_profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Users can delete own profile" on public.user_profiles;
create policy "Users can delete own profile"
  on public.user_profiles
  for delete
  to authenticated
  using (auth.uid() = id);

-- Automatically create a user_profiles row when a new auth user signs up
create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.user_profiles (id, email, display_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'display_name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute procedure public.handle_new_user_profile();

-- 2. Workout Snapshots table (scoped per authenticated user: id = auth.uid()::text)
create table if not exists public.workout_snapshots (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.workout_snapshots enable row level security;

revoke all on public.workout_snapshots from anon;
grant select, insert, update, delete on public.workout_snapshots to authenticated;

-- Remove any legacy public/anon permissive policies if present
drop policy if exists "Allow anon read workout_snapshots" on public.workout_snapshots;
drop policy if exists "Allow anon write workout_snapshots" on public.workout_snapshots;
drop policy if exists "Allow all workout_snapshots" on public.workout_snapshots;
drop policy if exists "Enable read access for all users" on public.workout_snapshots;
drop policy if exists "Enable insert for all users" on public.workout_snapshots;
drop policy if exists "Enable update for all users" on public.workout_snapshots;

drop policy if exists "Users can view own workout snapshot" on public.workout_snapshots;
create policy "Users can view own workout snapshot"
  on public.workout_snapshots
  for select
  to authenticated
  using (id = auth.uid()::text);

drop policy if exists "Users can insert own workout snapshot" on public.workout_snapshots;
create policy "Users can insert own workout snapshot"
  on public.workout_snapshots
  for insert
  to authenticated
  with check (id = auth.uid()::text);

drop policy if exists "Users can update own workout snapshot" on public.workout_snapshots;
create policy "Users can update own workout snapshot"
  on public.workout_snapshots
  for update
  to authenticated
  using (id = auth.uid()::text)
  with check (id = auth.uid()::text);

drop policy if exists "Users can delete own workout snapshot" on public.workout_snapshots;
create policy "Users can delete own workout snapshot"
  on public.workout_snapshots
  for delete
  to authenticated
  using (id = auth.uid()::text);
