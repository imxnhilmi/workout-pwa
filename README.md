# GymLog — Offline-First Progressive Overload PWA & 3NF Analytics Platform

An offline-first mobile Progressive Web App (PWA) for strength training and progressive overload tracking, backed by a **3NF PostgreSQL data model**, **RLS-enforced atomic sync RPCs**, and **SQL analytics mart views** on Supabase + Vercel.

**Live App:** https://workout-pwa-flame.vercel.app

![GymLog PWA Tech Stack & Data Architecture](./docs/assets/gymlog-tech-stack-architecture.jpg)

<details>
<summary>Interactive Mermaid Architecture Diagram</summary>

```mermaid
flowchart LR
  subgraph Client["Client PWA (Offline-First)"]
    UI["React 19 + TS 5.7 + Vite 6 + Tailwind v4"]
    Views["Workout Logger · Progress · History · Profile & Calendar"]
    SW["Workbox Service Worker (vite-plugin-pwa)"]
  end

  subgraph Local["Local Device Storage"]
    IDB["IndexedDB (Dexie.js 4)\nexercises · templates · sessions"]
    LS["Browser Preferences\nTheme · KG/LB · Auto-Sync Queue"]
  end

  subgraph Vercel["Vercel Edge & API (Node.js ESM)"]
    CDN["Static CDN + CSP / HSTS / Same-Origin Guard"]
    AuthAPI["/api/auth/*\nHttpOnly Secure Cookies + JWT Refresh"]
    SyncAPI["/api/supabase/*\nstatus · push · pull (2 MB bounded JSON)"]
  end

  subgraph Supabase["Supabase PostgreSQL (3NF + Analytics)"]
    SupaAuth["Supabase Auth (auth.users)\n+ public.user_profiles (1:1 Trigger)"]
    OLTP["3NF OLTP Tables + RLS\nuser_exercises · user_templates\nworkout_sessions · workout_blocks · workout_sets"]
    RPC["Atomic SECURITY INVOKER RPCs\nsync_push / sync_pull"]
    Marts["5 SQL Analytics Mart Views\nset_facts · progression · personal_bests\nweekly_summary · muscle_group_load"]
  end

  Client <-->|"Offline-First Read / Write"| Local
  Client <-->|"HTTPS + HttpOnly Cookies"| Vercel
  AuthAPI <-->|"Scoped User JWT"| SupaAuth
  SyncAPI <-->|"Scoped User JWT"| RPC
  RPC <-->|"ACID Tx + RLS"| OLTP
  OLTP -->|"security_invoker = true"| Marts
```

</details>

---

## Key Capabilities

### Offline-First Mobile PWA
- **Instant Local Writes:** Every set, rep, rest timer, and session note persists immediately to browser **IndexedDB (Dexie.js v4)** with transactional updates and full offline support via Workbox (`vite-plugin-pwa`).
- **Progressive Overload Engine:** Automatically tracks top weight, Epley estimated 1RM, working volume, plate-loaded sled math (`+67 kg` base sled), inverted assisted-bodyweight scoring, bilateral & unilateral L/R reps, and **"Ready to Progress"** flags.
- **Mobile-First Experience:** Light & Obsidian Dark themes, instant `KG`/`LB` unit switching, weekly sets & sessions (`-/4`) cards, split-based **Muscle Recovery** readiness, consecutive **Week Streaks**, wall-clock **Rest Timer** with haptics, interactive monthly **Workout Calendar**, type-to-swap exercise combobox, and one-tap plain-text log & JSON backup exports.

