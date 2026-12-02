# GymLog PWA — Project Structure Guide

A complete reference explaining the purpose of every folder and file in the `workout-app` repository.

![GymLog PWA Tech Stack Architecture](./assets/gymlog-tech-stack-architecture.jpg)

---

## High-Level Directory Tree

```text
workout-app/
├── api/                 # Vercel Serverless Function entry points (/api/*)
├── docs/                # Architecture diagram, specs, plans, and guides
├── public/              # Static PWA icons and manifest assets
├── server/              # Shared Node.js backend logic (auth, sync, security, Vite middleware)
├── src/                 # React + TypeScript offline-first PWA frontend
│   ├── components/      # UI views, cards, modals, and UI integration tests
│   ├── db/              # Dexie (IndexedDB) schema, queries, default exercises, and DB tests
│   ├── domain/          # Pure business logic (overload math, units, recovery, calendar, validation)
│   ├── services/        # Client API/sync orchestration, JSON backup/export, clipboard
│   └── types/           # Shared TypeScript interfaces for workouts and auth/profiles
├── supabase/            # SQL database migrations (tables, triggers, RLS policies, grants)
├── index.html           # Vite HTML entry shell, fonts, and theme metadata
├── package.json         # Dependencies, npm scripts, and ESM module configuration
├── tsconfig.json        # Strict TypeScript config for client code (src/)
├── tsconfig.server.json # Strict TypeScript config for server code (api/ and server/)
├── vercel.json          # Vercel production security headers and routing configuration
└── vite.config.ts       # Vite 6, React, Tailwind CSS v4, Workbox PWA, and Vitest config
```

---

## Root Configuration & Entry Files

