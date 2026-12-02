import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Copy,
  Layers,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  addExerciseBlockToSession,
  addSetToBlock,
  completeWorkoutSession,
  db,
  getAllExercisesHistoryAndPB,
  removeSetFromBlock,
  setBlockUnilateralMode,
  startSessionFromTemplate,
  swapExerciseInSessionBlock,
  updateSessionNotes,
  updateSetInBlock,
  type ExerciseHistoryAndPB,
} from '../db/database';
import { MAX_NOTES_LENGTH } from '../domain/backupValidation';
import { formatSessionAsText } from '../domain/textExport';
import { formatWeight, type WeightUnit } from '../domain/units';
import {
  computeMuscleRecovery,
  computeWeeklyWorkoutSummary,
} from '../domain/workoutMetrics';
import { copyTextSafely } from '../services/clipboard';
import type {
  Exercise,
  WorkoutExerciseBlock,
  WorkoutSession,
  WorkoutSetLog,
  WorkoutTemplate,
} from '../types/workout';
import { ExerciseBlockCard } from './ExerciseBlockCard';
import { RestTimerBar } from './RestTimerBar';
import { SwapExerciseModal } from './SwapExerciseModal';

interface ActiveWorkoutViewProps {
  activeSession: WorkoutSession | undefined;
  exercises: Exercise[];
  templates: WorkoutTemplate[];
  sessions?: WorkoutSession[];
  weightUnit?: WeightUnit;
  defaultRestSeconds?: number;
  onDraftSessionNotesChange?: (sessionId: string, nextNotes: string) => void;
  onSessionUpdated: (immediate?: boolean) => Promise<void> | void;
}

function formatCompactPB(
  ex: Exercise,
  unit: WeightUnit,
  stats?: ExerciseHistoryAndPB
): string | null {
  if (!stats || stats.pbWeightKg === undefined) return null;
  if (ex.loadMode === 'assisted_bw') return `BW - ${formatWeight(stats.pbWeightKg, unit)}`;
  if (ex.loadMode === 'plate_per_side' || ex.loadMode === 'per_side_only') {
    return formatWeight(stats.pbWeightKg, unit, '/side');
  }
  return formatWeight(stats.pbWeightKg, unit);
}

