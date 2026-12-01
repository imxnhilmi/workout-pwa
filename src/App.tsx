import { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, Dumbbell, FileText, Lock, X } from 'lucide-react';
import { ActiveWorkoutView } from './components/ActiveWorkoutView';
import { AnalyticsView } from './components/AnalyticsView';
import { HistoryExportView } from './components/HistoryExportView';
import { db, ensureSeeded } from './db/database';
import {
  markPendingLocalChanges,
  pushAutoSyncNow,
  runAutoSyncCycle,
  type AutoSyncStatus,
} from './services/autoSync';
import { setSyncAuthToken } from './services/backupService';
import type { Exercise, WorkoutSession, WorkoutTemplate } from './types/workout';

type NavTab = 'workout' | 'progress' | 'history';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof Dumbbell }> = [
  { id: 'workout', label: 'Workout', icon: Dumbbell },
  { id: 'progress', label: 'Progress', icon: BarChart3 },
  { id: 'history', label: 'History', icon: FileText },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('workout');
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [templates, setTemplates] = useState<WorkoutTemplate[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [isReady, setIsReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<AutoSyncStatus>({
    state: 'idle',
    lastSyncedAt: null,
  });
  const [showUnlockPrompt, setShowUnlockPrompt] = useState(false);
  const [passphraseInput, setPassphraseInput] = useState('');
  const syncTimerRef = useRef<number | null>(null);

  const refreshData = useCallback(async () => {
    try {
      await ensureSeeded();
      const [exList, tmplList, sessList] = await Promise.all([
        db.exercises.toArray(),
        db.templates.toArray(),
        db.sessions.toArray(),
      ]);
      setExercises(exList);
      setTemplates(tmplList);
      setSessions(sessList);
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
      if (next.state === 'synced') {
        setShowUnlockPrompt(false);
      }
    } catch {
      setSyncStatus((prev) => ({ ...prev, state: 'offline' }));
    }
  }, [refreshData]);

  const handleDraftSessionNotesChange = useCallback((sessionId: string, nextNotes: string) => {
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

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = passphraseInput.trim();
    if (!trimmed) return;
    setSyncAuthToken(trimmed);
    setPassphraseInput('');
    await triggerSyncCycle();
  };

  useEffect(() => {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      navigator.storage.persist().catch(() => {});
    }

    let cancelled = false;
    refreshData().then(() => {
      if (!cancelled) {
        void triggerSyncCycle();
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
      ? 'bg-[#22c55e]'
      : syncStatus.state === 'pending'
        ? 'bg-[#f59e0b]'
        : 'bg-[#7d8594]';

  const syncLabel =
    syncStatus.state === 'synced'
      ? 'Synced'
      : syncStatus.state === 'pending'
        ? 'Saved locally'
        : null;

  return (
    <div className="min-h-screen bg-[#0b0c0e] text-[#f4f5f7] selection:bg-[#22c55e] selection:text-[#090a0c]">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      {/* Top App Bar — Opaque, 1px hairline */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0b0c0e]">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.12] bg-[#131518]"
              aria-hidden="true"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                <rect x="2" y="8" width="3" height="8" rx="1" fill="#22c55e" />
                <rect x="6" y="5" width="3" height="14" rx="1" fill="#f4f5f7" />
                <rect x="9" y="10.75" width="6" height="2.5" fill="#a1a7b3" />
                <rect x="15" y="5" width="3" height="14" rx="1" fill="#f4f5f7" />
                <rect x="19" y="8" width="3" height="8" rx="1" fill="#22c55e" />
              </svg>
            </span>
            <span className="text-[17px] font-semibold tracking-[-0.025em] text-[#f4f5f7]">
              GymLog
            </span>
          </div>

          <div className="flex items-center gap-3">
            {activeSession ? (
              <button
                type="button"
                onClick={() => setActiveTab('workout')}
                className="app-btn inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-[#22c55e]/35 bg-[#22c55e]/12 px-3 py-1.5 text-[13px] font-medium text-[#4ade80]"
              >
                <span className="h-2 w-2 rounded-full bg-[#22c55e]" />
                <span>{activeSession.title}</span>
              </button>
            ) : syncStatus.state === 'auth-required' ? (
              <button
                type="button"
                onClick={() => setShowUnlockPrompt((prev) => !prev)}
                className="app-btn inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#f59e0b]/40 bg-[#f59e0b]/12 px-3 py-1.5 text-[13px] font-medium text-[#fbbf24]"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Unlock Sync</span>
              </button>
            ) : syncLabel ? (
              <span
                className="flex items-center gap-1.5 text-[13px] font-medium text-[#7d8594]"
                title={syncStatus.detail ?? syncLabel}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${syncDotClass}`} aria-hidden="true" />
                <span>{syncLabel}</span>
              </span>
            ) : null}
          </div>
        </div>
      </header>

      {/* Inline Sync Passphrase Unlock Banner */}
      {showUnlockPrompt && syncStatus.state === 'auth-required' && (
        <div className="border-b border-[#f59e0b]/25 bg-[#131518]">
          <form
            onSubmit={handleUnlockSubmit}
            className="mx-auto flex max-w-3xl flex-wrap items-center gap-2 px-4 py-3 sm:px-6"
          >
            <input
              type="password"
              value={passphraseInput}
              onChange={(e) => setPassphraseInput(e.target.value)}
              placeholder="Enter cloud sync passphrase..."
              aria-label="Cloud sync passphrase"
              className="min-h-[40px] flex-1 rounded-[10px] border border-white/[0.12] bg-[#0e1013] px-3 py-1.5 text-sm text-[#f4f5f7] placeholder-[#7d8594] focus:border-[#22c55e] focus:outline-none"
            />
            <button
              type="submit"
              className="app-btn min-h-[40px] rounded-[10px] bg-[#22c55e] px-4 py-1.5 text-sm font-semibold text-[#090a0c]"
            >
              Unlock
            </button>
            <button
              type="button"
              onClick={() => setShowUnlockPrompt(false)}
              aria-label="Close sync unlock prompt"
              className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-white/[0.1] bg-[#1b1e23] text-[#a1a7b3] hover:text-[#f4f5f7]"
            >
              <X className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}

      {/* Main Content Container */}
      <main id="main-content" className="mx-auto max-w-3xl px-4 pt-6 sm:px-6">
        {!isReady ? (
          <div className="py-16 text-center text-sm text-[#a1a7b3]">
            Loading workout database...
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-[14px] border border-[#f43f5e]/35 bg-[#131518] p-6 text-center"
          >
            <h1 className="text-base font-semibold text-[#f4f5f7]">
              Unable to load local database
            </h1>
            <p className="mt-1.5 text-sm text-[#a1a7b3]">{loadError}</p>
            <button
              type="button"
              onClick={() => void refreshData()}
              className="app-btn mt-4 inline-flex min-h-[44px] items-center justify-center rounded-[10px] bg-[#22c55e] px-4 py-2 text-sm font-semibold text-[#090a0c]"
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
          </div>
        )}
      </main>

      {/* Bottom Navigation Bar (3 clean tabs) */}
      <nav
        aria-label="Bottom Navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-white/[0.08] bg-[#0b0c0e] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="mx-auto grid max-w-3xl grid-cols-3">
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
                    ? 'text-[#f4f5f7]'
                    : 'text-[#7d8594] hover:text-[#a1a7b3]'
                }`}
              >
                {isActive && (
                  <span
                    className="absolute top-0 left-6 right-6 h-[2px] rounded-full bg-[#22c55e]"
                    aria-hidden="true"
                  />
                )}
                <Icon
                  className={`h-[18px] w-[18px] ${
                    isActive ? 'text-[#22c55e]' : 'text-current'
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
