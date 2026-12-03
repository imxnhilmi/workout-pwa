import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dumbbell, Flame, History, TrendingUp, User } from 'lucide-react';
import { ActiveWorkoutView } from './components/ActiveWorkoutView';
import { AnalyticsView } from './components/AnalyticsView';
import { HistoryExportView } from './components/HistoryExportView';
import { ProfileView } from './components/ProfileView';
import { RestTimerBar } from './components/RestTimerBar';
import { db, ensureSeeded, resetLocalDatabaseForAccountSwitch } from './db/database';
import {
  readStoredTheme,
  readStoredWeightUnit,
  writeStoredTheme,
  writeStoredWeightUnit,
  type WeightUnit,
} from './domain/units';
import { computeWeekStreak } from './domain/workoutMetrics';
import {
  fetchAuthSession,
  getLastSignedInUserId,
  logoutUser,
  setLastSignedInUserId,
} from './services/authService';
import {
  clearAutoSyncMeta,
  hasPendingLocalChanges,
  markPendingLocalChanges,
  pushAutoSyncNow,
  runAutoSyncCycle,
  type AutoSyncStatus,
} from './services/autoSync';
import type { AuthUser, UserProfile } from './types/auth';
import type { Exercise, WorkoutSession, WorkoutTemplate } from './types/workout';