function formatElapsed(startedAt: string, nowMs: number): string {
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return '00:00';
  const totalSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const ActiveWorkoutView: React.FC<ActiveWorkoutViewProps> = ({
  activeSession,
  exercises,
  templates,
  sessions = [],
  weightUnit = 'kg',
  defaultRestSeconds,
  onDraftSessionNotesChange,
  onSessionUpdated,
}) => {
  const [swapModalState, setSwapModalState] = useState<{
    isOpen: boolean;
    mode: 'swap' | 'add';
    block?: WorkoutExerciseBlock;
  }>({ isOpen: false, mode: 'swap' });

  const [timerRemaining, setTimerRemaining] = useState<number | null>(null);
  const [timerTotal, setTimerTotal] = useState<number>(defaultRestSeconds ?? 120);
  const [timerExerciseName, setTimerExerciseName] = useState<string | undefined>(undefined);

  const [sessionNotes, setSessionNotes] = useState<string>(
    activeSession?.sessionNotes ?? ''
  );
  const [recentlyCompleted, setRecentlyCompleted] = useState<WorkoutSession | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statsMap, setStatsMap] = useState<Record<string, ExerciseHistoryAndPB>>({});
  const [readyOnly, setReadyOnly] = useState(false);
  const [collapsedSplits, setCollapsedSplits] = useState<Record<string, boolean>>({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const copiedTimerRef = useRef<number | null>(null);
  const notesTimerRef = useRef<number | null>(null);
  const pendingNotesRef = useRef<{ sessionId: string; notes: string } | null>(null);
  const onSessionUpdatedRef = useRef(onSessionUpdated);
  onSessionUpdatedRef.current = onSessionUpdated;

  useEffect(() => {
    setSessionNotes(activeSession?.sessionNotes ?? '');
    setConfirmDiscard(false);
  }, [activeSession?.id, activeSession?.sessionNotes]);

  useEffect(() => {
    if (!activeSession) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeSession?.id]);

  useEffect(() => {
    if (!confirmDiscard) return;
    const id = window.setTimeout(() => setConfirmDiscard(false), 4000);
    return () => window.clearTimeout(id);
  }, [confirmDiscard]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      if (notesTimerRef.current !== null) {
        window.clearTimeout(notesTimerRef.current);
      }
      if (pendingNotesRef.current) {
        const { sessionId, notes } = pendingNotesRef.current;
        pendingNotesRef.current = null;
        void updateSessionNotes(sessionId, notes)
          .then(() => onSessionUpdatedRef.current())
          .catch(() => { });
      }
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    getAllExercisesHistoryAndPB(exercises)
      .then((map) => {
        if (mounted) {
          setStatsMap(map);
        }
      })
      .catch(() => { });
    return () => {
      mounted = false;
    };
  }, [exercises, sessions, activeSession?.id]);

  const exerciseMap = useMemo(
    () => new Map(exercises.map((e) => [e.id, e])),
    [exercises]
  );

  const suggestedSplitId = useMemo<'upper' | 'lower' | 'arms'>(() => {
    const completed = sessions.filter((s) => s.status === 'completed');
    const latestBySplit: Record<'upper' | 'lower' | 'arms', number> = {
      upper: -Infinity,
      lower: -Infinity,
      arms: -Infinity,
    };
    for (const s of completed) {
      if (s.templateId === 'upper' || s.templateId === 'lower' || s.templateId === 'arms') {
        const ms = Date.parse(s.completedAt ?? s.startedAt ?? '');
        if (Number.isFinite(ms) && ms > latestBySplit[s.templateId]) {
          latestBySplit[s.templateId] = ms;
        }
      }
    }
    const order: Array<'upper' | 'lower' | 'arms'> = ['upper', 'lower', 'arms'];
    return order.reduce((oldest, current) =>
      latestBySplit[current] < latestBySplit[oldest] ? current : oldest
    );
  }, [sessions]);

  const readyToProgressCount = useMemo(
    () => Object.values(statsMap).filter((s) => s.readyToProgress).length,
    [statsMap]
  );

  const completedSessionCount = useMemo(
    () => sessions.filter((s) => s.status === 'completed').length,
    [sessions]
  );

  const weeklySummary = useMemo(
    () => computeWeeklyWorkoutSummary(sessions, 4),
    [sessions]
  );

  const muscleRecovery = useMemo(
    () => computeMuscleRecovery(sessions, exercises),
    [sessions, exercises]
  );

  const runSafely = async (action: () => Promise<void>) => {
    setActionError(null);
    try {
      await action();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save workout changes.');
    }
  };

  const handleSessionNotesChange = (nextNotes: string) => {
    const capped = nextNotes.slice(0, MAX_NOTES_LENGTH);
    setSessionNotes(capped);
    if (!activeSession) return;

    const sessionId = activeSession.id;
    onDraftSessionNotesChange?.(sessionId, capped);
    pendingNotesRef.current = { sessionId, notes: capped };

    void updateSessionNotes(sessionId, capped).catch(() => { });

    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
    }
    notesTimerRef.current = window.setTimeout(() => {
      notesTimerRef.current = null;
      pendingNotesRef.current = null;
      void onSessionUpdated();
    }, 350);
  };

  const handleSessionNotesBlur = async () => {
    if (!activeSession) return;
    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
      notesTimerRef.current = null;
    }
    pendingNotesRef.current = null;
    try {
      await updateSessionNotes(activeSession.id, sessionNotes);
      await onSessionUpdated();
    } catch {
      // Ignore if database is closed
    }
  };

  const handleStartTemplate = async (templateId: 'upper' | 'lower' | 'arms' | 'custom') => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      await runSafely(async () => {
        setRecentlyCompleted(null);
        setSessionNotes('');
        await startSessionFromTemplate(templateId, defaultRestSeconds);
        await onSessionUpdated();
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleUnilateral = async (blockId: string, nextUnilateral: boolean) => {
    if (!activeSession) return;
    await runSafely(async () => {
      await setBlockUnilateralMode(activeSession.id, blockId, nextUnilateral);
      await onSessionUpdated();
    });
  };

  const handleUpdateSet = async (
    blockId: string,
    setId: string,
    patch: Partial<WorkoutSetLog>,
    triggerTimerSeconds?: number
  ) => {
    if (!activeSession) return;
    await runSafely(async () => {
      const block = activeSession.blocks.find((b) => b.id === blockId);
      await updateSetInBlock(activeSession.id, blockId, setId, patch);
      if (triggerTimerSeconds !== undefined) {
        setTimerTotal(triggerTimerSeconds);
        setTimerRemaining(triggerTimerSeconds);
        setTimerExerciseName(block?.exerciseName);
      }
      await onSessionUpdated();
    });
  };

  const handleAddSet = async (blockId: string) => {
    if (!activeSession) return;
    await runSafely(async () => {
      await addSetToBlock(activeSession.id, blockId);
      await onSessionUpdated();
    });
  };

  const handleRemoveSet = async (blockId: string, setId: string) => {
    if (!activeSession) return;
    await runSafely(async () => {
      await removeSetFromBlock(activeSession.id, blockId, setId);
      await onSessionUpdated();
    });
  };

  const handleSelectSwapOrAdd = async (
    targetQueryOrExerciseId: string,
    overrideUnilateral?: boolean
  ) => {
    if (!activeSession) return;
    if (swapModalState.mode === 'swap' && swapModalState.block) {
      await swapExerciseInSessionBlock(
        activeSession.id,
        swapModalState.block.id,
        targetQueryOrExerciseId,
        overrideUnilateral
      );
    } else {
      await addExerciseBlockToSession(
        activeSession.id,
        targetQueryOrExerciseId,
        overrideUnilateral
      );
    }
    await onSessionUpdated();
  };

  const handleCompleteWorkout = async () => {
    if (!activeSession || isBusy) return;
    setIsBusy(true);
    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
      notesTimerRef.current = null;
    }
    pendingNotesRef.current = null;
    try {
      await runSafely(async () => {
        const completed = await completeWorkoutSession(
          activeSession.id,
          sessionNotes.trim() || undefined
        );
        setTimerRemaining(null);
        setRecentlyCompleted(completed);
        await onSessionUpdated(true);
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDiscardClick = async () => {
    if (!activeSession || isBusy) return;
    if (!confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    setIsBusy(true);
    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
      notesTimerRef.current = null;
    }
    pendingNotesRef.current = null;
    try {
      await runSafely(async () => {
        await db.sessions.delete(activeSession.id);
        setTimerRemaining(null);
        await onSessionUpdated(true);
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleCopyText = async (session: WorkoutSession) => {
    const text = formatSessionAsText(session);
    const copied = await copyTextSafely(text);
    if (!copied) {
      setActionError('Unable to copy to clipboard in this browser.');
      return;
    }
    setActionError(null);
    setCopiedId(session.id);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedId(null);
    }, 2000);
  };

  if (!activeSession) {
    const upperTemplate = templates.find((t) => t.id === 'upper');
    const lowerTemplate = templates.find((t) => t.id === 'lower');
    const armsTemplate = templates.find((t) => t.id === 'arms');

    const baseCards: Array<{
      id: 'upper' | 'lower' | 'arms';
      title: string;
      buttonLabel: string;
      subtitle: string;
      exerciseIds: string[];
    }> = [
        {
          id: 'upper',
          title: 'Upper',
          buttonLabel: 'Start Upper Session',
          subtitle: 'Chest, back, delts, and triceps',
          exerciseIds: upperTemplate?.defaultExerciseIds ?? [],
        },
        {
          id: 'lower',
          title: 'Lower',
          buttonLabel: 'Start Lower Session',
          subtitle: 'Leg press, hamstrings, quads, hips, calves, and lower back',
          exerciseIds: lowerTemplate?.defaultExerciseIds ?? [],
        },
        {
          id: 'arms',
          title: 'Arms',
          buttonLabel: 'Start Arms Session',
          subtitle: 'Triceps, biceps, lateral delts, and forearms',
          exerciseIds: armsTemplate?.defaultExerciseIds ?? [],
        },
      ];

    // Put the "Up next" hero card at the top of the stack
    const orderedCards = [...baseCards].sort((a, b) =>
      a.id === suggestedSplitId ? -1 : b.id === suggestedSplitId ? 1 : 0
    );

    return (
      <div className="space-y-4">
        {actionError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-700 dark:text-rose-300"
          >
            {actionError}
          </div>
        )}

        {recentlyCompleted && (
          <section
            aria-label="Completed session summary"
            className="overflow-hidden rounded-3xl border border-emerald-200/90 dark:border-emerald-500/30 bg-white dark:bg-obsidian-900 shadow-sm p-4 space-y-3"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-5 w-5 shrink-0" />
                <h2 className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white">
                  {recentlyCompleted.title} Saved!
                </h2>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyText(recentlyCompleted)}
                className="app-btn inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-bold text-white shadow-sm"
              >
                {copiedId === recentlyCompleted.id ? (
                  <>
                    <ClipboardCheck className="h-4 w-4" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    <span>Copy as Text Log</span>
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-obsidian-850 p-3.5 font-mono text-xs leading-relaxed text-slate-800 dark:text-zinc-200 whitespace-pre-wrap">
              {formatSessionAsText(recentlyCompleted)}
            </pre>
          </section>
        )}

        {/* Overview & Interactive Status Pills */}
        <header>
          <h1 className="text-[22px] font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight">
            Training splits
          </h1>
          <p className="mt-1 text-[13px] text-slate-500 dark:text-zinc-400 leading-snug">
            Pre-filled with your latest working weights and personal bests.
          </p>

          <div className="mt-3 flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            <button
              type="button"
              aria-pressed={readyOnly}
              aria-label={`Filter ready lifts (${readyToProgressCount})`}
              onClick={() => setReadyOnly((prev) => !prev)}
              className={`shrink-0 min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-all active:scale-95 ${readyOnly
                ? 'bg-emerald-600 dark:bg-emerald-500 text-white dark:text-obsidian-950 border-emerald-600 dark:border-emerald-500 shadow-sm'
                : 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                }`}
            >
              <span className="font-bold">↗</span>
              <span className="font-mono font-bold tabular-nums">{readyToProgressCount}</span>
              <span>ready to progress</span>
            </button>

            <div className="shrink-0 min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-white dark:bg-obsidian-900 border border-slate-200/80 dark:border-white/[0.08] text-slate-600 dark:text-zinc-300">
              <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-zinc-500" />
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {completedSessionCount}
              </span>
              <span>logged</span>
            </div>
          </div>
        </header>

        {/* Weekly Overview & Muscle Recovery Cards */}
        <section aria-label="Weekly summary and muscle recovery" className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2.5">
            {/* Sets Logged This Week Card */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 p-3.5 shadow-sm shadow-slate-900/[0.03]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                  Sets Logged
                </span>
                <Layers className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="font-mono text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white tabular-nums">
                  {weeklySummary.setsLoggedThisWeek}
                </span>
                <span className="text-[11px] font-medium text-slate-400 dark:text-zinc-500">
                  this week
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400 dark:text-zinc-500">
                Completed working sets
              </p>
            </div>

            {/* Weekly Sessions (-/4) Card */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 p-3.5 shadow-sm shadow-slate-900/[0.03]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                  Weekly sessions
                </span>
                <CalendarCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-1 font-mono tabular-nums">
                <span className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                  {weeklySummary.sessionsThisWeek}
                </span>
                <span className="text-sm font-bold text-slate-400 dark:text-zinc-500">
                  /{weeklySummary.weeklyTarget}
                </span>
              </div>
              <div
                className="mt-2 grid grid-cols-4 gap-1"
                aria-label={`${weeklySummary.sessionsThisWeek} of ${weeklySummary.weeklyTarget} weekly sessions completed`}
              >
                {Array.from({ length: weeklySummary.weeklyTarget }, (_, idx) => (
                  <div
                    key={idx}
                    className={`h-1.5 rounded-full transition-colors ${
                      idx < weeklySummary.sessionsThisWeek
                        ? 'bg-emerald-500'
                        : 'bg-slate-200 dark:bg-zinc-800'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Muscle Recovery Card */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 p-3.5 shadow-sm shadow-slate-900/[0.03]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <h2 className="text-xs font-bold text-slate-900 dark:text-white">
                  Muscle Recovery
                </h2>
              </div>
              <span className="font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {muscleRecovery.filter((m) => m.status === 'ready').length}/
                {muscleRecovery.length} ready
              </span>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2.5">
              {muscleRecovery.map((item) => {
                const barClass =
                  item.status === 'ready'
                    ? 'bg-emerald-500'
                    : item.status === 'recovering'
                      ? 'bg-amber-400'
                      : 'bg-rose-500';
                const statusTextClass =
                  item.status === 'ready'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : item.status === 'recovering'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-rose-600 dark:text-rose-400';

                return (
                  <div
                    key={item.category}
                    className="rounded-xl bg-slate-50 dark:bg-obsidian-850/80 p-2.5"
                  >
                    <div className="flex items-baseline justify-between gap-1">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {item.label}
                      </span>
                      <span className="font-mono text-[11px] font-bold text-slate-700 dark:text-zinc-300 tabular-nums">
                        {item.recoveryPct}%
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-zinc-800">
                      <div
                        className={`h-full rounded-full transition-all ${barClass}`}
                        style={{ width: `${item.recoveryPct}%` }}
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px]">
                      <span className={`font-semibold ${statusTextClass}`}>
                        {item.statusLabel}
                      </span>
                      <span className="truncate font-mono text-slate-400 dark:text-zinc-500">
                        {item.hoursSinceLastTrained === null ? '—' : item.lastTrainedLabel}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Splits Stack */}
        <div className="space-y-4">
          {orderedCards.map((card) => {
            const isHero = card.id === suggestedSplitId;
            const isCollapsed = !isHero && Boolean(collapsedSplits[card.id]);
            const splitReadyCount = card.exerciseIds.filter(
              (id) => statsMap[id]?.readyToProgress
            ).length;
            const visibleExerciseIds = readyOnly
              ? card.exerciseIds.filter((id) => statsMap[id]?.readyToProgress)
              : card.exerciseIds;

            const exerciseRows =
              visibleExerciseIds.length > 0 ? (
                visibleExerciseIds.map((exId) => {
                  const ex = exerciseMap.get(exId);
                  if (!ex) return null;
                  const originalIdx = card.exerciseIds.indexOf(exId);
                  const stats = statsMap[exId];
                  const pbLabel = formatCompactPB(ex, weightUnit, stats);
                  return (
                    <div
                      key={exId}
                      className="py-2.5 flex items-center justify-between gap-2.5"
                    >
                      <span className="min-w-0 truncate text-[13px] font-medium text-slate-800 dark:text-zinc-200 tabular-nums">
                        {String(originalIdx + 1).padStart(2, '0')}. {ex.name}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {stats?.readyToProgress && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 text-[10px] font-bold">
                            ↗ Ready
                          </span>
                        )}
                        <span className="font-mono text-xs font-semibold text-slate-700 dark:text-zinc-300 tabular-nums">
                          {pbLabel ?? '—'}
                        </span>
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="py-3 text-xs text-slate-400 dark:text-zinc-500 italic">
                  No movements flagged ready in this split.
                </p>
              );

            if (isHero) {
              return (
                <section
                  key={card.id}
                  className="relative overflow-hidden bg-white dark:bg-obsidian-900 rounded-3xl border border-slate-200/90 dark:border-emerald-500/25 shadow-md shadow-slate-900/5 dark:shadow-none"
                >
                  <div className="h-1.5 w-full bg-gradient-to-r from-emerald-500 via-emerald-400 to-teal-500" />
                  <div className="p-4">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        Up next
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 dark:text-zinc-500">
                        {card.exerciseIds.length} movements
                      </span>
                    </div>

                    <h2 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                      {card.title}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      {card.subtitle}
                    </p>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleStartTemplate(card.id)}
                      className="app-btn mt-3.5 w-full min-h-[48px] rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm shadow-emerald-600/25 disabled:opacity-60"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      <span>{card.buttonLabel}</span>
                    </button>

                    <div className="mt-3 pt-2 border-t border-slate-100 dark:border-white/[0.06] divide-y divide-slate-100/80 dark:divide-white/[0.05]">
                      {exerciseRows}
                    </div>
                  </div>
                </section>
              );
            }

            return (
              <section
                key={card.id}
                className="bg-white dark:bg-obsidian-900 rounded-3xl border border-slate-200/80 dark:border-white/[0.08] shadow-sm p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
                        {card.title}
                      </h2>
                      <span className="font-mono text-[11px] text-slate-400 dark:text-zinc-500">
                        {card.exerciseIds.length} movements
                      </span>
                      {splitReadyCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-[10px] font-bold">
                          ↗ {splitReadyCount}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-snug">
                      {card.subtitle}
                    </p>
                  </div>

                  <button
                    type="button"
                    aria-label={`Toggle ${card.title} exercises`}
                    aria-expanded={!isCollapsed}
                    onClick={() =>
                      setCollapsedSplits((prev) => ({ ...prev, [card.id]: !prev[card.id] }))
                    }
                    className={`w-10 h-10 -mr-1.5 -mt-1 rounded-xl flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10 transition-transform ${isCollapsed ? '-rotate-90' : ''
                      }`}
                  >
                    <ChevronDown className="h-4 w-4" strokeWidth={2.4} />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleStartTemplate(card.id)}
                  className="app-btn mt-3 w-full min-h-[44px] rounded-xl bg-slate-100 dark:bg-obsidian-850 hover:bg-slate-200/80 dark:hover:bg-obsidian-800 text-slate-900 dark:text-zinc-100 font-bold text-xs flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <Play className="h-3 w-3 fill-current" />
                  <span>{card.buttonLabel}</span>
                </button>

                {!isCollapsed && (
                  <div className="mt-3 pt-2 border-t border-slate-100 dark:border-white/[0.06] divide-y divide-slate-100/80 dark:divide-white/[0.05]">
                    {exerciseRows}
                  </div>
                )}
              </section>
            );
          })}

          {/* Custom Session Card */}
          <section className="bg-white dark:bg-obsidian-900 rounded-3xl border border-dashed border-slate-300 dark:border-white/[0.16] p-4">
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              Custom session
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Start from a blank slate and add exercises on the floor.
            </p>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleStartTemplate('custom')}
              className="app-btn mt-3 w-full min-h-[46px] rounded-xl bg-slate-900 dark:bg-white text-white dark:text-obsidian-950 font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              <Plus className="h-4 w-4 text-emerald-400 dark:text-emerald-600" />
              <span>Start Custom / Blank Session</span>
            </button>
          </section>
        </div>
      </div>
    );
  }

  // Active Session Logger View
  const totalSets = activeSession.blocks.reduce((acc, b) => acc + b.sets.length, 0);
  const completedSets = activeSession.blocks.reduce(
    (acc, b) => acc + b.sets.filter((s) => s.completed).length,
    0
  );
  const progressPct = totalSets > 0 ? Math.round((completedSets / totalSets) * 100) : 0;

  return (
    <div className="space-y-4 pb-28">
      {actionError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-700 dark:text-rose-300"
        >
          {actionError}
        </div>
      )}

      {/* Logger Header Card */}
      <section className="overflow-hidden rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 shadow-sm">
        <div className="h-1 w-full bg-slate-100 dark:bg-obsidian-850">
          <div
            className="h-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <div className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white truncate">
                {activeSession.title}
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
                <span className="inline-flex items-center gap-1.5 font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  {formatElapsed(activeSession.startedAt, nowMs)}
                </span>
                <span>·</span>
                <span>
                  Sets completed:{' '}
                  <strong className="font-mono text-slate-900 dark:text-white tabular-nums">
                    {completedSets}/{totalSets}
                  </strong>
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleDiscardClick()}
              className={`app-btn inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold disabled:opacity-60 ${confirmDiscard
                ? 'border-rose-500 bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-300'
                : 'border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300 hover:text-rose-600'
                }`}
              title={
                confirmDiscard
                  ? 'Tap again to permanently discard session'
                  : 'Discard active session'
              }
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{confirmDiscard ? 'Confirm Discard?' : 'Discard'}</span>
            </button>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleCompleteWorkout()}
            className="app-btn w-full min-h-[46px] rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm shadow-emerald-600/25 disabled:opacity-60"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>Complete Workout</span>
          </button>
        </div>
      </section>

      {/* Exercise Block Cards */}
      <div className="space-y-3.5">
        {activeSession.blocks.map((block) => {
          const ex = exerciseMap.get(block.exerciseId);
          return (
            <ExerciseBlockCard
              key={block.id}
              block={block}
              weightUnit={weightUnit}
              defaultIncrementKg={ex?.defaultIncrementKg ?? 2.5}
              historyInfo={statsMap[block.exerciseId]}
              onOpenSwap={(targetBlock) =>
                setSwapModalState({ isOpen: true, mode: 'swap', block: targetBlock })
              }
              onToggleUnilateral={handleToggleUnilateral}
              onUpdateSet={handleUpdateSet}
              onAddSet={handleAddSet}
              onRemoveSet={handleRemoveSet}
            />
          );
        })}
      </div>

      {/* Add Exercise & Session Notes */}
      <section className="rounded-2xl border border-dashed border-slate-300 dark:border-white/[0.15] bg-white dark:bg-obsidian-900 p-4 space-y-3.5">
        <button
          type="button"
          onClick={() => setSwapModalState({ isOpen: true, mode: 'add' })}
          className="app-btn flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-obsidian-950 text-xs font-bold"
        >
          <Plus className="h-4 w-4 text-emerald-400 dark:text-emerald-600" />
          <span>Add Exercise to Session</span>
        </button>

        <div>
          <label
            htmlFor="session-notes-input"
            className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400"
          >
            Session Notes
          </label>
          <textarea
            id="session-notes-input"
            rows={2}
            maxLength={MAX_NOTES_LENGTH}
            value={sessionNotes}
            onChange={(e) => handleSessionNotesChange(e.target.value)}
            onBlur={() => void handleSessionNotesBlur()}
            placeholder="Notes on machine availability, cues, or energy levels..."
            className="w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-obsidian-850 p-3 text-base sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
          />
        </div>
      </section>

      <SwapExerciseModal
        isOpen={swapModalState.isOpen}
        mode={swapModalState.mode}
        currentExerciseName={swapModalState.block?.exerciseName}
        currentExerciseId={swapModalState.block?.exerciseId}
        initialUnilateral={swapModalState.block?.isUnilateral ?? false}
        exercises={exercises}
        statsMap={statsMap}
        weightUnit={weightUnit}
        onClose={() => setSwapModalState({ isOpen: false, mode: 'swap' })}
        onSelectExercise={handleSelectSwapOrAdd}
      />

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
    </div>
  );
};
