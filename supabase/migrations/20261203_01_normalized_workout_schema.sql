-- ============================================================================
-- GymLog Migration 01: Fully Normalized Relational Workout Schema (3NF)
-- ============================================================================
-- Migrates cloud persistence from a monolithic JSONB blob (workout_snapshots)
-- into 5 normalized, RLS-protected PostgreSQL tables with:
--   - Composite keys (user_id, id) and cascading foreign keys
--   - Exact numeric types & domain CHECK constraints
--   - Query-optimized indexes for time-series and exercise analytics
--   - Atomic SECURITY INVOKER RPC sync functions (RLS enforced)
--   - Idempotent zero-loss ELT backfill from public.workout_snapshots
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Normalized OLTP Tables (3NF)
-- ----------------------------------------------------------------------------

create table if not exists public.user_exercises (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (length(trim(id)) > 0 and length(id) <= 128),
  name text not null check (length(trim(name)) > 0 and length(name) <= 120),
  category text not null check (category in ('upper', 'lower', 'arms')),
  load_mode text not null check (
    load_mode in ('standard', 'plate_per_side', 'per_side_only', 'assisted_bw')
  ),
  base_sled_kg numeric(6, 2) check (base_sled_kg is null or (base_sled_kg >= 0 and base_sled_kg <= 500)),
  is_unilateral boolean not null default false,
  default_working_sets smallint not null default 3 check (default_working_sets >= 0 and default_working_sets <= 100),
  target_rep_max smallint not null default 8 check (target_rep_max >= 0 and target_rep_max <= 1000),
  default_increment_kg numeric(6, 2) not null default 2.5 check (default_increment_kg >= 0 and default_increment_kg <= 200),
  suggested_swap_ids text[] not null default '{}',
  notes text check (notes is null or length(notes) <= 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.user_templates (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (id in ('upper', 'lower', 'arms')),
  name text not null check (length(trim(name)) > 0 and length(name) <= 120),
  default_exercise_ids text[] not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.workout_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (length(trim(id)) > 0 and length(id) <= 128),
  template_id text not null check (template_id in ('upper', 'lower', 'arms', 'custom')),
  title text not null check (length(trim(title)) > 0 and length(title) <= 120),
  status text not null check (status in ('active', 'completed')),
  started_at timestamptz not null,
  completed_at timestamptz,
  session_notes text check (session_notes is null or length(session_notes) <= 5000),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.workout_blocks (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (length(trim(id)) > 0 and length(id) <= 128),
  session_id text not null,
  position smallint not null default 0 check (position >= 0),
  exercise_id text not null check (length(trim(exercise_id)) > 0 and length(exercise_id) <= 128),
  exercise_name text not null check (length(trim(exercise_name)) > 0 and length(exercise_name) <= 120),
  swapped_from_exercise_id text check (
    swapped_from_exercise_id is null
    or (length(trim(swapped_from_exercise_id)) > 0 and length(swapped_from_exercise_id) <= 128)
  ),
  load_mode text not null check (
    load_mode in ('standard', 'plate_per_side', 'per_side_only', 'assisted_bw')
  ),
  base_sled_kg numeric(6, 2) check (base_sled_kg is null or (base_sled_kg >= 0 and base_sled_kg <= 500)),
  is_unilateral boolean not null default false,
  target_rep_max smallint not null default 8 check (target_rep_max >= 0 and target_rep_max <= 1000),
  rest_seconds smallint not null default 120 check (rest_seconds >= 0 and rest_seconds <= 3600),
  notes text check (notes is null or length(notes) <= 5000),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, session_id)
    references public.workout_sessions(user_id, id)
    on delete cascade
);

create table if not exists public.workout_sets (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (length(trim(id)) > 0 and length(id) <= 128),
  block_id text not null,
  session_id text not null,
  set_number smallint not null check (set_number >= 1 and set_number <= 100),
  tag text not null check (tag in ('warmup', 'rir2', 'rir1', 'fail', 'dropset')),
  weight_kg numeric(7, 2) not null check (weight_kg >= 0 and weight_kg <= 2000),
  total_weight_kg numeric(7, 2) check (
    total_weight_kg is null or (total_weight_kg >= 0 and total_weight_kg <= 4500)
  ),
  reps smallint check (reps is null or (reps >= 0 and reps <= 1000)),
  reps_left smallint check (reps_left is null or (reps_left >= 0 and reps_left <= 1000)),
  reps_right smallint check (reps_right is null or (reps_right >= 0 and reps_right <= 1000)),
  completed boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, block_id)
    references public.workout_blocks(user_id, id)
    on delete cascade,
  foreign key (user_id, session_id)
    references public.workout_sessions(user_id, id)
    on delete cascade
);

-- ----------------------------------------------------------------------------
-- 2. Performance & Analytics Indexes
-- ----------------------------------------------------------------------------

create index if not exists idx_user_exercises_user_category
  on public.user_exercises (user_id, category);

create index if not exists idx_workout_sessions_user_status_completed
  on public.workout_sessions (user_id, status, completed_at desc);

create index if not exists idx_workout_blocks_user_session_pos
  on public.workout_blocks (user_id, session_id, position);

create index if not exists idx_workout_blocks_user_exercise
  on public.workout_blocks (user_id, exercise_id);

create index if not exists idx_workout_sets_user_block_num
  on public.workout_sets (user_id, block_id, set_number);

create index if not exists idx_workout_sets_user_session
  on public.workout_sets (user_id, session_id);

-- ----------------------------------------------------------------------------
-- 3. Row-Level Security (RLS) & Least-Privilege Grants
-- ----------------------------------------------------------------------------

grant usage on schema public to authenticated;

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'user_exercises',
    'user_templates',
    'workout_sessions',
    'workout_blocks',
    'workout_sets'
  ]
  loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format('revoke all on public.%I from anon', tbl);
    execute format('grant select, insert, update, delete on public.%I to authenticated', tbl);

    execute format('drop policy if exists "Users can view own rows" on public.%I', tbl);
    execute format(
      'create policy "Users can view own rows" on public.%I for select to authenticated using (auth.uid() = user_id)',
      tbl
    );

    execute format('drop policy if exists "Users can insert own rows" on public.%I', tbl);
    execute format(
      'create policy "Users can insert own rows" on public.%I for insert to authenticated with check (auth.uid() = user_id)',
      tbl
    );

    execute format('drop policy if exists "Users can update own rows" on public.%I', tbl);
    execute format(
      'create policy "Users can update own rows" on public.%I for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)',
      tbl
    );

    execute format('drop policy if exists "Users can delete own rows" on public.%I', tbl);
    execute format(
      'create policy "Users can delete own rows" on public.%I for delete to authenticated using (auth.uid() = user_id)',
      tbl
    );
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 4. Atomic Transactional Sync RPCs (SECURITY INVOKER -> enforces RLS)
-- ----------------------------------------------------------------------------