type NavTab = 'workout' | 'progress' | 'history' | 'profile';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof Dumbbell }> = [
  { id: 'workout', label: 'Workout', icon: Dumbbell },
  { id: 'progress', label: 'Progress', icon: TrendingUp },
  { id: 'history', label: 'History', icon: History },
  { id: 'profile', label: 'Profile', icon: User },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('workout');
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [templates, setTemplates] = useState<WorkoutTemplate[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [isReady, setIsReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authConfigured, setAuthConfigured] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [profileWarning, setProfileWarning] = useState<string | undefined>(undefined);
  const [syncStatus, setSyncStatus] = useState<AutoSyncStatus>({
    state: 'idle',
    lastSyncedAt: null,
  });
  const [weightUnit, setWeightUnitState] = useState<WeightUnit>(() => readStoredWeightUnit());
  const [theme, setThemeState] = useState<'light' | 'dark'>(() => readStoredTheme());
  const [timerRemaining, setTimerRemaining] = useState<number | null>(null);
  const [timerTotal, setTimerTotal] = useState<number>(120);
  const [timerExerciseName, setTimerExerciseName] = useState<string | undefined>(undefined);

  const handleStartRestTimer = useCallback((seconds: number, exerciseName?: string) => {
    setTimerTotal(seconds);
    setTimerRemaining(seconds);
    setTimerExerciseName(exerciseName);
  }, []);

  const handleClearRestTimer = useCallback(() => {
    setTimerRemaining(null);
  }, []);

  const syncTimerRef = useRef<number | null>(null);
  const draftNotesRef = useRef<Record<string, string>>({});

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#09090B' : '#F8FAFC');
    }
  }, [theme]);

  const handleSetWeightUnit = useCallback((nextUnit: WeightUnit) => {
    setWeightUnitState(nextUnit);
    writeStoredWeightUnit(nextUnit);
  }, []);

  const handleToggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      writeStoredTheme(next);
      return next;
    });
  }, []);

  const refreshData = useCallback(async () => {
    try {
      await ensureSeeded();
      const [exList, tmplList, sessList] = await Promise.all([
        db.exercises.toArray(),
        db.templates.toArray(),
        db.sessions.toArray(),
      ]);
      const mergedSessions = sessList.map((s) => {
        if (
          s.status === 'active' &&
          Object.prototype.hasOwnProperty.call(draftNotesRef.current, s.id)
        ) {
          return { ...s, sessionNotes: draftNotesRef.current[s.id] };
        }
        if (
          s.status !== 'active' &&
          Object.prototype.hasOwnProperty.call(draftNotesRef.current, s.id)
        ) {
          delete draftNotesRef.current[s.id];
        }
        return s;
      });
      setExercises(exList);
      setTemplates(tmplList);
      setSessions(mergedSessions);
      setLoadError(null);
      setIsReady(true);
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Unable to open local workout database. Check browser storage permissions.'
      );
      setIsReady(true);
    }
  }, []);

  const triggerSyncCycle = useCallback(async () => {
    setSyncStatus((prev) => ({ ...prev, state: 'syncing' }));
    try {
      const next = await runAutoSyncCycle(refreshData);
      setSyncStatus(next);
    } catch {
      setSyncStatus((prev) => ({ ...prev, state: 'offline' }));
    }
  }, [refreshData]);

  const handleDraftSessionNotesChange = useCallback((sessionId: string, nextNotes: string) => {
    draftNotesRef.current[sessionId] = nextNotes;
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, sessionNotes: nextNotes } : s))
    );
  }, []);

  const handleDataMutated = useCallback(
    async (immediate = false) => {
      await refreshData();
      markPendingLocalChanges();

      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }

      const runPush = async () => {
        setSyncStatus((prev) => ({ ...prev, state: 'syncing' }));
        try {
          const next = await pushAutoSyncNow();
          setSyncStatus(next);
        } catch {
          setSyncStatus((prev) => ({ ...prev, state: 'pending' }));
        }
      };

      if (immediate) {
        void runPush();
      } else {
        syncTimerRef.current = window.setTimeout(() => {
          syncTimerRef.current = null;
          void runPush();
        }, 1200);
      }
    },
    [refreshData]
  );

  const handleAuthSuccess = useCallback(
    async (nextUser: AuthUser, nextProfile: UserProfile | null) => {
      const previousUserId = getLastSignedInUserId();
      if (previousUserId && previousUserId !== nextUser.id) {
        await resetLocalDatabaseForAccountSwitch();
        clearAutoSyncMeta();
      }
      setLastSignedInUserId(nextUser.id);
      setAuthConfigured(true);
      setAuthUser(nextUser);
      setUserProfile(nextProfile);
      setProfileWarning(undefined);
      await refreshData();
      await triggerSyncCycle();
    },
    [refreshData, triggerSyncCycle]
  );

  const handleLogout = useCallback(async () => {
    if (authUser && hasPendingLocalChanges()) {
      await pushAutoSyncNow().catch(() => {});
    }
    await logoutUser();
    draftNotesRef.current = {};
    setTimerRemaining(null);
    await resetLocalDatabaseForAccountSwitch();
    clearAutoSyncMeta();
    setLastSignedInUserId(null);
    setAuthUser(null);
    setUserProfile(null);
    setProfileWarning(undefined);
    setSyncStatus({ state: 'guest', lastSyncedAt: null });
    await refreshData();
  }, [authUser, refreshData]);

  useEffect(() => {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      navigator.storage.persist().catch(() => {});
    }

    let cancelled = false;
    let initialAuthSettled = false;
    Promise.all([refreshData(), fetchAuthSession()]).then(([, sessionState]) => {
      initialAuthSettled = true;
      if (cancelled) return;
      setAuthConfigured(sessionState.configured);
      setProfileWarning(sessionState.profileWarning);
      if (sessionState.authenticated && sessionState.user) {
        const previousUserId = getLastSignedInUserId();
        setAuthUser(sessionState.user);
        setUserProfile(sessionState.profile);
        if (previousUserId && previousUserId !== sessionState.user.id) {
          void resetLocalDatabaseForAccountSwitch().then(() => {
            if (cancelled) return;
            clearAutoSyncMeta();
            setLastSignedInUserId(sessionState.user!.id);
            void refreshData().then(() => {
              if (!cancelled) void triggerSyncCycle();
            });
          });
        } else {
          setLastSignedInUserId(sessionState.user.id);
          void triggerSyncCycle();
        }
      } else {
        setAuthUser(null);
        setUserProfile(null);
        if (sessionState.configured) {
          setSyncStatus((prev) => ({ ...prev, state: 'guest' }));
        }
      }
    });

    const handleOnline = () => {
      if (initialAuthSettled) {
        void triggerSyncCycle();
      }
    };
    const handleVisibilityChange = () => {
      if (initialAuthSettled && document.visibilityState === 'visible') {
        void triggerSyncCycle();
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refreshData, triggerSyncCycle]);

  const activeSession = sessions.find((s) => s.status === 'active');

  // Consecutive active training weeks for compact header streak badge
  const weekStreak = useMemo(() => computeWeekStreak(sessions), [sessions]);

  const userInitial = useMemo(() => {
    if (!authUser) return null;
    return (userProfile?.displayName || authUser.email).trim().charAt(0).toUpperCase() || 'U';
  }, [authUser, userProfile]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-obsidian-950 text-slate-900 dark:text-zinc-100 transition-colors duration-200 selection:bg-emerald-500/20">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      {/* Sticky Frosted Top App Bar */}
      <header className="sticky top-0 z-20 h-14 bg-white/90 dark:bg-obsidian-900/90 backdrop-blur-md border-b border-slate-200/70 dark:border-white/[0.07]">
        <div className="mx-auto flex h-full max-w-xl items-center justify-between px-4">
          <div className="flex items-center gap-2">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 dark:bg-emerald-500 text-white dark:text-obsidian-950 shadow-sm"
              aria-hidden="true"
            >
              <Dumbbell className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <span className="font-semibold text-base tracking-tight text-slate-900 dark:text-white">
              GymLog
            </span>
          </div>

          <div className="flex items-center gap-2">
            {activeSession ? (
              <button
                type="button"
                onClick={() => setActiveTab('workout')}
                className="app-btn inline-flex min-h-9 items-center gap-1.5 rounded-full border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>{activeSession.title}</span>
              </button>
            ) : (
              <>
                {weekStreak.currentWeeks > 0 && (
                  <div
                    className="inline-flex items-center gap-1 rounded-full border border-amber-200/70 dark:border-amber-500/20 bg-amber-50 dark:bg-amber-500/10 px-2.5 py-1.5 font-mono text-xs font-semibold text-amber-700 dark:text-amber-400"
                    title={
                      weekStreak.bestWeeks > weekStreak.currentWeeks
                        ? `${weekStreak.currentWeeks}-week streak (Best: ${weekStreak.bestWeeks}w)`
                        : `${weekStreak.currentWeeks}-week streak`
                    }
                    aria-label={`${weekStreak.currentWeeks} week streak`}
                  >
                    <Flame className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    <span className="tabular-nums">{weekStreak.currentWeeks}w</span>
                  </div>
                )}

                {authUser && syncStatus.state === 'synced' && (
                  <span
                    className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-emerald-200/70 dark:border-emerald-500/25 bg-emerald-50/80 dark:bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400"
                    title={syncStatus.detail ?? 'Synced'}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                    Synced
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => setActiveTab('profile')}
                  aria-label={authUser ? 'Open profile' : 'Sign in'}
                  className="app-btn flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 dark:bg-obsidian-850 hover:bg-slate-200/80 dark:hover:bg-obsidian-800 text-slate-700 dark:text-zinc-200"
                >
                  {userInitial ? (
                    <span className="font-semibold text-sm text-emerald-700 dark:text-emerald-400">
                      {userInitial}
                    </span>
                  ) : (
                    <User className="h-4 w-4" strokeWidth={1.75} />
                  )}
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main id="main-content" className="mx-auto max-w-xl px-4 pt-4 pb-28">
        {!isReady ? (
          <div className="py-16 text-center text-sm text-slate-500 dark:text-zinc-400">
            Loading workout database...
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-3xl border border-rose-200 dark:border-rose-500/30 bg-white dark:bg-obsidian-900 p-6 text-center shadow-sm"
          >
            <h1 className="text-base font-bold text-slate-900 dark:text-white">
              Unable to load local database
            </h1>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-zinc-400">{loadError}</p>
            <button
              type="button"
              onClick={() => void refreshData()}
              className="app-btn mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 py-2 text-sm font-bold text-white"
            >
              Retry
            </button>
          </div>
        ) : (
          <div key={activeTab} className="animate-app-enter">
            {activeTab === 'workout' && (
              <ActiveWorkoutView
                activeSession={activeSession}
                exercises={exercises}
                templates={templates}
                sessions={sessions}
                weightUnit={weightUnit}
                defaultRestSeconds={userProfile?.defaultRestSeconds}
                bodyweightKg={userProfile?.bodyweightKg}
                onStartRestTimer={handleStartRestTimer}
                onClearRestTimer={handleClearRestTimer}
                onDraftSessionNotesChange={handleDraftSessionNotesChange}
                onSessionUpdated={handleDataMutated}
              />
            )}
            {activeTab === 'progress' && (
              <AnalyticsView
                exercises={exercises}
                sessions={sessions}
                weightUnit={weightUnit}
                bodyweightKg={userProfile?.bodyweightKg}
              />
            )}
            {activeTab === 'history' && (
              <HistoryExportView
                sessions={sessions}
                weightUnit={weightUnit}
                bodyweightKg={userProfile?.bodyweightKg}
                onSessionsChanged={() => handleDataMutated(true)}
              />
            )}
            {activeTab === 'profile' && (
              <ProfileView
                authConfigured={authConfigured}
                user={authUser}
                profile={userProfile}
                profileWarning={profileWarning}
                syncStatus={syncStatus}
                sessions={sessions}
                weightUnit={weightUnit}
                theme={theme}
                onChangeWeightUnit={handleSetWeightUnit}
                onToggleTheme={handleToggleTheme}
                onAuthSuccess={handleAuthSuccess}
                onProfileUpdated={(updated) => setUserProfile(updated)}
                onLogout={handleLogout}
                onSyncNow={triggerSyncCycle}
              />
            )}
          </div>
        )}
      </main>

      <RestTimerBar
        remainingSeconds={timerRemaining}
        totalSeconds={timerTotal}
        exerciseName={timerExerciseName}
        onUpdateRemaining={setTimerRemaining}
        onSelectPreset={(preset) => {
          setTimerTotal(preset);
          setTimerRemaining(preset);
        }}
      />

      {/* Floating Frosted-Glass Bottom Dock */}
      <nav
        aria-label="Bottom Navigation"
        className="fixed bottom-4 inset-x-4 z-30 mx-auto max-w-md rounded-2xl border border-slate-200/80 dark:border-white/[0.1] bg-white/85 dark:bg-obsidian-900/85 backdrop-blur-xl p-1.5 shadow-lg shadow-slate-900/10 grid grid-cols-4 gap-1"
        style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
      >
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => setActiveTab(id)}
              className={`min-h-12 flex flex-col items-center justify-center gap-0.5 rounded-xl text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" strokeWidth={1.75} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