### Data Engineering & Security Architecture
- **3NF Relational Schema on PostgreSQL (Supabase):** Migrated from legacy JSONB snapshots to 5 normalized OLTP tables (`user_exercises`, `user_templates`, `workout_sessions`, `workout_blocks`, `workout_sets`) with composite ownership keys `(user_id, id)`, cascading foreign keys, `CHECK` constraints, and targeted time-series/exercise indexes.
- **Zero-Loss ELT Backfill:** Idempotent migration unpacking historical JSONB snapshots into normalized rows while keeping the legacy snapshot table as a rollback archive.
- **SQL Analytics Mart Layer (5 RLS-Aware Views):** Built with `WITH (security_invoker = true)` so BI tools and SQL queries inherit caller RLS automatically:
  - `v_workout_set_facts` — atomic set-grain fact table with sled/unilateral normalization & Epley 1RM
  - `v_exercise_progression` — window-function time series (`LAG()`, running `MAX() OVER`, load deltas)
  - `v_exercise_personal_bests` — ranked PBs (`ROW_NUMBER()`) + overload readiness flags
  - `v_weekly_training_summary` — weekly rollups + gaps-and-islands consecutive week streaks
  - `v_muscle_group_load` — volume, recency, and split-specific recovery readiness
- **Defense-in-Depth Auth & API Security:** Email/password auth via `HttpOnly; Secure; SameSite=Lax` cookies with automatic JWT refresh, `SECURITY INVOKER` ACID sync RPCs, Row-Level Security (`auth.uid() = user_id`), least-privilege grants (`anon` revoked), same-origin CSRF checks, 2 MB bounded JSON parsing, recursive schema validation (`isValidBackupPayload`), and strict Vercel CSP/HSTS headers.

---

## Documentation

| Document | Contents |
| --- | --- |
| [docs/data-model.md](./docs/data-model.md) | 3NF Entity-Relationship Diagram (Mermaid), migration rationale, analytics mart view catalog, and sample SQL queries. |
| [docs/project-structure.md](./docs/project-structure.md) | Complete folder-by-folder and file-by-file reference of the repository. |
| [docs/assets/gymlog-tech-stack-architecture.jpg](./docs/assets/gymlog-tech-stack-architecture.jpg) | Full system, 3NF database, API, and CI/CD architecture diagram. |
| [supabase/queries/elt_reconciliation.sql](./supabase/queries/elt_reconciliation.sql) | Zero-loss ELT row-count reconciliation & RLS/RPC governance checks. |
| [supabase/queries/analytics_marts.sql](./supabase/queries/analytics_marts.sql) | Runnable SQL queries against the 5 PostgreSQL analytics mart views. |

---

## Tech Stack

- **Frontend:** React 19, TypeScript 5.7, Vite 6, Tailwind CSS v4, Lucide Icons, Workbox (`vite-plugin-pwa`)
- **Local Storage:** Dexie.js 4 (IndexedDB) + `localStorage` preferences & auto-sync revision queue
- **Edge & API:** Vercel Static CDN + Node.js ESM Serverless Functions (`/api/auth/*`, `/api/supabase/*`)
- **Cloud Database & Auth:** Supabase Auth + PostgreSQL 3NF tables, RLS policies, `SECURITY INVOKER` RPCs, and analytical views
- **Testing:** Vitest, React Testing Library, `jsdom`, `fake-indexeddb` (**8 test suites / 43 tests**)

---

## Local Development

### 1. Install dependencies
```bash
npm install
```

### 2. Configure server-only environment variables
Copy `.env.example` to `.env.local` and set your Supabase credentials (never prefix secrets with `VITE_`):
```env
SUPABASE_URL=https://<your-project-ref>.supabase.co
SUPABASE_API_KEY=<your-publishable-or-anon-key>
```

### 3. Apply Supabase SQL Migrations (in order)
Run these in **Supabase Dashboard → SQL Editor**:
1. `supabase/migrations/20261202_user_profiles_and_auth.sql`
2. `supabase/migrations/20261203_01_normalized_workout_schema.sql`
3. `supabase/migrations/20261203_02_analytics_mart_views.sql`

### 4. Run dev server, tests, and production build
```bash
npm run dev     # Vite dev server + local /api/* middleware
npm test        # Run all 8 Vitest test suites (43 tests)
npm run build   # Strict tsc (client + server) + Vite PWA production build
```
