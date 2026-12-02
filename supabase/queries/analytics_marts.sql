-- ============================================================================
-- GymLog Analytics Mart Example Queries
-- ============================================================================
-- Runnable portfolio queries against the 5 RLS-aware PostgreSQL mart views.
-- Because every view uses WITH (security_invoker = true), results are
-- automatically scoped to the authenticated user when run via PostgREST/JWT.
-- ============================================================================

-- 1. Personal Bests & Exercises Currently Ready for Progressive Overload
select
  exercise_name,
  muscle_group,
  pb_weight_kg,
  pb_estimated_1rm_kg,
  total_sessions_logged,
  last_trained_at::date as last_trained_date,
  ready_to_progress
from public.v_exercise_personal_bests
order by ready_to_progress desc, total_sessions_logged desc, exercise_name asc;

-- 2. Weekly Training Volume, Working Sets & Consecutive Week Streaks
select
  week_start_date,
  sessions_completed,
  distinct_training_days,
  working_sets_logged,
  total_volume_kg,
  consecutive_week_streak
from public.v_weekly_training_summary
order by week_start_date desc;

-- 3. Session-over-Session Progression Timeline (Window Functions: LAG & Running PB)
select
  trained_at::date as workout_date,
  exercise_name,
  working_sets,
  top_weight_kg,
  prev_top_weight_kg,
  weight_delta_kg,
  estimated_1rm_kg,
  session_volume_kg,
  hit_rep_target_all_sets
from public.v_exercise_progression
where exercise_id = 'incline-db-chest-press'
order by trained_at asc;

-- 4. Muscle Group Load Distribution & Estimated Recovery Readiness
select
  muscle_group,
  sessions_logged,
  total_working_sets,
  total_volume_kg,
  last_trained_at::date as last_trained_date,
  hours_since_last_trained,
  estimated_recovery_pct
from public.v_muscle_group_load
order by total_volume_kg desc;

-- 5. Monthly Volume & Intensity Rollup (Set-Grain Fact View)
select
  date_trunc('month', trained_at)::date as training_month,
  count(distinct session_id) as sessions_completed,
  count(*) as working_sets_logged,
  round(sum(working_volume_kg), 2) as total_volume_kg,
  round(avg(estimated_1rm_kg), 1) as avg_set_1rm_kg
from public.v_workout_set_facts
group by date_trunc('month', trained_at)::date
order by training_month desc;