create or replace function public.sync_push_normalized_workout_state(p_payload jsonb)
returns timestamptz
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_exercise_ids text[];
  v_template_ids text[];
  v_session_ids text[];
  v_block_ids text[];
  v_set_ids text[];
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid workout payload' using errcode = '22023';
  end if;

  -- Upsert exercises
  insert into public.user_exercises (
    user_id, id, name, category, load_mode, base_sled_kg, is_unilateral,
    default_working_sets, target_rep_max, default_increment_kg,
    suggested_swap_ids, notes, created_at, updated_at
  )
  select
    v_user_id,
    ex ->> 'id',
    ex ->> 'name',
    ex ->> 'category',
    ex ->> 'loadMode',
    nullif(ex ->> 'baseSledKg', '')::numeric(6, 2),
    coalesce((ex ->> 'isUnilateral')::boolean, false),
    coalesce((ex ->> 'defaultWorkingSets')::smallint, 3),
    coalesce((ex ->> 'targetRepMax')::smallint, 8),
    coalesce((ex ->> 'defaultIncrementKg')::numeric(6, 2), 2.5),
    coalesce(
      (select array_agg(s) from jsonb_array_elements_text(coalesce(ex -> 'suggestedSwapIds', '[]'::jsonb)) as s),
      '{}'::text[]
    ),
    ex ->> 'notes',
    coalesce(nullif(ex ->> 'createdAt', '')::timestamptz, v_now),
    v_now
  from jsonb_array_elements(coalesce(p_payload -> 'exercises', '[]'::jsonb)) as ex
  on conflict (user_id, id) do update set
    name = excluded.name,
    category = excluded.category,
    load_mode = excluded.load_mode,
    base_sled_kg = excluded.base_sled_kg,
    is_unilateral = excluded.is_unilateral,
    default_working_sets = excluded.default_working_sets,
    target_rep_max = excluded.target_rep_max,
    default_increment_kg = excluded.default_increment_kg,
    suggested_swap_ids = excluded.suggested_swap_ids,
    notes = excluded.notes,
    updated_at = v_now;

  -- Upsert templates
  insert into public.user_templates (
    user_id, id, name, default_exercise_ids, updated_at
  )
  select
    v_user_id,
    tmpl ->> 'id',
    tmpl ->> 'name',
    coalesce(
      (select array_agg(e) from jsonb_array_elements_text(coalesce(tmpl -> 'defaultExerciseIds', '[]'::jsonb)) as e),
      '{}'::text[]
    ),
    v_now
  from jsonb_array_elements(coalesce(p_payload -> 'templates', '[]'::jsonb)) as tmpl
  on conflict (user_id, id) do update set
    name = excluded.name,
    default_exercise_ids = excluded.default_exercise_ids,
    updated_at = v_now;

  -- Upsert workout sessions
  insert into public.workout_sessions (
    user_id, id, template_id, title, status, started_at, completed_at, session_notes, updated_at
  )
  select
    v_user_id,
    sess ->> 'id',
    sess ->> 'templateId',
    sess ->> 'title',
    sess ->> 'status',
    (sess ->> 'startedAt')::timestamptz,
    nullif(sess ->> 'completedAt', '')::timestamptz,
    sess ->> 'sessionNotes',
    v_now
  from jsonb_array_elements(coalesce(p_payload -> 'sessions', '[]'::jsonb)) as sess
  on conflict (user_id, id) do update set
    template_id = excluded.template_id,
    title = excluded.title,
    status = excluded.status,
    started_at = excluded.started_at,
    completed_at = excluded.completed_at,
    session_notes = excluded.session_notes,
    updated_at = v_now;

  -- Upsert workout blocks (preserving exact display order via WITH ORDINALITY)
  insert into public.workout_blocks (
    user_id, id, session_id, position, exercise_id, exercise_name,
    swapped_from_exercise_id, load_mode, base_sled_kg, is_unilateral,
    target_rep_max, rest_seconds, notes, updated_at
  )
  select
    v_user_id,
    blk.val ->> 'id',
    sess.val ->> 'id',
    (blk.ord - 1)::smallint,
    blk.val ->> 'exerciseId',
    blk.val ->> 'exerciseName',
    blk.val ->> 'swappedFromExerciseId',
    blk.val ->> 'loadMode',
    nullif(blk.val ->> 'baseSledKg', '')::numeric(6, 2),
    coalesce((blk.val ->> 'isUnilateral')::boolean, false),
    coalesce((blk.val ->> 'targetRepMax')::smallint, 8),
    coalesce((blk.val ->> 'restSeconds')::smallint, 120),
    blk.val ->> 'notes',
    v_now
  from jsonb_array_elements(coalesce(p_payload -> 'sessions', '[]'::jsonb)) as sess(val)
  cross join lateral jsonb_array_elements(coalesce(sess.val -> 'blocks', '[]'::jsonb)) with ordinality as blk(val, ord)
  on conflict (user_id, id) do update set
    session_id = excluded.session_id,
    position = excluded.position,
    exercise_id = excluded.exercise_id,
    exercise_name = excluded.exercise_name,
    swapped_from_exercise_id = excluded.swapped_from_exercise_id,
    load_mode = excluded.load_mode,
    base_sled_kg = excluded.base_sled_kg,
    is_unilateral = excluded.is_unilateral,
    target_rep_max = excluded.target_rep_max,
    rest_seconds = excluded.rest_seconds,
    notes = excluded.notes,
    updated_at = v_now;

  -- Upsert workout sets
  insert into public.workout_sets (
    user_id, id, block_id, session_id, set_number, tag,
    weight_kg, total_weight_kg, reps, reps_left, reps_right, completed, updated_at
  )
  select
    v_user_id,
    st.val ->> 'id',
    blk.val ->> 'id',
    sess.val ->> 'id',
    (st.val ->> 'setNumber')::smallint,
    st.val ->> 'tag',
    (st.val ->> 'weightKg')::numeric(7, 2),
    nullif(st.val ->> 'totalWeightKg', '')::numeric(7, 2),
    nullif(st.val ->> 'reps', '')::smallint,
    nullif(st.val ->> 'repsLeft', '')::smallint,
    nullif(st.val ->> 'repsRight', '')::smallint,
    coalesce((st.val ->> 'completed')::boolean, false),
    v_now
  from jsonb_array_elements(coalesce(p_payload -> 'sessions', '[]'::jsonb)) as sess(val)
  cross join lateral jsonb_array_elements(coalesce(sess.val -> 'blocks', '[]'::jsonb)) as blk(val)
  cross join lateral jsonb_array_elements(coalesce(blk.val -> 'sets', '[]'::jsonb)) as st(val)
  on conflict (user_id, id) do update set
    block_id = excluded.block_id,
    session_id = excluded.session_id,
    set_number = excluded.set_number,
    tag = excluded.tag,
    weight_kg = excluded.weight_kg,
    total_weight_kg = excluded.total_weight_kg,
    reps = excluded.reps,
    reps_left = excluded.reps_left,
    reps_right = excluded.reps_right,
    completed = excluded.completed,
    updated_at = v_now;

  -- Prune rows deleted on the client (reverse FK order, scoped to v_user_id)
  select coalesce(array_agg(st.val ->> 'id'), '{}'::text[]) into v_set_ids
  from jsonb_array_elements(coalesce(p_payload -> 'sessions', '[]'::jsonb)) as sess(val)
  cross join lateral jsonb_array_elements(coalesce(sess.val -> 'blocks', '[]'::jsonb)) as blk(val)
  cross join lateral jsonb_array_elements(coalesce(blk.val -> 'sets', '[]'::jsonb)) as st(val);

  delete from public.workout_sets
  where user_id = v_user_id and not (id = any(v_set_ids));

  select coalesce(array_agg(blk.val ->> 'id'), '{}'::text[]) into v_block_ids
  from jsonb_array_elements(coalesce(p_payload -> 'sessions', '[]'::jsonb)) as sess(val)
  cross join lateral jsonb_array_elements(coalesce(sess.val -> 'blocks', '[]'::jsonb)) as blk(val);

  delete from public.workout_blocks
  where user_id = v_user_id and not (id = any(v_block_ids));

  select coalesce(array_agg(sess.val ->> 'id'), '{}'::text[]) into v_session_ids
  from jsonb_array_elements(coalesce(p_payload -> 'sessions', '[]'::jsonb)) as sess(val);

  delete from public.workout_sessions
  where user_id = v_user_id and not (id = any(v_session_ids));

  if p_payload ? 'templates' then
    select coalesce(array_agg(tmpl.val ->> 'id'), '{}'::text[]) into v_template_ids
    from jsonb_array_elements(coalesce(p_payload -> 'templates', '[]'::jsonb)) as tmpl(val);

    delete from public.user_templates
    where user_id = v_user_id and not (id = any(v_template_ids));
  end if;

  select coalesce(array_agg(ex.val ->> 'id'), '{}'::text[]) into v_exercise_ids
  from jsonb_array_elements(coalesce(p_payload -> 'exercises', '[]'::jsonb)) as ex(val);

  delete from public.user_exercises
  where user_id = v_user_id and not (id = any(v_exercise_ids));

  return v_now;
