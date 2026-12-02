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
  defaultRestSeconds?: number;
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
      if (pendingNotesRef.current) {
        const { sessionId, notes } = pendingNotesRef.current;
        pendingNotesRef.current = null;
        void db.sessions
          .update(sessionId, { sessionNotes: notes })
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
      .catch(() => {});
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

    void updateSessionNotes(sessionId, capped).catch(() => {});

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
      await db.sessions.update(activeSession.id, {
        sessionNotes: sessionNotes.slice(0, MAX_NOTES_LENGTH),
      });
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
            className="rounded-[10px] border border-[#fecdd3] bg-[#fff1f2] px-4 py-3 text-sm font-medium text-[#be123c]"
          >
            {actionError}
          </div>
        )}

        {recentlyCompleted && (
          <section
            aria-label="Completed session summary"
            className="rounded-[14px] border border-[#15803d]/30 bg-white p-5"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5 text-[#15803d]">
                <CheckCircle2 className="h-5 w-5 shrink-0" />
                <h2 className="text-base font-semibold tracking-[-0.015em] text-[#18181b]">
                  {recentlyCompleted.title} Saved!
                </h2>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyText(recentlyCompleted)}
                className="app-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] bg-[#15803d] px-4 py-2 text-sm font-semibold text-white hover:bg-[#166534]"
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
            <pre className="mt-4 overflow-x-auto rounded-[10px] border border-[#18181b]/10 bg-[#f4f4f1] p-3.5 font-mono text-[13px] leading-relaxed text-[#18181b] whitespace-pre-wrap">
              {formatSessionAsText(recentlyCompleted)}
            </pre>
          </section>
        )}

        <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em] text-[#18181b]">
              Training splits
            </h1>
            <p className="mt-1 text-[15px] text-[#4b5563]">
              Pre-filled with your latest working weights and personal bests.
            </p>
          </div>
          <div className="flex items-center gap-4 font-mono text-[13px] text-[#57606a]">
            <span>
              <strong className="font-semibold text-[#15803d]">{readyToProgressCount}</strong> ready to progress
            </span>
            <span className="text-[#18181b]/20" aria-hidden="true">/</span>
            <span>
              <strong className="font-semibold text-[#18181b]">{completedSessionCount}</strong> logged
            </span>
          </div>
        </header>

        <div className="space-y-4">
          {templateCards.map((card) => {
            const isPrimarySuggested = card.id === suggestedSplitId;
            return (
              <section
                key={card.id}
                className="app-card-interactive overflow-hidden rounded-[14px] border border-[#18181b]/10 bg-white"
              >
                <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-[#18181b]">
                        {card.title}
                      </h2>
                      <span className="font-mono text-[13px] text-[#57606a]">
                        {card.exerciseIds.length} movements
                      </span>
                      {isPrimarySuggested && (
                        <span className="inline-flex items-center rounded-md border border-[#15803d]/25 bg-[#ecfdf5] px-2 py-0.5 text-[13px] font-medium text-[#15803d]">
                          Up next
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[14px] text-[#4b5563]">{card.subtitle}</p>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleStartTemplate(card.id)}
                    className={`app-btn inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-2 rounded-[10px] px-4 py-2.5 text-[15px] font-semibold disabled:opacity-60 sm:w-auto ${
                      isPrimarySuggested
                        ? 'bg-[#15803d] text-white hover:bg-[#166534]'
                        : 'border border-[#18181b]/15 bg-white text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]'
                    }`}
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>{card.buttonLabel}</span>
                  </button>
                </div>

                <div className="border-t border-[#18181b]/[0.08] bg-[#f7f7f5] px-5 py-3">
                  <ul className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                    {card.exerciseIds.map((exId, idx) => {
                      const ex = exerciseMap.get(exId);
                      if (!ex) return null;
                      const stats = statsMap[exId];
                      const pbLabel = formatCompactPB(ex, stats);
                      return (
                        <li
                          key={exId}
                          className="flex items-center justify-between gap-3 border-b border-[#18181b]/[0.07] py-2 text-[14px] last:border-b-0 sm:[&:nth-last-child(2)]:border-b-0"
                        >
                          <span className="truncate text-[#18181b] tabular-nums">
                            {String(idx + 1).padStart(2, '0')}. {ex.name}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5 font-mono text-[13px] text-[#57606a]">
                            {stats?.readyToProgress && (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-[#15803d]"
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

          <section className="flex flex-col gap-3 rounded-[14px] border border-[#18181b]/10 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold tracking-[-0.015em] text-[#18181b]">
                Custom session
              </h2>
              <p className="mt-0.5 text-[14px] text-[#4b5563]">
                Start from a blank slate and add exercises on the floor.
              </p>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleStartTemplate('custom')}
              className="app-btn inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-2 rounded-[10px] border border-[#18181b]/15 bg-white px-4 py-2.5 text-[15px] font-semibold text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1] disabled:opacity-60 sm:w-auto"
            >
              <Plus className="h-4 w-4 text-[#15803d]" />
              <span>Start Custom / Blank Session</span>
            </button>
          </section>
        </div>
      </div>
    );
  }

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
          className="rounded-[10px] border border-[#fecdd3] bg-[#fff1f2] px-4 py-3 text-sm font-medium text-[#be123c]"
        >
          {actionError}
        </div>
      )}

      <section className="overflow-hidden rounded-[14px] border border-[#18181b]/12 bg-white">
        <div className="h-[3px] w-full bg-[#18181b]/[0.08]">
          <div
            className="h-full bg-[#15803d] transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#15803d]" aria-hidden="true" />
              <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#18181b]">
                {activeSession.title}
              </h1>
            </div>
            <p className="mt-1 text-[13px] text-[#57606a]">
              Sets completed:{' '}
              <span className="font-mono font-semibold text-[#18181b]">
                {completedSets}/{totalSets}
              </span>
              <span className="mx-2 text-[#18181b]/20">•</span>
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
                  ? 'border-[#be123c] bg-[#fff1f2] text-[#be123c]'
                  : 'border-[#18181b]/15 bg-white text-[#4b5563] hover:border-[#be123c]/45 hover:text-[#be123c]'
              }`}
              title={
                confirmDiscard
                  ? 'Tap again to permanently discard session'
                  : 'Discard active session'
              }
            >
              <Trash2 className="h-4 w-4" />
              <span>{confirmDiscard ? 'Confirm Discard?' : 'Discard'}</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleCompleteWorkout()}
              className="app-btn inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[10px] bg-[#15803d] px-4 py-2 text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-60 sm:flex-none"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>Complete Workout</span>
            </button>
          </div>
        </div>
      </section>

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

      <section className="space-y-4 rounded-[14px] border border-[#18181b]/10 bg-white p-4 sm:p-5">
        <button
          type="button"
          onClick={() => setSwapModalState({ isOpen: true, mode: 'add' })}
          className="app-btn flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] border border-dashed border-[#18181b]/25 bg-[#f7f7f5] py-3 text-sm font-semibold text-[#18181b] hover:border-[#15803d] hover:text-[#15803d]"
        >
          <Plus className="h-4 w-4 text-[#15803d]" />
          <span>Add Exercise to Session</span>
        </button>

        <div>
          <label
            htmlFor="session-notes-input"
            className="mb-1.5 block text-[14px] font-medium text-[#18181b]"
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
            className="w-full rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] p-3 text-base text-[#18181b] placeholder-[#57606a] focus:border-[#15803d] focus:bg-white focus:outline-none sm:text-sm"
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