| File | Purpose |
| --- | --- |
| `.env.example` | Template listing required server-only environment variables (`SUPABASE_URL`, `SUPABASE_API_KEY`). Never commit real `.env` files or prefix secrets with `VITE_`. |
| `.gitignore` | Excludes build artifacts (`dist/`), dependencies (`node_modules/`), secrets (`.env*`, `*.pem`, `*.key`), local files (`*.local`), and editor metadata from Git. |
| `index.html` | Single-page HTML shell loading **Inter** and **JetBrains Mono** fonts, PWA icon links, theme-color metadata (`#F8FAFC`), light/obsidian dark body classes, and `src/main.tsx`. |
| `package.json` | Defines project metadata (`"type": "module"`), npm scripts (`dev`, `build`, `preview`, `test`), runtime dependencies (React 19, Dexie 4, Lucide icons), and dev/test tools (Vite 6, Tailwind v4, TypeScript, Vitest). |
| `package-lock.json` | Exact locked dependency tree ensuring reproducible installs locally and on Vercel CI. |
| `README.md` | Top-level portfolio overview covering live demo, architecture diagram, 3NF data model & analytics mart highlights, tech stack, and local setup instructions. |
| `tsconfig.json` | Strict TypeScript compiler configuration for browser/client source files under `src/`. |
| `tsconfig.server.json` | Strict TypeScript compiler configuration for Node.js serverless endpoints under `api/` and `server/`. |
| `vercel.json` | Production Vercel config enforcing security headers (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`), `no-store` caching on `/api/*`, and SPA routing. |
| `vite.config.ts` | Configures Vite with React, Tailwind CSS v4 (`@tailwindcss/vite`), local API dev middleware (`supabaseApiPlugin`), Workbox service worker generation (`vite-plugin-pwa` with `/api/` excluded from navigation fallback), and Vitest (`jsdom`). |

---

## `api/` — Vercel Serverless Functions

Thin HTTP route handlers deployed automatically by Vercel as Node.js ESM serverless functions. Each validates same-origin headers, parses bounded JSON bodies, and delegates to `server/`.

| Path | Purpose |
| --- | --- |
| `api/auth/` | Dynamic route directory for authentication and user profile endpoints. |
| `api/auth/[action].ts` | Handles `GET /api/auth/session`, `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, and `PUT /api/auth/profile`. Manages `HttpOnly; Secure; SameSite=Lax` cookies and auto-refreshes expiring JWTs. |
| `api/supabase/` | Dynamic route directory for cloud workout snapshot sync endpoints. |
| `api/supabase/[action].ts` | Handles `GET /api/supabase/status`, `POST /api/supabase/push`, and `POST /api/supabase/pull`, authenticating each request via the user's `HttpOnly` session cookies before talking to Supabase. |

---

## `server/` — Shared Node.js Backend Logic

Framework-agnostic server modules imported by both Vercel Serverless Functions (`api/`) and local Vite dev middleware so dev and production behave identically.

| File | Purpose |
| --- | --- |
| `server/apiSecurity.ts` | Core HTTP security primitives: `HttpOnly`/`Secure`/`SameSite=Lax` cookie parsing/setting/clearing, same-origin CSRF verification (`verifySameOrigin`), bounded JSON body reader (2 MB limit with `PayloadTooLargeError`), and HTTPS detection. |
| `server/supabaseAuth.ts` | Supabase Auth REST client and input validators: email/password validation, profile bounds validation (`displayName`, `bodyweightKg`, `defaultRestSeconds`, `trainingGoal`), login/signup/token-refresh/logout, and `public.user_profiles` read/upsert scoped to the user's JWT. |
| `server/supabaseSync.ts` | Supabase normalized relational sync client: safe HTTPS URL validation (blocks SSRF/private hosts), status reporting, strict payload validation via `isValidBackupPayload()`, and atomic per-user push/pull via the `SECURITY INVOKER` Postgres RPCs (`sync_push_normalized_workout_state` / `sync_pull_normalized_workout_state`). |
| `server/supabaseApiPlugin.ts` | Vite dev-server middleware plugin that mounts `/api/auth/*` and `/api/supabase/*` locally during `npm run dev` using the exact same handlers as Vercel production. |
| `server/__tests__/supabaseSync.test.ts` | Co-located server unit tests covering the normalized relational RPC push/pull endpoints, user Bearer JWT forwarding, empty-user handling, `PGRST202` missing-schema detection, RLS errors, and reconstructed payload validation. |

---

## `src/` — React PWA Frontend

### Root Application Files

| File | Purpose |
| --- | --- |
| `src/main.tsx` | Application bootstrap: mounts React into `#root` and wraps `<App />` in `AppErrorBoundary` for graceful crash recovery. |
| `src/App.tsx` | Top-level app shell managing the 4-tab navigation (`Workout`, `Progress`, `History`, `Profile`), sticky frosted top bar (logo, consecutive week-streak badge `🔥 Nw`, sync pill, profile shortcut), floating frosted bottom dock, Light/Obsidian Dark theme state, `KG`/`LB` unit preference, auth session lifecycle, account-switch isolation, and debounced automatic cloud sync. |
| `src/index.css` | Tailwind CSS v4 entry (`@import "tailwindcss"`), class-based dark mode (`@custom-variant dark`), custom Obsidian Dark theme tokens, `.tabular-nums`, `.no-scrollbar`, button press micro-interactions, and tab entrance animations. |

### `src/components/` — UI Views & Components

| File | Purpose |
| --- | --- |
| `src/components/ActiveWorkoutView.tsx` | Primary **Workout** tab. In launcher mode: renders training split overview, interactive `ready to progress` filter pill, `<WeeklyOverviewCards />`, hero `"Up next"` split card, collapsible secondary splits, and custom session launcher. In active mode: renders live elapsed timer, progress bar, exercise cards, session notes, two-step `Discard`, `Complete Workout`, and post-workout plain-text summary. |
| `src/components/WeeklyOverviewCards.tsx` | Reusable Workout-tab dashboard cards displaying **Sets Logged (this week)**, **Weekly sessions (`X/4`)** with 4-segment progress bar, and **Muscle Recovery** readiness for Upper, Lower, and Arms. |
| `src/components/ExerciseBlockCard.tsx` | Individual exercise logging card inside an active workout: weight/rep inputs with `KG`/`LB` conversion, plate-loaded sled total display, micro-increment step buttons, effort tags (`warmup`, `2 RIR`, `1 RIR`, `fail`), Bilateral / Unilateral L/R toggle, set completion checkmark (triggers rest timer), `+ Add Set`, and `Swap` trigger. |
| `src/components/RestTimerBar.tsx` | Floating high-contrast rest countdown bar positioned above the bottom dock. Uses wall-clock timestamps (`visibilitychange`-aware so backgrounded mobile browsers stay accurate), `-15s` / `+30s` / preset buttons (`90s`, `120s`, `180s`), Restart/Skip controls, and haptic vibration cue on completion. |
| `src/components/SwapExerciseModal.tsx` | Type-to-swap / add-exercise modal with live search across the exercise library, suggested swaps with live PB previews, and on-the-fly custom exercise creation (with optional Unilateral L/R toggle). |
| `src/components/AnalyticsView.tsx` | **Progress** tab: compact 3-column mobile KPI cards (Volume, Sessions, Ready), **Key Lift Progression** card with mini sparkline bars, interactive SVG progression chart (`Top Weight`, `Estimated 1RM`, `Total Working Volume`), and searchable/filterable **Personal Best Directory**. |
| `src/components/HistoryExportView.tsx` | **History** tab: expandable completed session cards with split avatars, real computed volume & duration, per-exercise summaries, formatted plain-text workout log preview, `Copy as Text Log`, and two-step Delete confirmation. |
| `src/components/ProfileView.tsx` | **Profile** tab: Mon–Sun **Weekly Goal** tracker with current & best **Week Streak** badge, `<WorkoutCalendarCard />`, **Preferences** (`KG`/`LB` unit toggle and Light/Obsidian Dark switch), Email/Password sign-in & sign-up forms, `user_profiles` settings editor, manual `Sync now`, JSON backup export, and two-step `Sign out`. |
| `src/components/WorkoutCalendarCard.tsx` | Reusable interactive monthly **Workout Calendar** (Monday-first grid) with month navigation, Today shortcut, emerald-marked workout dates, multi-session indicator dots, and tap-to-inspect session summaries. |
| `src/components/__tests__/App.integration.test.tsx` | End-to-end UI integration tests covering template launching, Swap modal live PB & reset behavior, bilateral/unilateral toggling, plate-loaded sled math, draft session note persistence across tab switches, wall-clock RestTimerBar + vibration, new-user empty state, two-step discard confirmation, and Profile auth/calendar flows. |

### `src/db/` — Offline IndexedDB Persistence (Dexie.js)

| File | Purpose |
| --- | --- |
| `src/db/database.ts` | Defines `WorkoutDatabase` (`GymWorkoutPWA`) with `exercises`, `templates`, and `sessions` tables. Provides idempotent `ensureSeeded()` (seeds exercises & templates only, keeping new users at 0 sessions), `resetLocalDatabaseForAccountSwitch()`, transactional session/set CRUD mutations, type-to-swap resolution, and historical PB/progression queries (`getExerciseHistoryAndPB`, `getAllExercisesHistoryAndPB`). |
| `src/db/seedData.ts` | Default brand-agnostic catalog of 26 exercises (`INITIAL_EXERCISES`) across `upper`, `lower`, and `arms` (including load modes, base sled weight, unilateral flags, increments, and swap suggestions) plus the 3 default split templates (`DEFAULT_TEMPLATES`). |
| `src/db/__tests__/seedFixtures.ts` | Test-only sample workout history (`SAMPLE_HISTORY_SESSIONS`) used exclusively by automated tests to verify progression math and PB calculations—never bundled into the production app. |
| `src/db/__tests__/database.test.ts` | Unit tests verifying clean new-user seeding, template structure, type-to-swap deduplication, unilateral rep preservation, PB & overload calculations, transactional concurrent set updates, input sanitization, and edge cases. |

### `src/domain/` — Pure Domain Logic & Validators

Zero React or DOM dependencies—pure TypeScript functions tested in isolation.

| File | Purpose |
| --- | --- |
| `src/domain/calculations.ts` | Progressive overload engine: effective load scoring (including `plate_per_side` sled math and inverted `assisted_bw` scoring), Epley estimated 1RM, `"Ready to Progress"` evaluation across working sets, and default set effort tags. |
| `src/domain/backupValidation.ts` | Strict recursive runtime schema validator (`isValidBackupPayload`) shared by client import and server push endpoints. Enforces array/string/numeric bounds and blocks malformed or prototype-polluting JSON payloads (`__proto__`, `constructor`, `prototype`). |
| `src/domain/textExport.ts` | Formats any completed session or exercise block into clean plain-text notes (including sled totals like `65 kg/side = 197 kg total` and unilateral `L/R` rep notation). |
| `src/domain/units.ts` | Persistent `WeightUnit` (`'kg' \| 'lb'`) and theme (`'light' \| 'dark'`) localStorage helpers plus display/storage weight conversion and compact volume formatting (`46.3k kg`, `102.1k lb`). |
| `src/domain/workoutMetrics.ts` | Pure date/analytics helpers for the current Mon–Sun week summary (`setsLoggedThisWeek`, `sessionsThisWeek`, `dayActive`), consecutive week streaks (`computeWeekStreak` with current/best streak tracking), muscle recovery readiness (`Upper` 48h / `Lower` 72h / `Arms` 36h), and Monday-first monthly workout calendar grids (`buildWorkoutCalendarMonth`). |
| `src/domain/__tests__/calculations.test.ts` | Unit tests for plate-loaded sled totals, assisted bodyweight scoring, Epley 1RM, and progressive overload readiness rules. |
| `src/domain/__tests__/textExport.test.ts` | Unit tests for plain-text session and exercise formatting (standard, sled, and unilateral L/R sets). |
| `src/domain/__tests__/workoutMetrics.test.ts` | Unit tests for weekly working-set/session bounds, muscle recovery tiers, and monthly calendar marked dates. |

### `src/services/` — Client API, Sync & Browser Services

| File | Purpose |
| --- | --- |
| `src/services/authService.ts` | Browser client for `/api/auth/*` (`fetchAuthSession`, `signUpWithEmail`, `loginWithEmail`, `logoutUser`, `saveUserProfile`) using `credentials: 'same-origin'`, plus local last-signed-in user ID tracking for clean multi-user account switches. |
| `src/services/autoSync.ts` | Single-flight automatic cloud sync coordinator (`runAutoSyncCycle`, `pushAutoSyncNow`). Tracks local mutation revisions so in-flight pulls never clobber concurrent local edits, queues offline changes automatically, and retries when the browser comes back online or returns to foreground. |
| `src/services/backupService.ts` | Exports/imports full IndexedDB JSON snapshots (`exportDatabasePayload`, `importDatabasePayload`), triggers Web Share API or fallback file download (`shareOrDownloadBackupFile`), and performs authenticated `/api/supabase/*` status/push/pull calls. |
| `src/services/clipboard.ts` | Resilient clipboard copy utility using `navigator.clipboard.writeText` with a legacy `textarea` fallback for older mobile browsers. |
| `src/services/__tests__/autoSync.test.ts` | Unit tests covering guest mode, offline queuing, revision-safe pull/push ordering, empty remote bootstrapping, and single-flight deduplication. |
| `src/services/__tests__/backupService.test.ts` | Unit tests covering JSON export/restore round-trips, malicious payload rejection, Web Share/download fallback, cookie flags, same-origin checks, bounded body parsing, and server auth/sync validators. |

### `src/types/` — TypeScript Interfaces

| File | Purpose |
| --- | --- |
| `src/types/workout.ts` | Core workout data models: `Category`, `LoadMode`, `SetTag`, `Exercise`, `WorkoutTemplate`, `WorkoutSetLog`, `WorkoutExerciseBlock`, `WorkoutSession`, and `BackupPayload`. |
| `src/types/auth.ts` | Authentication and profile data models: `AuthUser`, `UserProfile`, `AuthSessionResponse`, `AuthActionResult`, and `ProfileUpdateInput`. |

---

## `supabase/` — Database Migrations & Analytics SQL

| File | Purpose |
| --- | --- |
| `supabase/migrations/20261202_user_profiles_and_auth.sql` | Initial multi-user auth migration creating `public.user_profiles` (with signup trigger) and legacy `public.workout_snapshots` with RLS policies and `authenticated` grants. |
| `supabase/migrations/20261203_01_normalized_workout_schema.sql` | 3NF relational migration creating `user_exercises`, `user_templates`, `workout_sessions`, `workout_blocks`, and `workout_sets`, indexes, RLS policies, atomic `SECURITY INVOKER` sync RPCs, and idempotent ELT backfill from `workout_snapshots`. |
| `supabase/migrations/20261203_02_analytics_mart_views.sql` | Analytics engineering mart views (`v_workout_set_facts`, `v_exercise_progression`, `v_exercise_personal_bests`, `v_weekly_training_summary`, `v_muscle_group_load`) with `security_invoker = true` for RLS-safe BI/SQL querying. |
| `supabase/queries/elt_reconciliation.sql` | Data-quality reconciliation script verifying zero-loss snapshot-to-3NF row parity, RLS enablement, `anon` privilege revocation, and `SECURITY INVOKER` RPC settings. |
| `supabase/queries/analytics_marts.sql` | Runnable SQL showcase queries against all 5 PostgreSQL analytics mart views (PBs, progression timelines, weekly volume/streaks, muscle load, and monthly rollups). |

---

## `public/` — Static PWA Assets

| File | Purpose |
| --- | --- |
| `public/icon.svg` | Scalable vector GymLog app icon used as browser favicon. |
| `public/apple-touch-icon.png` | 180×180 PNG icon for iOS "Add to Home Screen" installation. |
| `public/icon-192.png` | 192×192 PNG manifest icon for Android/Chrome PWA install prompts. |
| `public/icon-512.png` | 512×512 PNG manifest icon for PWA splash screens and app launchers. |

---

## `docs/` — Documentation & Architecture

| File | Purpose |
| --- | --- |
| `docs/assets/gymlog-tech-stack-architecture.jpg` | Visual 3NF system and tech stack architecture diagram covering Client PWA, IndexedDB, Vercel Edge/API, Supabase 3NF tables + 5 Analytics Mart Views, and CI/CD. |
| `docs/data-model.md` | Relational 3NF ERD, migration rationale, ELT backfill guide, analytics mart view reference, and sample SQL queries. |
| `docs/project-structure.md` | This file — directory-by-directory and file-by-file reference of the repository. |
| `docs/archive/specs/2026-11-13-gym-workout-pwa-design.md` | Archived initial product and technical design specification from the first prototype phase. |
| `docs/archive/plans/2026-11-13-gym-workout-pwa.md` | Archived step-by-step implementation plan from the first prototype phase. |

---

## Generated & Local-Only Folders (Not Tracked in Git)

| Folder / File | Purpose |
| --- | --- |
| `node_modules/` | Installed npm packages (`npm install`). |
| `dist/` | Production build output generated by `npm run build` (minified JS/CSS bundles, `manifest.webmanifest`, `registerSW.js`, and Workbox `sw.js`). |
| `.env` / `.env.local` | Local server-only Supabase credentials for `npm run dev` (ignored by Git). |