end;
$$;

create or replace function public.sync_pull_normalized_workout_state()
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_has_data boolean;
  v_synced_at timestamptz;
  v_exercises jsonb;
  v_templates jsonb;
  v_sessions jsonb;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select (
    exists(select 1 from public.user_exercises where user_id = v_user_id)
    or exists(select 1 from public.user_templates where user_id = v_user_id)
    or exists(select 1 from public.workout_sessions where user_id = v_user_id)
  ) into v_has_data;

  if not v_has_data then
    return null;
  end if;

  select max(ts) into v_synced_at
  from (
    select max(updated_at) as ts from public.user_exercises where user_id = v_user_id
    union all
    select max(updated_at) as ts from public.user_templates where user_id = v_user_id
    union all
    select max(updated_at) as ts from public.workout_sessions where user_id = v_user_id
    union all
    select max(updated_at) as ts from public.workout_blocks where user_id = v_user_id
    union all
    select max(updated_at) as ts from public.workout_sets where user_id = v_user_id
  ) t;

  select coalesce(
    jsonb_agg(
      jsonb_strip_nulls(
        jsonb_build_object(
          'id', e.id,
          'name', e.name,
          'category', e.category,
          'loadMode', e.load_mode,
          'baseSledKg', e.base_sled_kg::double precision,
          'isUnilateral', e.is_unilateral,
          'defaultWorkingSets', e.default_working_sets,
          'targetRepMax', e.target_rep_max,
          'defaultIncrementKg', e.default_increment_kg::double precision,
          'suggestedSwapIds', to_jsonb(e.suggested_swap_ids),
          'notes', e.notes,
          'createdAt', to_char(e.created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        )
      )
      order by e.created_at asc, e.id asc
    ),
    '[]'::jsonb
  )
  into v_exercises
  from public.user_exercises e
  where e.user_id = v_user_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'name', t.name,
        'defaultExerciseIds', to_jsonb(t.default_exercise_ids)
      )
      order by t.id asc
    ),
    '[]'::jsonb
  )
  into v_templates
  from public.user_templates t
  where t.user_id = v_user_id;

  select coalesce(
    jsonb_agg(
      jsonb_strip_nulls(
        jsonb_build_object(
          'id', s.id,
          'templateId', s.template_id,
          'title', s.title,
          'status', s.status,
          'startedAt', to_char(s.started_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'completedAt', case
            when s.completed_at is not null
            then to_char(s.completed_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
            else null
          end,
          'sessionNotes', s.session_notes,
          'blocks', coalesce(
            (
              select jsonb_agg(
                jsonb_strip_nulls(
                  jsonb_build_object(
                    'id', b.id,
                    'exerciseId', b.exercise_id,
                    'exerciseName', b.exercise_name,
                    'swappedFromExerciseId', b.swapped_from_exercise_id,
                    'loadMode', b.load_mode,
                    'baseSledKg', b.base_sled_kg::double precision,
                    'isUnilateral', b.is_unilateral,
                    'targetRepMax', b.target_rep_max,
                    'restSeconds', b.rest_seconds,
                    'notes', b.notes,
                    'sets', coalesce(
                      (
                        select jsonb_agg(
                          jsonb_strip_nulls(
                            jsonb_build_object(
                              'id', st.id,
                              'setNumber', st.set_number,
                              'tag', st.tag,
                              'weightKg', st.weight_kg::double precision,
                              'totalWeightKg', st.total_weight_kg::double precision,
                              'reps', st.reps,
                              'repsLeft', st.reps_left,
                              'repsRight', st.reps_right,
                              'completed', st.completed
                            )
                          )
                          order by st.set_number asc, st.id asc
                        )
                        from public.workout_sets st
                        where st.user_id = v_user_id and st.block_id = b.id
                      ),
                      '[]'::jsonb
                    )
                  )
                )
                order by b.position asc, b.id asc
              )
              from public.workout_blocks b
              where b.user_id = v_user_id and b.session_id = s.id
            ),
            '[]'::jsonb
          )
        )
      )
      order by coalesce(s.completed_at, s.started_at) asc, s.id asc
    ),
    '[]'::jsonb
  )
  into v_sessions
  from public.workout_sessions s
  where s.user_id = v_user_id;

  return jsonb_build_object(
    'syncedAt', to_char(coalesce(v_synced_at, now()) at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'payload', jsonb_build_object(
      'version', 1,
      'exportedAt', to_char(coalesce(v_synced_at, now()) at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'exercises', v_exercises,
      'templates', v_templates,
      'sessions', v_sessions
    )
  );
end;
$$;

revoke all on function public.sync_push_normalized_workout_state(jsonb) from public, anon;
grant execute on function public.sync_push_normalized_workout_state(jsonb) to authenticated;

revoke all on function public.sync_pull_normalized_workout_state() from public, anon;
grant execute on function public.sync_pull_normalized_workout_state() to authenticated;

-- ----------------------------------------------------------------------------
-- 5. Idempotent Zero-Loss ELT Backfill from Legacy public.workout_snapshots
-- ----------------------------------------------------------------------------
-- Unpacks every existing user's JSONB snapshot into the 5 normalized tables
-- while leaving public.workout_snapshots intact as a rollback archive.

do $$
declare
  snap record;
  v_uid uuid;
begin
  if to_regclass('public.workout_snapshots') is null then
    return;
  end if;

  for snap in
    select ws.id, ws.payload, ws.updated_at
    from public.workout_snapshots ws
    where ws.id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  loop
    v_uid := snap.id::uuid;

    -- Skip orphaned snapshots whose auth user no longer exists
    if not exists (select 1 from auth.users where id = v_uid) then
      continue;
    end if;

    insert into public.user_exercises (
      user_id, id, name, category, load_mode, base_sled_kg, is_unilateral,
      default_working_sets, target_rep_max, default_increment_kg,
      suggested_swap_ids, notes, created_at, updated_at
    )
    select
      v_uid,
      ex ->> 'id',
      ex ->> 'name',
      ex ->> 'category',
      ex ->> 'loadMode',
      nullif(ex ->> 'baseSledKg', '')::numeric(6, 2),
      coalesce((ex ->> 'isUnilateral')::boolean, false),
      coalesce((ex ->> 'defaultWorkingSets')::smallint, 3),
      coalesce((ex ->> 'targetRepMax')::smallint, 8),
      coalesce((ex ->> 'defaultIncrementKg')::numeric(6, 2), 2.5),
      coalesce(
        (select array_agg(s) from jsonb_array_elements_text(coalesce(ex -> 'suggestedSwapIds', '[]'::jsonb)) as s),
        '{}'::text[]
      ),
      ex ->> 'notes',
      coalesce(nullif(ex ->> 'createdAt', '')::timestamptz, snap.updated_at),
      snap.updated_at
    from jsonb_array_elements(coalesce(snap.payload -> 'exercises', '[]'::jsonb)) as ex
    on conflict (user_id, id) do nothing;

    insert into public.user_templates (
      user_id, id, name, default_exercise_ids, updated_at
    )
    select
      v_uid,
      tmpl ->> 'id',
      tmpl ->> 'name',
      coalesce(
        (select array_agg(e) from jsonb_array_elements_text(coalesce(tmpl -> 'defaultExerciseIds', '[]'::jsonb)) as e),
        '{}'::text[]
      ),
      snap.updated_at
    from jsonb_array_elements(coalesce(snap.payload -> 'templates', '[]'::jsonb)) as tmpl
    on conflict (user_id, id) do nothing;

    insert into public.workout_sessions (
      user_id, id, template_id, title, status, started_at, completed_at, session_notes, updated_at
    )
    select
      v_uid,
      sess ->> 'id',
      sess ->> 'templateId',
      sess ->> 'title',
      sess ->> 'status',
      (sess ->> 'startedAt')::timestamptz,
      nullif(sess ->> 'completedAt', '')::timestamptz,
      sess ->> 'sessionNotes',
      snap.updated_at
    from jsonb_array_elements(coalesce(snap.payload -> 'sessions', '[]'::jsonb)) as sess
    on conflict (user_id, id) do nothing;

    insert into public.workout_blocks (
      user_id, id, session_id, position, exercise_id, exercise_name,
      swapped_from_exercise_id, load_mode, base_sled_kg, is_unilateral,
      target_rep_max, rest_seconds, notes, updated_at
    )
    select
      v_uid,
      blk.val ->> 'id',
      sess.val ->> 'id',
      (blk.ord - 1)::smallint,
      blk.val ->> 'exerciseId',
      blk.val ->> 'exerciseName',
      blk.val ->> 'swappedFromExerciseId',
      blk.val ->> 'loadMode',
      nullif(blk.val ->> 'baseSledKg', '')::numeric(6, 2),
      coalesce((blk.val ->> 'isUnilateral')::boolean, false),
      coalesce((blk.val ->> 'targetRepMax')::smallint, 8),
      coalesce((blk.val ->> 'restSeconds')::smallint, 120),
      blk.val ->> 'notes',
      snap.updated_at
    from jsonb_array_elements(coalesce(snap.payload -> 'sessions', '[]'::jsonb)) as sess(val)
    cross join lateral jsonb_array_elements(coalesce(sess.val -> 'blocks', '[]'::jsonb)) with ordinality as blk(val, ord)
    on conflict (user_id, id) do nothing;

    insert into public.workout_sets (
      user_id, id, block_id, session_id, set_number, tag,
      weight_kg, total_weight_kg, reps, reps_left, reps_right, completed, updated_at
    )
    select
      v_uid,
      st.val ->> 'id',
      blk.val ->> 'id',
      sess.val ->> 'id',
      (st.val ->> 'setNumber')::smallint,
      st.val ->> 'tag',
      (st.val ->> 'weightKg')::numeric(7, 2),
      nullif(st.val ->> 'totalWeightKg', '')::numeric(7, 2),
      nullif(st.val ->> 'reps', '')::smallint,
      nullif(st.val ->> 'repsLeft', '')::smallint,
      nullif(st.val ->> 'repsRight', '')::smallint,
      coalesce((st.val ->> 'completed')::boolean, false),
      snap.updated_at
    from jsonb_array_elements(coalesce(snap.payload -> 'sessions', '[]'::jsonb)) as sess(val)
    cross join lateral jsonb_array_elements(coalesce(sess.val -> 'blocks', '[]'::jsonb)) as blk(val)
    cross join lateral jsonb_array_elements(coalesce(blk.val -> 'sets', '[]'::jsonb)) as st(val)
    on conflict (user_id, id) do nothing;
  end loop;
end $$;
