import { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, Dumbbell, FileText, User } from 'lucide-react';
import { ActiveWorkoutView } from './components/ActiveWorkoutView';
import { AnalyticsView } from './components/AnalyticsView';
import { HistoryExportView } from './components/HistoryExportView';
import { ProfileView } from './components/ProfileView';
import { db, ensureSeeded, resetLocalDatabaseForAccountSwitch } from './db/database';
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
  { id: 'progress', label: 'Progress', icon: BarChart3 },
  { id: 'history', label: 'History', icon: FileText },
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
  const syncTimerRef = useRef<number | null>(null);
  const draftNotesRef = useRef<Record<string, string>>({});

  const refreshData = useCallback(async () => {
    try {
      await ensureSeeded();
      const [exList, tmplList, sessList] = await Promise.all([
        db.exercises.toArray(),
        db.templates.toArray(),
        db.sessions.toArray(),
      ]);
      const mergedSessions = sessList.map((s) => {
        if (s.status === 'active' && Object.prototype.hasOwnProperty.call(draftNotesRef.current, s.id)) {
          return { ...s, sessionNotes: draftNotesRef.current[s.id] };
        }
        if (s.status !== 'active' && Object.prototype.hasOwnProperty.call(draftNotesRef.current, s.id)) {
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
      navigator.storage.persist().catch(() => { });
    }

    let cancelled = false;
    Promise.all([refreshData(), fetchAuthSession()]).then(([, sessionState]) => {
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
      void triggerSyncCycle();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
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

  const syncDotClass =
    syncStatus.state === 'synced'
      ? 'bg-[#15803d]'
      : syncStatus.state === 'pending'
        ? 'bg-[#b45309]'
        : 'bg-[#57606a]';

  const syncLabel =
    authUser && syncStatus.state === 'synced'
      ? 'Synced'
      : authUser && syncStatus.state === 'pending'
        ? 'Saved locally'
        : null;

  return (
    <div className="min-h-screen bg-[#f7f7f5] text-[#18181b] selection:bg-[#15803d] selection:text-white">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      {/* Top App Bar — Opaque, 1px hairline */}
      <header className="sticky top-0 z-30 border-b border-[#18181b]/10 bg-white">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#18181b]/12 bg-[#f7f7f5]"
              aria-hidden="true"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                <rect x="2" y="8" width="3" height="8" rx="1" fill="#15803d" />
                <rect x="6" y="5" width="3" height="14" rx="1" fill="#18181b" />
                <rect x="9" y="10.75" width="6" height="2.5" fill="#57606a" />
                <rect x="15" y="5" width="3" height="14" rx="1" fill="#18181b" />
                <rect x="19" y="8" width="3" height="8" rx="1" fill="#15803d" />
              </svg>
            </span>
            <span className="text-[17px] font-semibold tracking-[-0.025em] text-[#18181b]">
              GymLog
            </span>
          </div>

          <div className="flex items-center gap-3">
            {activeSession ? (
              <button
                type="button"
                onClick={() => setActiveTab('workout')}
                className="app-btn inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-[#15803d]/30 bg-[#ecfdf5] px-3 py-1.5 text-[13px] font-medium text-[#15803d]"
              >
                <span className="h-2 w-2 rounded-full bg-[#15803d]" />
                <span>{activeSession.title}</span>
              </button>
            ) : syncLabel ? (
              <span
                className="flex items-center gap-1.5 text-[13px] font-medium text-[#57606a]"
                title={syncStatus.detail ?? syncLabel}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${syncDotClass}`} aria-hidden="true" />
                <span>{syncLabel}</span>
              </span>
            ) : authConfigured && !authUser ? (
              <button
                type="button"
                onClick={() => setActiveTab('profile')}
                className="app-btn inline-flex min-h-[36px] items-center rounded-lg border border-[#18181b]/15 bg-white px-3 py-1.5 text-[13px] font-medium text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
              >
                Sign in
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main id="main-content" className="mx-auto max-w-3xl px-4 pt-6 sm:px-6">
        {!isReady ? (
          <div className="py-16 text-center text-sm text-[#4b5563]">
            Loading workout database...
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-[14px] border border-[#fecdd3] bg-white p-6 text-center"
          >
            <h1 className="text-base font-semibold text-[#18181b]">
              Unable to load local database
            </h1>
            <p className="mt-1.5 text-sm text-[#4b5563]">{loadError}</p>
            <button
              type="button"
              onClick={() => void refreshData()}
              className="app-btn mt-4 inline-flex min-h-[44px] items-center justify-center rounded-[10px] bg-[#15803d] px-4 py-2 text-sm font-semibold text-white"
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
                defaultRestSeconds={userProfile?.defaultRestSeconds}
                onDraftSessionNotesChange={handleDraftSessionNotesChange}
                onSessionUpdated={handleDataMutated}
              />
            )}
            {activeTab === 'progress' && (
              <AnalyticsView exercises={exercises} sessions={sessions} />
            )}
            {activeTab === 'history' && (
              <HistoryExportView
                sessions={sessions}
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
                onAuthSuccess={handleAuthSuccess}
                onProfileUpdated={(updated) => setUserProfile(updated)}
                onLogout={handleLogout}
                onSyncNow={triggerSyncCycle}
              />
            )}
          </div>
        )}
      </main>

      {/* Bottom Navigation Bar (4 tabs: Workout, Progress, History, Profile) */}
      <nav
        aria-label="Bottom Navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#18181b]/10 bg-white pb-[env(safe-area-inset-bottom)]"
      >
        <div className="mx-auto grid max-w-3xl grid-cols-4">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => setActiveTab(id)}
                className={`relative flex min-h-[54px] flex-col items-center justify-center gap-1 px-2 py-2 text-[13px] font-medium transition-colors ${
                  isActive
                    ? 'text-[#18181b]'
                    : 'text-[#57606a] hover:text-[#18181b]'
                }`}
              >
                {isActive && (
                  <span
                    className="absolute top-0 left-4 right-4 h-[2px] rounded-full bg-[#15803d]"
                    aria-hidden="true"
                  />
                )}
                <Icon
                  className={`h-[18px] w-[18px] ${
                    isActive ? 'text-[#15803d]' : 'text-current'
                  }`}
                />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
