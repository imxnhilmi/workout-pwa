-- ============================================================================
-- GymLog Migration 02: Analytics Engineering Mart Views (RLS-Aware)
-- ============================================================================
-- Builds a BI-ready semantic/mart layer directly on top of the 3NF tables:
--   1. public.v_workout_set_facts       (Atomic set-grain fact view)
--   2. public.v_exercise_progression    (Session-level time-series + LAG/running PB)
--   3. public.v_exercise_personal_bests (All-time PB + Ready-to-Progress flags)
--   4. public.v_weekly_training_summary (Weekly KPIs + gaps-and-islands week streaks)
--   5. public.v_muscle_group_load       (Category volume & recovery readiness)
--
-- All views use WITH (security_invoker = true) so PostgreSQL enforces the
-- caller's Row-Level Security policies on every underlying table automatically.
-- ============================================================================

-- 1. Core Set-Grain Fact View
create or replace view public.v_workout_set_facts
with (security_invoker = true) as
with base_sets as (
  select
    st.user_id,
    st.id as set_id,
    st.session_id,
    st.block_id,
    s.template_id,
    s.title as session_title,
    coalesce(s.completed_at, s.started_at) as trained_at,
    date_trunc('week', coalesce(s.completed_at, s.started_at))::date as training_week_start,
    b.exercise_id,
    b.exercise_name,
    coalesce(e.category, case when s.template_id in ('upper', 'lower', 'arms') then s.template_id else 'upper' end) as muscle_group,
    b.load_mode,
    b.base_sled_kg,
    b.is_unilateral,
    b.target_rep_max,
    st.set_number,
    st.tag,
    st.weight_kg,
    up.bodyweight_kg as user_bodyweight_kg,
    case
      when b.load_mode = 'plate_per_side' then (st.weight_kg * 2) + coalesce(b.base_sled_kg, 0)
      when b.load_mode = 'per_side_only' then st.weight_kg * 2
      else st.weight_kg
    end as total_load_kg,
    case
      when b.load_mode = 'assisted_bw' then -st.weight_kg
      when b.load_mode = 'plate_per_side' then (st.weight_kg * 2) + coalesce(b.base_sled_kg, 0)
      when b.load_mode = 'per_side_only' then st.weight_kg * 2
      else st.weight_kg
    end as effective_load_score,
    case
      when b.is_unilateral then (coalesce(st.reps_left, 0) + coalesce(st.reps_right, 0)) / 2.0
      else coalesce(st.reps, 0)::numeric
    end as effective_reps,
    case
      when b.is_unilateral then least(coalesce(st.reps_left, 0), coalesce(st.reps_right, 0))
      else coalesce(st.reps, 0)
    end as min_side_reps,
    case
      when b.is_unilateral then greatest(coalesce(st.reps_left, 0), coalesce(st.reps_right, 0))
      else coalesce(st.reps, 0)
    end as max_side_reps,
    st.completed
  from public.workout_sets st
  join public.workout_blocks b
    on b.user_id = st.user_id and b.id = st.block_id
  join public.workout_sessions s
    on s.user_id = st.user_id and s.id = st.session_id
  left join public.user_exercises e
    on e.user_id = st.user_id and e.id = b.exercise_id
  left join public.user_profiles up
    on up.id = st.user_id
  where s.status = 'completed'
    and st.completed = true
    and st.tag <> 'warmup'
)
select
  user_id,
  set_id,
  session_id,
  block_id,
  template_id,
  session_title,
  trained_at,
  training_week_start,
  exercise_id,
  exercise_name,
  muscle_group,
  load_mode,
  base_sled_kg,
  is_unilateral,
  target_rep_max,
  set_number,
  tag,
  weight_kg,
  total_load_kg,
  effective_load_score,
  effective_reps,
  min_side_reps,
  round(
    (
      case
        when load_mode = 'assisted_bw' then
          case
            when user_bodyweight_kg is not null then greatest(0, user_bodyweight_kg - weight_kg)
            else 0
          end
        else total_load_kg
      end
    ) * effective_reps,
    2
  ) as working_volume_kg,
  -- Epley estimated 1RM (exact at 1 rep; uses bodyweight - assist for assisted_bw when available)
  case
    when max_side_reps <= 0 then null
    when load_mode = 'assisted_bw' then
      case
        when user_bodyweight_kg is not null then
          case
            when max_side_reps = 1 then round(greatest(0, user_bodyweight_kg - weight_kg), 2)
            else round(greatest(0, user_bodyweight_kg - weight_kg) * (1.0 + max_side_reps / 30.0), 2)
          end
        when max_side_reps = 1 then round(-weight_kg, 2)
        else round((-weight_kg) / (1.0 + max_side_reps / 30.0), 2)
      end
    when max_side_reps = 1 then round(total_load_kg, 2)
    else round(total_load_kg * (1.0 + max_side_reps / 30.0), 2)
  end as estimated_1rm_kg,
  completed
from base_sets;

