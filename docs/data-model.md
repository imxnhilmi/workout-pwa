# GymLog — Relational Data Model & Analytics Layer

This document details the **3NF PostgreSQL schema**, **zero-loss JSONB-to-relational ELT backfill**, **RLS-enforced atomic sync RPCs**, and **analytics mart views** introduced on branch `feat/normalized-sql-schema`.

---

## Why Migrate from JSONB Snapshots to 3NF SQL?

Initially, GymLog synced a single `jsonb` snapshot per user in `public.workout_snapshots`. While fast for prototyping, normalizing into relational tables solves three production data-engineering limitations:

1. **Strict Schema Enforcement at the Storage Layer:** Exact numeric types (`numeric(6,2)`, `numeric(7,2)`, `smallint`), domain `CHECK` constraints, and cascading foreign keys prevent malformed data at the database boundary.
2. **Direct SQL Analytics & BI Compatibility:** Every logged set is an atomic SQL row, enabling window-function progression marts, gaps-and-islands week-streak analytics, and direct connections from dbt, Metabase, Looker Studio, or Power BI.
3. **Multi-Tenant Governance:** Every table uses composite ownership keys `(user_id, id)`, Row-Level Security (`auth.uid() = user_id`), and `WITH (security_invoker = true)` analytical views so every query inherits caller RLS automatically.

---

## Entity-Relationship Diagram (3NF)

```mermaid
erDiagram
    AUTH_USERS ||--o| USER_PROFILES : "1:1 profile"
    AUTH_USERS ||--o{ USER_EXERCISES : "owns"
    AUTH_USERS ||--o{ USER_TEMPLATES : "owns"
    AUTH_USERS ||--o{ WORKOUT_SESSIONS : "logs"
    WORKOUT_SESSIONS ||--o{ WORKOUT_BLOCKS : "contains (ordered)"
    WORKOUT_BLOCKS ||--o{ WORKOUT_SETS : "contains (ordered)"

    USER_PROFILES {
        uuid id PK
        text email
        text display_name
        int default_rest_seconds
        numeric bodyweight_kg
        text training_goal
        timestamptz updated_at
    }

    USER_EXERCISES {
        uuid user_id PK
        text id PK
        text name
        text category
        text load_mode
        numeric base_sled_kg
        boolean is_unilateral
        smallint default_working_sets
        smallint target_rep_max
        numeric default_increment_kg
        text[] suggested_swap_ids
        timestamptz created_at
    }

    USER_TEMPLATES {
        uuid user_id PK
        text id PK
        text name
        text[] default_exercise_ids
        timestamptz updated_at
    }

    WORKOUT_SESSIONS {
        uuid user_id PK
        text id PK
        text template_id
        text title
        text status
        timestamptz started_at
        timestamptz completed_at
        text session_notes
        timestamptz updated_at
    }

    WORKOUT_BLOCKS {
        uuid user_id PK
        text id PK
        text session_id FK
        smallint position
        text exercise_id
        text exercise_name
        text load_mode
        numeric base_sled_kg
        boolean is_unilateral
        smallint target_rep_max
        smallint rest_seconds
    }

    WORKOUT_SETS {
        uuid user_id PK
        text id PK
        text block_id FK
        text session_id FK
        smallint set_number
        text tag
        numeric weight_kg
        numeric total_weight_kg
        smallint reps
        smallint reps_left
        smallint reps_right
        boolean completed
    }
```

---

## Migrations & Execution Order

Run both migrations sequentially in **Supabase Dashboard → SQL Editor** before merging `feat/normalized-sql-schema` into `main`:

1. **`supabase/migrations/20261203_01_normalized_workout_schema.sql`**
   - Creates `user_exercises`, `user_templates`, `workout_sessions`, `workout_blocks`, and `workout_sets`.
   - Creates 6 indexes optimized for user-scoped time-series and per-exercise queries.
   - Enables RLS (`auth.uid() = user_id`), revokes `anon`, and grants `SELECT, INSERT, UPDATE, DELETE` to `authenticated`.
   - Creates two `SECURITY INVOKER` ACID RPC functions:
     - `public.sync_push_normalized_workout_state(p_payload jsonb)`
     - `public.sync_pull_normalized_workout_state()`
   - Executes an idempotent **ELT backfill** unpacking all existing `public.workout_snapshots` rows into the 5 normalized tables while preserving `public.workout_snapshots` as an immutable rollback archive.

2. **`supabase/migrations/20261203_02_analytics_mart_views.sql`**
   - Builds 5 RLS-aware (`WITH (security_invoker = true)`) PostgreSQL analytical views:

| View | Grain | SQL Techniques Demonstrated |
| --- | --- | --- |
| `public.v_workout_set_facts` | 1 row per completed working set | Plate-loaded sled & assisted-BW normalization, unilateral rep averaging, Epley estimated 1RM |
| `public.v_exercise_progression` | 1 row per `(user, exercise, session)` | Window functions (`LAG()`, running `MAX() OVER`), session-over-session load delta, `BOOL_AND()` overload check |
| `public.v_exercise_personal_bests` | 1 row per `(user, exercise)` | `ROW_NUMBER() OVER (PARTITION BY ...)` ranking + latest session readiness join |
| `public.v_weekly_training_summary` | 1 row per `(user, week_start_date)` | `date_trunc('week', ...)` rollups + **gaps-and-islands** consecutive week-streak calculation |
| `public.v_muscle_group_load` | 1 row per `(user, muscle_group)` | Volume & recency aggregation + split-specific recovery readiness (`72h` lower / `48h` upper / `36h` arms) |

---

## Sample Analytics Queries

### Verify Backfill Row Counts
```sql
select 'user_exercises' as tbl, count(*) from public.user_exercises
union all select 'user_templates', count(*) from public.user_templates
union all select 'workout_sessions', count(*) from public.workout_sessions
union all select 'workout_blocks', count(*) from public.workout_blocks
union all select 'workout_sets', count(*) from public.workout_sets;
```

### Top Personal Bests & Exercises Ready to Progress
```sql
select
  exercise_name,
  muscle_group,
  pb_weight_kg,
  pb_estimated_1rm_kg,
  total_sessions_logged,
  ready_to_progress
from public.v_exercise_personal_bests
order by ready_to_progress desc, total_sessions_logged desc;
```

### Weekly Training Volume & Consecutive Week Streaks
```sql
select
  week_start_date,
  sessions_completed,
  working_sets_logged,
  total_volume_kg,
  consecutive_week_streak
from public.v_weekly_training_summary
order by week_start_date desc;
```

### Exercise Progression Timeline (Incline DB Chest Press)
```sql
select
  trained_at::date as workout_date,
  top_weight_kg,
  prev_top_weight_kg,
  weight_delta_kg,
  estimated_1rm_kg,
  session_volume_kg
from public.v_exercise_progression
where exercise_id = 'incline-db-chest-press'
order by trained_at asc;
```
