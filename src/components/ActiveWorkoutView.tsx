import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Copy,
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
  onDraftSessionNotesChange?: (sessionId: string, nextNotes: string) => void;
  onSessionUpdated: (immediate?: boolean) => Promise<void> | void;
}

function formatCompactPB(ex: Exercise, stats?: ExerciseHistoryAndPB): string | null {
  if (!stats || stats.pbWeightKg === undefined) return null;
  if (ex.loadMode === 'assisted_bw') return `BW - ${stats.pbWeightKg} kg`;
  if (ex.loadMode === 'plate_per_side' || ex.loadMode === 'per_side_only') {
    return `${stats.pbWeightKg} kg/side`;
  }
  return `${stats.pbWeightKg} kg`;
}

export const ActiveWorkoutView: React.FC<ActiveWorkoutViewProps> = ({
  activeSession,
  exercises,
  templates,
  sessions = [],
  onDraftSessionNotesChange,
  onSessionUpdated,
}) => {
  const [swapModalState, setSwapModalState] = useState<{
    isOpen: boolean;
    mode: 'swap' | 'add';
    block?: WorkoutExerciseBlock;
  }>({ isOpen: false, mode: 'swap' });

  const [timerRemaining, setTimerRemaining] = useState<number | null>(null);
  const [timerTotal, setTimerTotal] = useState<number>(120);
  const [timerExerciseName, setTimerExerciseName] = useState<string | undefined>(undefined);

  const [sessionNotes, setSessionNotes] = useState<string>(
    activeSession?.sessionNotes ?? ''
  );
  const [recentlyCompleted, setRecentlyCompleted] = useState<WorkoutSession | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statsMap, setStatsMap] = useState<Record<string, ExerciseHistoryAndPB>>({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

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
      // Flush any pending unsaved session note on unmount (e.g., tab switch)
      if (pendingNotesRef.current) {
        const { sessionId, notes } = pendingNotesRef.current;
        pendingNotesRef.current = null;
        void updateSessionNotes(sessionId, notes)
          .then(() => onSessionUpdatedRef.current())
          .catch(() => {});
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
      .catch(() => {
        // Ignore if database is closed during test teardown
      });
    return () => {
      mounted = false;
    };
  }, [exercises, sessions, activeSession?.id]);

  const exerciseMap = useMemo(
    () => new Map(exercises.map((e) => [e.id, e])),
    [exercises]
  );

  // Suggest the split performed longest ago so exactly one primary filled CTA leads the launcher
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

    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
    }
    notesTimerRef.current = window.setTimeout(() => {
      notesTimerRef.current = null;
      pendingNotesRef.current = null;
      void updateSessionNotes(sessionId, capped)
        .then(() => onSessionUpdated())
        .catch(() => {});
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
        await startSessionFromTemplate(templateId);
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

  // Template Launcher when no active workout
  if (!activeSession) {
    const upperTemplate = templates.find((t) => t.id === 'upper');
    const lowerTemplate = templates.find((t) => t.id === 'lower');
    const armsTemplate = templates.find((t) => t.id === 'arms');

    const templateCards: Array<{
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

    return (
      <div className="space-y-6 pb-28">
        {actionError && (
          <div
            role="alert"
            className="rounded-[10px] border border-[#f43f5e]/40 bg-[#f43f5e]/10 px-4 py-3 text-sm text-[#fda4af]"
          >
            {actionError}
          </div>
        )}

        {/* Completed Workout Summary Banner */}
        {recentlyCompleted && (
          <section
            aria-label="Completed session summary"
            className="rounded-[14px] border border-[#22c55e]/35 bg-[#131518] p-5"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5 text-[#4ade80]">
                <CheckCircle2 className="h-5 w-5 shrink-0" />
                <h2 className="text-base font-semibold tracking-[-0.015em] text-[#f4f5f7]">
                  {recentlyCompleted.title} Saved!
                </h2>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyText(recentlyCompleted)}
                className="app-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] bg-[#22c55e] px-4 py-2 text-sm font-semibold text-[#090a0c] hover:bg-[#34d371]"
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
            <pre className="mt-4 overflow-x-auto rounded-[10px] border border-white/[0.08] bg-[#0e1013] p-3.5 font-mono text-[13px] leading-relaxed text-[#d4d8e1] whitespace-pre-wrap">
              {formatSessionAsText(recentlyCompleted)}
            </pre>
          </section>
        )}

        {/* Open Editorial Header */}
        <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] text-[#f4f5f7]">
              Training splits
            </h1>
            <p className="mt-1 text-sm text-[#a1a7b3]">
              Pre-filled with your latest working weights and personal bests.
            </p>
          </div>
          <div className="flex items-center gap-4 text-[13px] font-mono text-[#a1a7b3]">
            <span>
              <strong className="font-semibold text-[#22c55e]">{readyToProgressCount}</strong> ready to progress
            </span>
            <span className="text-white/20" aria-hidden="true">/</span>
            <span>
              <strong className="font-semibold text-[#f4f5f7]">{completedSessionCount}</strong> logged
            </span>
          </div>
        </header>

        {/* Unified Neutral Split Cards */}
        <div className="space-y-4">
          {templateCards.map((card) => {
            const isPrimarySuggested = card.id === suggestedSplitId;
            return (
              <section
                key={card.id}
                className="app-card-interactive overflow-hidden rounded-[14px] border border-white/[0.08] bg-[#131518]"
              >
                <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-[#f4f5f7]">
                        {card.title}
                      </h2>
                      <span className="font-mono text-[13px] text-[#7d8594]">
                        {card.exerciseIds.length} movements
                      </span>
                      {isPrimarySuggested && (
                        <span className="inline-flex items-center gap-1.5 rounded-md bg-[#22c55e]/12 px-2 py-0.5 text-[13px] font-medium text-[#4ade80]">
                          Up next
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-[#a1a7b3]">{card.subtitle}</p>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleStartTemplate(card.id)}
                    className={`app-btn inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-2 rounded-[10px] px-4 py-2.5 text-sm font-semibold disabled:opacity-60 sm:w-auto ${
                      isPrimarySuggested
                        ? 'bg-[#22c55e] text-[#090a0c] hover:bg-[#34d371]'
                        : 'border border-white/[0.12] bg-[#1b1e23] text-[#f4f5f7] hover:border-white/[0.24] hover:bg-[#22262c]'
                    }`}
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>{card.buttonLabel}</span>
                  </button>
                </div>

                {/* Clean Hairlined Movement Roster */}
                <div className="border-t border-white/[0.06] bg-[#0e1013]/60 px-5 py-3">
                  <ul className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                    {card.exerciseIds.map((exId, idx) => {
                      const ex = exerciseMap.get(exId);
                      if (!ex) return null;
                      const stats = statsMap[exId];
                      const pbLabel = formatCompactPB(ex, stats);
                      return (
                        <li
                          key={exId}
                          className="flex items-center justify-between gap-3 border-b border-white/[0.05] py-2 text-[13px] last:border-b-0 sm:[&:nth-last-child(2)]:border-b-0"
                        >
                          <span className="truncate text-[#e2e5ec] tabular-nums">
                            {String(idx + 1).padStart(2, '0')}. {ex.name}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5 font-mono text-[13px] text-[#a1a7b3]">
                            {stats?.readyToProgress && (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-[#22c55e]"
                                title="Ready to progress"
                              />
                            )}
                            <span>{pbLabel ?? '—'}</span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </section>
            );
          })}

          {/* Blank / Custom Session Row */}
          <section className="flex flex-col gap-3 rounded-[14px] border border-white/[0.08] bg-[#131518] p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold tracking-[-0.015em] text-[#f4f5f7]">
                Custom session
              </h2>
              <p className="mt-0.5 text-sm text-[#a1a7b3]">
                Start from a blank slate and add exercises on the floor.
              </p>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleStartTemplate('custom')}
              className="app-btn inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-2 rounded-[10px] border border-white/[0.12] bg-[#1b1e23] px-4 py-2.5 text-sm font-semibold text-[#f4f5f7] hover:border-white/[0.24] hover:bg-[#22262c] disabled:opacity-60 sm:w-auto"
            >
              <Plus className="h-4 w-4 text-[#22c55e]" />
              <span>Start Custom / Blank Session</span>
            </button>
          </section>
        </div>
      </div>
    );
  }

  // Active Session View
  const totalSets = activeSession.blocks.reduce((acc, b) => acc + b.sets.length, 0);
  const completedSets = activeSession.blocks.reduce(
    (acc, b) => acc + b.sets.filter((s) => s.completed).length,
    0
  );
  const progressPct = totalSets > 0 ? Math.round((completedSets / totalSets) * 100) : 0;

  return (
    <div className="space-y-5 pb-40">
      {actionError && (
        <div
          role="alert"
          className="rounded-[10px] border border-[#f43f5e]/40 bg-[#f43f5e]/10 px-4 py-3 text-sm text-[#fda4af]"
        >
          {actionError}
        </div>
      )}

      {/* Active Session Top Summary */}
      <section className="overflow-hidden rounded-[14px] border border-white/[0.12] bg-[#131518]">
        <div className="h-[3px] w-full bg-white/[0.06]">
          <div
            className="h-full bg-[#22c55e] transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#22c55e]" aria-hidden="true" />
              <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#f4f5f7]">
                {activeSession.title}
              </h1>
            </div>
            <p className="mt-1 text-[13px] text-[#a1a7b3]">
              Sets completed:{' '}
              <span className="font-mono font-semibold text-[#f4f5f7]">
                {completedSets}/{totalSets}
              </span>
              <span className="mx-2 text-white/20">•</span>
              <span className="font-mono">{(activeSession.startedAt ?? '').slice(0, 10)}</span>
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleDiscardClick()}
              className={`app-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] border px-3.5 py-2 text-sm font-medium disabled:opacity-60 ${
                confirmDiscard
                  ? 'border-[#f43f5e] bg-[#f43f5e]/20 text-[#fda4af]'
                  : 'border-white/[0.12] bg-[#1b1e23] text-[#a1a7b3] hover:border-[#f43f5e]/40 hover:text-[#fda4af]'
              }`}
              title={confirmDiscard ? 'Tap again to permanently discard session' : 'Discard active session'}
            >
              <Trash2 className="h-4 w-4" />
              <span>{confirmDiscard ? 'Confirm Discard?' : 'Discard'}</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleCompleteWorkout()}
              className="app-btn inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[10px] bg-[#22c55e] px-4 py-2 text-sm font-semibold text-[#090a0c] hover:bg-[#34d371] disabled:opacity-60 sm:flex-none"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>Complete Workout</span>
            </button>
          </div>
        </div>
      </section>

      {/* Exercise Block Cards */}
      <div className="space-y-4">
        {activeSession.blocks.map((block) => {
          const ex = exerciseMap.get(block.exerciseId);
          return (
            <ExerciseBlockCard
              key={block.id}
              block={block}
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
      <section className="space-y-4 rounded-[14px] border border-white/[0.08] bg-[#131518] p-4 sm:p-5">
        <button
          type="button"
          onClick={() => setSwapModalState({ isOpen: true, mode: 'add' })}
          className="app-btn flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] border border-dashed border-white/[0.18] bg-[#0e1013] py-3 text-sm font-semibold text-[#f4f5f7] hover:border-[#22c55e]/50 hover:text-[#4ade80]"
        >
          <Plus className="h-4 w-4 text-[#22c55e]" />
          <span>Add Exercise to Session</span>
        </button>

        <div>
          <label
            htmlFor="session-notes-input"
            className="mb-1.5 block text-[13px] font-medium text-[#a1a7b3]"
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
            className="w-full rounded-[10px] border border-white/[0.1] bg-[#0e1013] p-3 text-base text-[#f4f5f7] placeholder-[#7d8594] focus:border-[#22c55e] focus:outline-none sm:text-sm"
          />
        </div>
      </section>

      {/* Swap / Add Exercise Combobox Modal */}
      <SwapExerciseModal
        isOpen={swapModalState.isOpen}
        mode={swapModalState.mode}
        currentExerciseName={swapModalState.block?.exerciseName}
        currentExerciseId={swapModalState.block?.exerciseId}
        initialUnilateral={swapModalState.block?.isUnilateral ?? false}
        exercises={exercises}
        statsMap={statsMap}
        onClose={() => setSwapModalState({ isOpen: false, mode: 'swap' })}
        onSelectExercise={handleSelectSwapOrAdd}
      />

      {/* Floating Auto-Starting Rest Timer Bar */}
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
