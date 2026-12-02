import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Download,
  LogOut,
  Moon,
  RefreshCw,
  Sun,
  User,
} from 'lucide-react';
import type { WeightUnit } from '../domain/units';
import {
  buildWorkoutCalendarMonth,
  computeWeeklyWorkoutSummary,
  computeWeekStreak,
} from '../domain/workoutMetrics';
import {
  loginWithEmail,
  saveUserProfile,
  signUpWithEmail,
} from '../services/authService';
import type { AutoSyncStatus } from '../services/autoSync';
import { shareOrDownloadBackupFile } from '../services/backupService';
import type { AuthUser, UserProfile } from '../types/auth';
import type { WorkoutSession } from '../types/workout';

interface ProfileViewProps {
  authConfigured: boolean;
  user: AuthUser | null;
  profile: UserProfile | null;
  profileWarning?: string;
  syncStatus: AutoSyncStatus;
  sessions?: WorkoutSession[];
  weightUnit?: WeightUnit;
  theme?: 'light' | 'dark';
  onChangeWeightUnit?: (unit: WeightUnit) => void;
  onToggleTheme?: () => void;
  onAuthSuccess: (user: AuthUser, profile: UserProfile | null) => Promise<void> | void;
  onProfileUpdated: (profile: UserProfile) => void;
  onLogout: () => Promise<void> | void;
  onSyncNow: () => Promise<void> | void;
}

const REST_PRESETS = [90, 120, 150, 180];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const WEEKLY_TARGET = 4;