-- 2. Exercise Progression Time-Series Mart (Window Functions: LAG & Running PB)
create or replace view public.v_exercise_progression
with (security_invoker = true) as
with session_agg as (
  select
    user_id,
    exercise_id,
    max(exercise_name) as exercise_name,
    max(muscle_group) as muscle_group,
    max(load_mode) as load_mode,
    session_id,
    min(trained_at) as trained_at,
    count(*) as working_sets,
    case
      when max(load_mode) = 'assisted_bw' then min(weight_kg)
      else max(weight_kg)
    end as top_weight_kg,
    max(effective_load_score) as best_effective_load_score,
    max(estimated_1rm_kg) as estimated_1rm_kg,
    round(sum(working_volume_kg), 2) as session_volume_kg,
    coalesce(
      bool_and(min_side_reps >= target_rep_max) filter (where tag <> 'dropset'),
      false
    ) as hit_rep_target_all_sets
  from public.v_workout_set_facts
  group by user_id, exercise_id, session_id
)
select
  user_id,
  exercise_id,
  exercise_name,
  muscle_group,
  load_mode,
  session_id,
  trained_at,
  working_sets,
  top_weight_kg,
  best_effective_load_score,
  estimated_1rm_kg,
  session_volume_kg,
  hit_rep_target_all_sets,
  lag(top_weight_kg) over (
    partition by user_id, exercise_id
    order by trained_at asc, session_id asc
  ) as prev_top_weight_kg,
  round(
    top_weight_kg - lag(top_weight_kg) over (
      partition by user_id, exercise_id
      order by trained_at asc, session_id asc
    ),
    2
  ) as weight_delta_kg,
  max(best_effective_load_score) over (
    partition by user_id, exercise_id
    order by trained_at asc, session_id asc
    rows between unbounded preceding and current row
  ) as running_pb_score
from session_agg;

-- 3. Exercise Personal Bests & Overload Readiness Mart
create or replace view public.v_exercise_personal_bests
with (security_invoker = true) as
with ranked_pb as (
  select
    user_id,
    exercise_id,
    exercise_name,
    muscle_group,
    load_mode,
    top_weight_kg as pb_weight_kg,
    estimated_1rm_kg as pb_estimated_1rm_kg,
    trained_at as pb_achieved_at,
    row_number() over (
      partition by user_id, exercise_id
      order by best_effective_load_score desc, estimated_1rm_kg desc nulls last, trained_at desc
    ) as pb_rank
  from public.v_exercise_progression
),
latest_session as (
  select
    user_id,
    exercise_id,
    trained_at as last_trained_at,
    top_weight_kg as latest_weight_kg,
    hit_rep_target_all_sets as ready_to_progress,
    count(*) over (partition by user_id, exercise_id) as total_sessions_logged,
    row_number() over (
      partition by user_id, exercise_id
      order by trained_at desc, session_id desc
    ) as recency_rank
  from public.v_exercise_progression
)
select
  pb.user_id,
  pb.exercise_id,
  pb.exercise_name,
  pb.muscle_group,
  pb.load_mode,
  pb.pb_weight_kg,
  pb.pb_estimated_1rm_kg,
  pb.pb_achieved_at,
  ls.latest_weight_kg,
  ls.last_trained_at,
  ls.total_sessions_logged,
  ls.ready_to_progress
from ranked_pb pb
join latest_session ls
  on ls.user_id = pb.user_id
 and ls.exercise_id = pb.exercise_id
 and ls.recency_rank = 1
where pb.pb_rank = 1;

-- 4. Weekly Training KPIs & Consecutive Week Streak Mart (Gaps-and-Islands SQL)
create or replace view public.v_weekly_training_summary
with (security_invoker = true) as
with weekly_base as (
  select
    s.user_id,
    date_trunc('week', coalesce(s.completed_at, s.started_at))::date as week_start_date,
    count(distinct s.id) as sessions_completed,
    count(distinct (coalesce(s.completed_at, s.started_at) at time zone 'utc')::date) as distinct_training_days,
    count(f.set_id) as working_sets_logged,
    round(coalesce(sum(f.working_volume_kg), 0), 2) as total_volume_kg
  from public.workout_sessions s
  left join public.v_workout_set_facts f
    on f.user_id = s.user_id and f.session_id = s.id
  where s.status = 'completed'
  group by s.user_id, date_trunc('week', coalesce(s.completed_at, s.started_at))::date
),
islands as (
  select
    user_id,
    week_start_date,
    sessions_completed,
    distinct_training_days,
    working_sets_logged,
    total_volume_kg,
    week_start_date - (
      row_number() over (partition by user_id order by week_start_date asc)::int * 7
    ) as streak_group_key
  from weekly_base
)
select
  user_id,
  week_start_date,
  sessions_completed,
  distinct_training_days,
  working_sets_logged,
  total_volume_kg,
  row_number() over (
    partition by user_id, streak_group_key
    order by week_start_date asc
  ) as consecutive_week_streak
from islands;

-- 5. Muscle Group Load & Recovery Readiness Mart
create or replace view public.v_muscle_group_load
with (security_invoker = true) as
select
  user_id,
  muscle_group,
  count(distinct session_id) as sessions_logged,
  count(*) as total_working_sets,
  round(sum(working_volume_kg), 2) as total_volume_kg,
  max(trained_at) as last_trained_at,
  round(extract(epoch from (now() - max(trained_at))) / 3600.0, 1) as hours_since_last_trained,
  least(
    100,
    greatest(
      5,
      round(
        (extract(epoch from (now() - max(trained_at))) / 3600.0) /
        case muscle_group
          when 'lower' then 72.0
          when 'upper' then 48.0
          else 36.0
        end * 100.0
      )
    )
  ) as estimated_recovery_pct
from public.v_workout_set_facts
group by user_id, muscle_group;

-- Grant read access on all analytical views to authenticated users only
revoke all on public.v_workout_set_facts from anon;
revoke all on public.v_exercise_progression from anon;
revoke all on public.v_exercise_personal_bests from anon;
revoke all on public.v_weekly_training_summary from anon;
revoke all on public.v_muscle_group_load from anon;

grant select on public.v_workout_set_facts to authenticated;
grant select on public.v_exercise_progression to authenticated;
grant select on public.v_exercise_personal_bests to authenticated;
grant select on public.v_weekly_training_summary to authenticated;
grant select on public.v_muscle_group_load to authenticated;
