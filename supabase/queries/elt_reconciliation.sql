-- ============================================================================
-- GymLog Data Quality & ELT Reconciliation Checks
-- ============================================================================
-- Run in Supabase SQL Editor after applying migrations 01 and 02 to verify:
--   1. Zero-loss row-count parity between legacy JSONB snapshots and 3NF tables
--   2. Row-Level Security (RLS) enabled on all 5 normalized tables
--   3. Least-privilege grants (anon has 0 privileges)
--   4. Both atomic sync RPCs run as SECURITY INVOKER (prosecdef = false)
-- ============================================================================

-- 1. Legacy Snapshot vs. 3NF Row-Count Reconciliation (expect diff = 0 for all)
with snap as (
  select
    (select count(*) from public.workout_snapshots ws, jsonb_array_elements(ws.payload -> 'exercises')) as snap_exercises,
    (select count(*) from public.workout_snapshots ws, jsonb_array_elements(ws.payload -> 'templates')) as snap_templates,
    (select count(*) from public.workout_snapshots ws, jsonb_array_elements(ws.payload -> 'sessions')) as snap_sessions,
    (select count(*) from public.workout_snapshots ws,
      jsonb_array_elements(ws.payload -> 'sessions') s,
      jsonb_array_elements(s -> 'blocks')) as snap_blocks,
    (select count(*) from public.workout_snapshots ws,
      jsonb_array_elements(ws.payload -> 'sessions') s,
      jsonb_array_elements(s -> 'blocks') b,
      jsonb_array_elements(b -> 'sets')) as snap_sets
),
norm as (
  select
    (select count(*) from public.user_exercises) as norm_exercises,
    (select count(*) from public.user_templates) as norm_templates,
    (select count(*) from public.workout_sessions) as norm_sessions,
    (select count(*) from public.workout_blocks) as norm_blocks,
    (select count(*) from public.workout_sets) as norm_sets
)
select 'exercises' as entity, snap_exercises as legacy_count, norm_exercises as sql_count, norm_exercises - snap_exercises as diff from snap, norm
union all select 'templates', snap_templates, norm_templates, norm_templates - snap_templates from snap, norm
union all select 'sessions',  snap_sessions,  norm_sessions,  norm_sessions  - snap_sessions  from snap, norm
union all select 'blocks',    snap_blocks,    norm_blocks,    norm_blocks    - snap_blocks    from snap, norm
union all select 'sets',      snap_sets,      norm_sets,      norm_sets      - snap_sets      from snap, norm;

-- 2. Verify RLS is enabled on all 5 OLTP tables (expect 5 rows, rowsecurity = true)
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
  and tablename in (
    'user_exercises',
    'user_templates',
    'workout_sessions',
    'workout_blocks',
    'workout_sets'
  )
order by tablename;

-- 3. Verify anon has ZERO table/view privileges (expect 0 rows)
select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee = 'anon'
  and table_name in (
    'user_exercises', 'user_templates', 'workout_sessions', 'workout_blocks', 'workout_sets',
    'v_workout_set_facts', 'v_exercise_progression', 'v_exercise_personal_bests',
    'v_weekly_training_summary', 'v_muscle_group_load'
  );

-- 4. Verify both sync RPCs are SECURITY INVOKER (expect prosecdef = false)
select proname, prosecdef as is_security_definer
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and proname in (
    'sync_push_normalized_workout_state',
    'sync_pull_normalized_workout_state'
  )
order by proname;