export const ProfileView: React.FC<ProfileViewProps> = ({
  authConfigured,
  user,
  profile,
  profileWarning,
  syncStatus,
  sessions = [],
  weightUnit = 'kg',
  theme = 'light',
  onChangeWeightUnit,
  onToggleTheme,
  onAuthSuccess,
  onProfileUpdated,
  onLogout,
  onSyncNow,
}) => {
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signupName, setSignupName] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [authStatus, setAuthStatus] = useState<{
    kind: 'idle' | 'error' | 'success';
    text: string;
  }>({ kind: 'idle', text: '' });
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);

  // Profile form state
  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [defaultRestSeconds, setDefaultRestSeconds] = useState(
    profile?.defaultRestSeconds ?? 120
  );
  const [bodyweightInput, setBodyweightInput] = useState(
    profile?.bodyweightKg !== null && profile?.bodyweightKg !== undefined
      ? String(profile.bodyweightKg)
      : ''
  );
  const [trainingGoal, setTrainingGoal] = useState(profile?.trainingGoal ?? '');
  const [profileErrors, setProfileErrors] = useState<Record<string, string>>({});
  const [profileStatus, setProfileStatus] = useState<{
    kind: 'idle' | 'error' | 'success';
    text: string;
  }>({ kind: 'idle', text: '' });
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  const [isSyncingNow, setIsSyncingNow] = useState(false);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const [calendarCursor, setCalendarCursor] = useState<{ year: number; monthIndex: number }>(
    () => {
      const today = new Date();
      return { year: today.getFullYear(), monthIndex: today.getMonth() };
    }
  );
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);

  const weekly = useMemo(
    () => computeWeeklyWorkoutSummary(sessions, WEEKLY_TARGET),
    [sessions]
  );

  const weekStreak = useMemo(() => computeWeekStreak(sessions), [sessions]);

  const calendarMonth = useMemo(
    () => buildWorkoutCalendarMonth(sessions, calendarCursor.year, calendarCursor.monthIndex),
    [sessions, calendarCursor.year, calendarCursor.monthIndex]
  );

  const selectedCalendarDay = useMemo(
    () =>
      selectedDateKey
        ? calendarMonth.days.find((d) => d.dateKey === selectedDateKey && d.sessions.length > 0) ??
          null
        : null,
    [calendarMonth.days, selectedDateKey]
  );

  const handleShiftMonth = (delta: number) => {
    setCalendarCursor((prev) => {
      const shifted = new Date(prev.year, prev.monthIndex + delta, 1);
      return { year: shifted.getFullYear(), monthIndex: shifted.getMonth() };
    });
    setSelectedDateKey(null);
  };

  const handleJumpToday = () => {
    const today = new Date();
    setCalendarCursor({ year: today.getFullYear(), monthIndex: today.getMonth() });
    setSelectedDateKey(null);
  };

  useEffect(() => {
    setDisplayName(profile?.displayName ?? '');
    setDefaultRestSeconds(profile?.defaultRestSeconds ?? 120);
    setBodyweightInput(
      profile?.bodyweightKg !== null && profile?.bodyweightKg !== undefined
        ? String(profile.bodyweightKg)
        : ''
    );
    setTrainingGoal(profile?.trainingGoal ?? '');
  }, [profile]);

  useEffect(() => {
    if (!confirmLogout) return;
    const id = window.setTimeout(() => setConfirmLogout(false), 4000);
    return () => window.clearTimeout(id);
  }, [confirmLogout]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};
    const trimmedEmail = email.trim();
    if (!EMAIL_RE.test(trimmedEmail)) {
      errors.email = 'Write an email address with an @ symbol.';
    }
    if (password.length < 8) {
      errors.password = 'Enter a password with at least 8 characters.';
    }
    if (authMode === 'signup' && signupName.trim().length > 80) {
      errors.displayName = 'Keep display name to 80 characters or fewer.';
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setAuthStatus({
        kind: 'error',
        text: `Fix ${Object.keys(errors).length} field${Object.keys(errors).length > 1 ? 's' : ''} above and try again.`,
      });
      return;
    }

    setIsSubmittingAuth(true);
    setAuthStatus({ kind: 'idle', text: '' });

    try {
      const result =
        authMode === 'signup'
          ? await signUpWithEmail({
              email: trimmedEmail,
              password,
              displayName: signupName.trim(),
            })
          : await loginWithEmail({
              email: trimmedEmail,
              password,
            });

      if (!result.ok) {
        setAuthStatus({ kind: 'error', text: result.message });
        return;
      }

      if (result.needsEmailConfirmation || !result.authenticated || !result.user) {
        setAuthStatus({ kind: 'success', text: result.message });
        setAuthMode('login');
        setPassword('');
        return;
      }

      setPassword('');
      setAuthStatus({ kind: 'success', text: result.message });
      await onAuthSuccess(result.user, result.profile ?? null);
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};

    if (displayName.trim().length > 80) {
      errors.displayName = 'Display name must be 80 characters or fewer.';
    }
    if (
      !Number.isFinite(defaultRestSeconds) ||
      defaultRestSeconds < 30 ||
      defaultRestSeconds > 600
    ) {
      errors.defaultRestSeconds = 'Choose a rest timer between 30 and 600 seconds.';
    }

    let parsedBodyweight: number | null = null;
    if (bodyweightInput.trim() !== '') {
      const bw = Number(bodyweightInput);
      if (!Number.isFinite(bw) || bw < 20 || bw > 350) {
        errors.bodyweightKg = 'Enter a bodyweight between 20 and 350 kg, or leave blank.';
      } else {
        parsedBodyweight = Math.round(bw * 100) / 100;
      }
    }

    if (trainingGoal.trim().length > 240) {
      errors.trainingGoal = 'Keep your training goal under 240 characters.';
    }

    setProfileErrors(errors);
    if (Object.keys(errors).length > 0) {
      setProfileStatus({ kind: 'error', text: 'Check the highlighted fields and save again.' });
      return;
    }

    setIsSavingProfile(true);
    setProfileStatus({ kind: 'idle', text: '' });

    try {
      const res = await saveUserProfile({
        displayName: displayName.trim(),
        defaultRestSeconds: Math.trunc(defaultRestSeconds),
        bodyweightKg: parsedBodyweight,
        trainingGoal: trainingGoal.trim(),
      });
      if (!res.ok || !res.profile) {
        setProfileStatus({ kind: 'error', text: res.message });
        return;
      }
      onProfileUpdated(res.profile);
      setProfileStatus({ kind: 'success', text: 'Profile saved to your account.' });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleExportBackup = async () => {
    setBackupMessage(null);
    try {
      const outcome = await shareOrDownloadBackupFile();
      if (outcome === 'downloaded') {
        setBackupMessage('Downloaded JSON workout backup.');
      } else if (outcome === 'shared') {
        setBackupMessage('Shared workout backup.');
      }
    } catch {
      setBackupMessage('Unable to export backup file.');
    }
  };

  const handleManualSync = async () => {
    if (isSyncingNow) return;
    setIsSyncingNow(true);
    try {
      await onSyncNow();
    } finally {
      setIsSyncingNow(false);
    }
  };

  const handleLogoutClick = async () => {
    if (isLoggingOut) return;
    if (!confirmLogout) {
      setConfirmLogout(true);
      return;
    }
    setConfirmLogout(false);
    setIsLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setIsLoggingOut(false);
    }
  };

  const weeklyGoalCard = (
    <section className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Weekly Goal</h2>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            {weekly.sessionsThisWeek} of {WEEKLY_TARGET} sessions completed
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {weekStreak.bestWeeks > 0 && (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-amber-200/70 dark:border-amber-500/20 bg-amber-50 dark:bg-amber-500/10 px-2.5 py-1 font-mono text-xs font-bold text-amber-700 dark:text-amber-400 tabular-nums"
              title={`Current: ${weekStreak.currentWeeks}w · Best: ${weekStreak.bestWeeks}w`}
            >
              <span aria-hidden="true">🔥</span>
              <span>{weekStreak.currentWeeks}w</span>
              {weekStreak.bestWeeks > weekStreak.currentWeeks && (
                <span className="text-[10px] font-semibold opacity-75">
                  (best {weekStreak.bestWeeks}w)
                </span>
              )}
            </span>
          )}
          <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {weekly.completionPct}%
          </span>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1.5 text-center">
        {DAY_LABELS.map((label, idx) => (
          <div key={idx} className="space-y-1">
            <div
              className={`h-2 rounded-full transition-colors ${
                weekly.dayActive[idx]
                  ? 'bg-emerald-500'
                  : 'bg-slate-200 dark:bg-zinc-800'
              }`}
            />
            <span className="text-[10px] font-mono text-slate-400 dark:text-zinc-500">
              {label}
            </span>
          </div>
        ))}
      </div>
    </section>
  );

  const todayDate = new Date();
  const isCurrentCalendarMonth =
    calendarMonth.year === todayDate.getFullYear() &&
    calendarMonth.monthIndex === todayDate.getMonth();

  const workoutCalendarCard = (
    <section
      aria-label="Workout Calendar"
      className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarDays className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Workout Calendar
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {calendarMonth.monthLabel} ·{' '}
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {calendarMonth.markedDaysCount}{' '}
                {calendarMonth.markedDaysCount === 1 ? 'day' : 'days'}
              </span>
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!isCurrentCalendarMonth && (
            <button
              type="button"
              onClick={handleJumpToday}
              className="min-h-[32px] rounded-lg px-2 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10"
            >
              Today
            </button>
          )}
          <button
            type="button"
            onClick={() => handleShiftMonth(-1)}
            aria-label="Previous month"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300 hover:bg-slate-200/80 dark:hover:bg-obsidian-800"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => handleShiftMonth(1)}
            aria-label="Next month"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300 hover:bg-slate-200/80 dark:hover:bg-obsidian-800"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Day-of-week labels (Mon-Sun) */}
      <div className="mb-1.5 grid grid-cols-7 gap-1 text-center">
        {DAY_LABELS.map((label, idx) => (
          <span
            key={idx}
            className="text-[10px] font-mono font-semibold text-slate-400 dark:text-zinc-500"
          >
            {label}
          </span>
        ))}
      </div>

      {/* Month date grid */}
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: calendarMonth.leadingEmptyCells }, (_, idx) => (
          <div key={`empty-${idx}`} aria-hidden="true" className="h-9" />
        ))}

        {calendarMonth.days.map((day) => {
          const hasWorkout = day.sessions.length > 0;
          const isSelected = selectedDateKey === day.dateKey && hasWorkout;

          if (hasWorkout) {
            return (
              <button
                key={day.dateKey}
                type="button"
                onClick={() =>
                  setSelectedDateKey((prev) => (prev === day.dateKey ? null : day.dateKey))
                }
                aria-pressed={isSelected}
                aria-label={`${calendarMonth.monthLabel} ${day.day}, ${day.sessions.length} ${
                  day.sessions.length === 1 ? 'workout' : 'workouts'
                } logged`}
                className={`relative flex h-9 flex-col items-center justify-center rounded-xl font-mono text-xs font-bold tabular-nums transition-all active:scale-95 ${
                  isSelected
                    ? 'bg-emerald-600 text-white ring-2 ring-emerald-500/40 ring-offset-1 dark:ring-offset-obsidian-900'
                    : 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/20 hover:bg-emerald-600'
                }`}
              >
                <span>{day.day}</span>
                {day.sessions.length > 1 && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-1 h-1 w-1 rounded-full bg-white/90"
                  />
                )}
              </button>
            );
          }

          return (
            <div
              key={day.dateKey}
              className={`flex h-9 items-center justify-center rounded-xl font-mono text-xs tabular-nums ${
                day.isToday
                  ? 'border border-emerald-500/60 bg-emerald-50/60 dark:bg-emerald-500/10 font-bold text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-zinc-500'
              }`}
            >
              {day.day}
            </div>
          );
        })}
      </div>

      {/* Selected date workout details */}
      {selectedCalendarDay && (
        <div className="mt-3 space-y-1.5 rounded-xl border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50/60 dark:bg-emerald-500/10 p-3">
          <div className="flex items-center justify-between text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
            <span>{selectedCalendarDay.dateKey}</span>
            <span className="font-mono">
              {selectedCalendarDay.sessions.length}{' '}
              {selectedCalendarDay.sessions.length === 1 ? 'session' : 'sessions'}
            </span>
          </div>
          {selectedCalendarDay.sessions.map((sess) => {
            const setCount = sess.blocks.reduce(
              (acc, b) => acc + b.sets.filter((s) => s.completed && s.tag !== 'warmup').length,
              0
            );
            return (
              <div
                key={sess.id}
                className="flex items-center justify-between gap-2 text-xs text-slate-800 dark:text-zinc-200"
              >
                <span className="truncate font-semibold">{sess.title}</span>
                <span className="shrink-0 font-mono text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                  {setCount} sets
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Legend */}
      <div className="mt-3 flex items-center justify-between border-t border-slate-100 dark:border-white/[0.06] pt-2.5 text-[11px] text-slate-400 dark:text-zinc-500">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            Workout logged
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border border-emerald-500/70" />
            Today
          </span>
        </div>
        <span>Tap a marked day</span>
      </div>
    </section>
  );

  const preferencesCard = (
    <section className="divide-y divide-slate-100 dark:divide-white/[0.06] rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900">
      <div className="flex items-center justify-between gap-3 p-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Weight Units</h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            Updates all weights instantly
          </p>
        </div>
        <div className="inline-flex rounded-xl bg-slate-100 dark:bg-obsidian-850 p-1">
          <button
            type="button"
            onClick={() => onChangeWeightUnit?.('kg')}
            className={`min-h-[36px] min-w-[44px] rounded-lg px-3 font-mono text-xs font-bold transition-all ${
              weightUnit === 'kg'
                ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 dark:text-zinc-400'
            }`}
          >
            KG
          </button>
          <button
            type="button"
            onClick={() => onChangeWeightUnit?.('lb')}
            className={`min-h-[36px] min-w-[44px] rounded-lg px-3 font-mono text-xs font-bold transition-all ${
              weightUnit === 'lb'
                ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 dark:text-zinc-400'
            }`}
          >
            LB
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 p-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Appearance</h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            Light or Obsidian Dark
          </p>
        </div>
        <button
          type="button"
          onClick={() => onToggleTheme?.()}
          className="app-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-obsidian-850 px-3.5 text-xs font-semibold text-slate-800 dark:text-zinc-200"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="h-3.5 w-3.5 text-amber-400" />
              <span>Switch to Light</span>
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5 text-slate-600" />
              <span>Switch to Dark</span>
            </>
          )}
        </button>
      </div>
    </section>
  );

  if (!user) {
    return (
      <div className="space-y-4">
        <header>
          <h1 className="text-[22px] font-extrabold tracking-tight text-slate-900 dark:text-white">
            Profile
          </h1>
          <p className="mt-0.5 text-[13px] text-slate-500 dark:text-zinc-400">
            Units, appearance, weekly goal &amp; cloud sync.
          </p>
        </header>

        {weeklyGoalCard}
        {workoutCalendarCard}
        {preferencesCard}

        {/* Account Access Card */}
        <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/[0.06] bg-slate-50/70 dark:bg-obsidian-850/60 px-4 py-3">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Account sync
            </span>
            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-obsidian-900 p-0.5">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setFieldErrors({});
                  setAuthStatus({ kind: 'idle', text: '' });
                }}
                className={`min-h-[32px] rounded-lg px-3 py-1 text-xs font-bold transition-colors ${
                  authMode === 'login'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signup');
                  setFieldErrors({});
                  setAuthStatus({ kind: 'idle', text: '' });
                }}
                className={`min-h-[32px] rounded-lg px-3 py-1 text-xs font-bold transition-colors ${
                  authMode === 'signup'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Create account
              </button>
            </div>
          </div>

          <form onSubmit={(e) => void handleAuthSubmit(e)} noValidate className="space-y-3.5 p-4">
            {!authConfigured && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
                Cloud authentication is currently offline or not configured on the server. Local logging still works normally.
              </div>
            )}

            {authMode === 'signup' && (
              <div>
                <label
                  htmlFor="auth-display-name"
                  className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
                >
                  Display name
                </label>
                <input
                  id="auth-display-name"
                  type="text"
                  autoComplete="name"
                  maxLength={80}
                  value={signupName}
                  onChange={(e) => setSignupName(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.displayName)}
                  aria-describedby={fieldErrors.displayName ? 'auth-display-name-err' : undefined}
                  placeholder="Alex"
                  className="min-h-[46px] w-full rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
                />
                {fieldErrors.displayName && (
                  <p id="auth-display-name-err" className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                    {fieldErrors.displayName}
                  </p>
                )}
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
              >
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? 'auth-email-err' : undefined}
                placeholder="you@example.com"
                className="min-h-[46px] w-full rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
              />
              {fieldErrors.email && (
                <p id="auth-email-err" className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                  {fieldErrors.email}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
              >
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? 'auth-password-err' : undefined}
                placeholder="Minimum 8 characters"
                className="min-h-[46px] w-full rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
              />
              {fieldErrors.password && (
                <p id="auth-password-err" className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                  {fieldErrors.password}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmittingAuth}
              className="app-btn inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl bg-emerald-600 hover:bg-emerald-500 px-6 py-2.5 text-sm font-bold text-white shadow-sm shadow-emerald-600/20 disabled:opacity-60"
            >
              {isSubmittingAuth
                ? authMode === 'signup'
                  ? 'Creating account...'
                  : 'Signing in...'
                : authMode === 'signup'
                  ? 'Create account'
                  : 'Sign in'}
            </button>

            <p
              role="status"
              className={`min-h-[18px] text-xs ${
                authStatus.kind === 'error'
                  ? 'font-semibold text-rose-600 dark:text-rose-400'
                  : authStatus.kind === 'success'
                    ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-zinc-400'
              }`}
            >
              {authStatus.text}
            </p>
          </form>
        </section>

        {/* Local Backup Card */}
        <section className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Local backup</h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
              Export your device&apos;s IndexedDB workout history as JSON anytime.
            </p>
            {backupMessage && (
              <p className="mt-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                {backupMessage}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => void handleExportBackup()}
            className="app-btn inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2 text-xs font-bold text-slate-900 dark:text-white"
          >
            <Download className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span>Export JSON Backup</span>
          </button>
        </section>
      </div>
    );
  }

  const avatarLetter = (profile?.displayName || user.email).trim().charAt(0).toUpperCase() || 'U';
  const lastSyncDisplay = syncStatus.lastSyncedAt
    ? new Date(syncStatus.lastSyncedAt).toLocaleString()
    : 'Not synced yet';

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-base font-extrabold text-emerald-700 dark:text-emerald-400"
          >
            {avatarLetter}
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
              {profile?.displayName || 'Your profile'}
            </h1>
            <p className="truncate font-mono text-xs text-slate-500 dark:text-zinc-400">
              {user.email}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={isSyncingNow}
          onClick={() => void handleManualSync()}
          className="app-btn inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-obsidian-900 px-3 py-1.5 text-xs font-bold text-slate-900 dark:text-white disabled:opacity-60"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 ${
              isSyncingNow ? 'animate-spin' : ''
            }`}
          />
          <span>{isSyncingNow ? 'Syncing...' : 'Sync now'}</span>
        </button>
      </header>

      {profileWarning && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-300"
        >
          {profileWarning}
        </div>
      )}

      {/* Sync Status Strip */}
      <section className="flex flex-col gap-1.5 rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
          {syncStatus.state === 'synced' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
          ) : (
            <Cloud className="h-4 w-4 shrink-0 text-slate-400 dark:text-zinc-500" />
          )}
          <span>
            {syncStatus.state === 'synced'
              ? 'Automatic cloud sync active'
              : syncStatus.state === 'pending'
                ? 'Local changes queued for sync'
                : 'Offline — saving locally'}
          </span>
        </div>
        <span className="font-mono text-[11px] text-slate-400 dark:text-zinc-500">
          Last sync: {lastSyncDisplay}
        </span>
      </section>

      {weeklyGoalCard}
      {workoutCalendarCard}
      {preferencesCard}

      {/* Training Profile Form */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900">
        <div className="flex items-center gap-2 border-b border-slate-100 dark:border-white/[0.06] bg-slate-50/70 dark:bg-obsidian-850/60 px-4 py-3">
          <User className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Training profile
          </h2>
        </div>

        <form onSubmit={(e) => void handleProfileSave(e)} noValidate className="space-y-3.5 p-4">
          <div>
            <label
              htmlFor="profile-display-name"
              className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
            >
              Display name
            </label>
            <input
              id="profile-display-name"
              type="text"
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              aria-invalid={Boolean(profileErrors.displayName)}
              aria-describedby={profileErrors.displayName ? 'profile-display-name-err' : undefined}
              placeholder="Your name"
              className="min-h-[44px] w-full rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
            {profileErrors.displayName && (
              <p id="profile-display-name-err" className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                {profileErrors.displayName}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="profile-bodyweight"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
              >
                Bodyweight (kg)
              </label>
              <input
                id="profile-bodyweight"
                type="number"
                step="0.1"
                min={20}
                max={350}
                inputMode="decimal"
                value={bodyweightInput}
                onChange={(e) => setBodyweightInput(e.target.value)}
                aria-invalid={Boolean(profileErrors.bodyweightKg)}
                aria-describedby={profileErrors.bodyweightKg ? 'profile-bodyweight-err' : undefined}
                placeholder="Optional (e.g. 74.5)"
                className="min-h-[44px] w-full rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2 font-mono text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
              />
              {profileErrors.bodyweightKg && (
                <p id="profile-bodyweight-err" className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                  {profileErrors.bodyweightKg}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="profile-rest-seconds"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
              >
                Default rest timer (seconds)
              </label>
              <input
                id="profile-rest-seconds"
                type="number"
                min={30}
                max={600}
                inputMode="numeric"
                value={defaultRestSeconds}
                onChange={(e) => setDefaultRestSeconds(parseInt(e.target.value, 10) || 0)}
                aria-invalid={Boolean(profileErrors.defaultRestSeconds)}
                aria-describedby={
                  profileErrors.defaultRestSeconds ? 'profile-rest-err' : undefined
                }
                className="min-h-[44px] w-full rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2 font-mono text-sm text-slate-900 dark:text-white focus:border-emerald-500 focus:outline-none"
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {REST_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDefaultRestSeconds(preset)}
                    className={`min-h-[30px] rounded-lg px-2.5 py-0.5 font-mono text-xs font-bold transition-colors ${
                      defaultRestSeconds === preset
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-400'
                    }`}
                  >
                    {preset}s
                  </button>
                ))}
              </div>
              {profileErrors.defaultRestSeconds && (
                <p id="profile-rest-err" className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                  {profileErrors.defaultRestSeconds}
                </p>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="profile-training-goal"
              className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
            >
              Training goal
            </label>
            <textarea
              id="profile-training-goal"
              rows={2}
              maxLength={240}
              value={trainingGoal}
              onChange={(e) => setTrainingGoal(e.target.value)}
              aria-invalid={Boolean(profileErrors.trainingGoal)}
              aria-describedby={profileErrors.trainingGoal ? 'profile-goal-err' : undefined}
              placeholder="e.g. Hypertrophy focus — progressive overload to 8 reps across all working sets"
              className="w-full rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 p-3 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
            {profileErrors.trainingGoal && (
              <p id="profile-goal-err" className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                {profileErrors.trainingGoal}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="submit"
              disabled={isSavingProfile}
              className="app-btn inline-flex min-h-[44px] items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-60"
            >
              {isSavingProfile ? 'Saving profile...' : 'Save profile'}
            </button>

            <p
              role="status"
              className={`text-xs ${
                profileStatus.kind === 'error'
                  ? 'font-semibold text-rose-600 dark:text-rose-400'
                  : profileStatus.kind === 'success'
                    ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-zinc-400'
              }`}
            >
              {profileStatus.text}
            </p>
          </div>
        </form>
      </section>

      {/* Data & Account */}
      <section className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Data &amp; account
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
            Signing out flushes your latest sync and clears local data on this device.
          </p>
          {backupMessage && (
            <p className="mt-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              {backupMessage}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExportBackup()}
            className="app-btn inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2 text-xs font-bold text-slate-900 dark:text-white"
          >
            <Download className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span>Export JSON</span>
          </button>

          <button
            type="button"
            disabled={isLoggingOut}
            onClick={() => void handleLogoutClick()}
            className={`app-btn inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold disabled:opacity-60 ${
              confirmLogout
                ? 'border-rose-500 bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                : 'border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300 hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400'
            }`}
          >
            <LogOut className="h-4 w-4" />
            <span>
              {isLoggingOut
                ? 'Signing out...'
                : confirmLogout
                  ? 'Confirm sign out?'
                  : 'Sign out'}
            </span>
          </button>
        </div>
      </section>
    </div>
  );
};
