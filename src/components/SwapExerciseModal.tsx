import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Plus,
  PlusCircle,
  Search,
  SplitSquareHorizontal,
  X,
} from 'lucide-react';
import type { ExerciseHistoryAndPB } from '../db/database';
import { MAX_EXERCISE_NAME_LENGTH } from '../domain/backupValidation';
import { formatPbSummary } from '../domain/textExport';
import { formatWeight, type WeightUnit } from '../domain/units';
import type { Exercise } from '../types/workout';

interface SwapExerciseModalProps {
  isOpen: boolean;
  mode?: 'swap' | 'add';
  currentExerciseName?: string;
  currentExerciseId?: string;
  initialUnilateral?: boolean;
  exercises: Exercise[];
  statsMap?: Record<string, ExerciseHistoryAndPB>;
  weightUnit?: WeightUnit;
  onClose: () => void;
  onSelectExercise: (
    targetQueryOrExerciseId: string,
    overrideUnilateral?: boolean
  ) => Promise<void> | void;
}

export const SwapExerciseModal: React.FC<SwapExerciseModalProps> = ({
  isOpen,
  mode = 'swap',
  currentExerciseName,
  currentExerciseId,
  initialUnilateral = false,
  exercises,
  statsMap,
  weightUnit = 'kg',
  onClose,
  onSelectExercise,
}) => {
  const [query, setQuery] = useState('');
  const [unilateralChoice, setUnilateralChoice] = useState<boolean | undefined>(undefined);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const currentExercise = useMemo(
    () => exercises.find((e) => e.id === currentExerciseId),
    [exercises, currentExerciseId]
  );

  const suggestedExercises = useMemo(() => {
    if (!currentExercise) {
      return exercises.slice(0, 5);
    }
    const swapIds = Array.isArray(currentExercise.suggestedSwapIds)
      ? currentExercise.suggestedSwapIds
      : [];
    const directSwaps = swapIds
      .map((id) => exercises.find((e) => e.id === id))
      .filter((e): e is Exercise => Boolean(e));

    if (directSwaps.length >= 3) {
      return directSwaps;
    }

    const peerCategory = exercises.filter(
      (e) =>
        e.category === currentExercise.category &&
        e.id !== currentExercise.id &&
        !directSwaps.some((d) => d.id === e.id)
    );

    return [...directSwaps, ...peerCategory].slice(0, 6);
  }, [currentExercise, exercises]);

  const trimmedQuery = query.trim();

  const filteredExercises = useMemo(() => {
    if (!trimmedQuery) {
      return exercises;
    }
    const lower = trimmedQuery.toLowerCase();
    return exercises.filter(
      (e) =>
        e.name.toLowerCase().includes(lower) ||
        e.category.toLowerCase().includes(lower) ||
        (e.notes && e.notes.toLowerCase().includes(lower))
    );
  }, [exercises, trimmedQuery]);

  const handleDismiss = () => {
    if (isSubmitting) return;
    setQuery('');
    setUnilateralChoice(undefined);
    setErrorMessage(null);
    onClose();
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        setQuery('');
        setUnilateralChoice(undefined);
        setErrorMessage(null);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) {
    return null;
  }

  const effectiveUnilateralPreview = unilateralChoice ?? initialUnilateral;

  const handleChoose = async (target: string, defaultUnilateral?: boolean) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const finalUnilateral =
        unilateralChoice !== undefined ? unilateralChoice : defaultUnilateral;
      await onSelectExercise(target, finalUnilateral);
      setQuery('');
      setUnilateralChoice(undefined);
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to select exercise.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'swap' ? 'Swap Exercise' : 'Add Exercise'}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleDismiss();
        }
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-100 shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/[0.08] px-5 py-4">
          <div className="min-w-0 pr-3">
            <h2 className="flex items-center gap-2 text-base font-extrabold tracking-tight text-slate-900 dark:text-white">
              {mode === 'swap' ? (
                <>
                  <ArrowLeftRight className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Swap exercise</span>
                </>
              ) : (
                <>
                  <PlusCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Add exercise</span>
                </>
              )}
            </h2>
            {currentExerciseName && mode === 'swap' && (
              <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-zinc-400">
                Replacing{' '}
                <span className="font-semibold text-slate-800 dark:text-zinc-200">
                  {currentExerciseName}
                </span>
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleDismiss}
            className="app-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 dark:bg-white/10 text-slate-500 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-60"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto no-scrollbar p-5">
          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300"
            >
              {errorMessage}
            </div>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
            <input
              type="text"
              maxLength={MAX_EXERCISE_NAME_LENGTH}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Type or search exercise to swap..."
              autoFocus
              className="min-h-[46px] w-full rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-obsidian-850 py-2.5 pl-10 pr-4 text-base sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-zinc-200">
              <SplitSquareHorizontal className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span>Rep tracking</span>
            </div>
            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-obsidian-900 p-0.5">
              <button
                type="button"
                onClick={() => setUnilateralChoice(false)}
                className={`min-h-[32px] rounded-md px-3 py-1 text-xs font-bold transition-all ${
                  !effectiveUnilateralPreview
                    ? 'bg-white dark:bg-emerald-500 text-slate-900 dark:text-obsidian-950 shadow-sm'
                    : 'text-slate-500 dark:text-zinc-400'
                }`}
              >
                Bilateral
              </button>
              <button
                type="button"
                onClick={() => setUnilateralChoice(true)}
                className={`min-h-[32px] rounded-md px-3 py-1 text-xs font-bold transition-all ${
                  effectiveUnilateralPreview
                    ? 'bg-white dark:bg-emerald-500 text-slate-900 dark:text-obsidian-950 shadow-sm'
                    : 'text-slate-500 dark:text-zinc-400'
                }`}
              >
                Unilateral L/R
              </button>
            </div>
          </div>

          {trimmedQuery.length > 0 && (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => void handleChoose(trimmedQuery, effectiveUnilateralPreview)}
              className="app-btn flex min-h-[46px] w-full items-center justify-between gap-2 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/15 px-4 py-3 text-left text-xs font-bold text-emerald-700 dark:text-emerald-300 disabled:opacity-60"
            >
              <span className="flex items-center gap-2">
                <Plus className="h-4 w-4 shrink-0" />
                <span>Use &quot;{trimmedQuery}&quot;</span>
              </span>
              <span className="shrink-0 rounded-md bg-white dark:bg-obsidian-900 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:text-zinc-200">
                {effectiveUnilateralPreview ? 'Unilateral L/R' : 'Bilateral'}
              </span>
            </button>
          )}

          {suggestedExercises.length > 0 && !trimmedQuery && (
            <div>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                Suggested alternatives
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {suggestedExercises.map((sug) => {
                  const sugStats = statsMap?.[sug.id];
                  const sugPb = sugStats?.pbBlock
                    ? formatPbSummary(sugStats.pbBlock, weightUnit)
                    : sugStats?.pbSummary;
                  return (
                    <button
                      key={sug.id}
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => void handleChoose(sug.id, sug.isUnilateral)}
                      className="app-btn flex min-h-[48px] flex-col items-start justify-center rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2.5 text-left hover:border-emerald-400 disabled:opacity-60"
                    >
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {sug.name}
                      </span>
                      {sugPb && (
                        <span className="mt-0.5 font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                          PB: {sugPb}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
              Exercise library ({filteredExercises.length})
            </p>
            <div className="divide-y divide-slate-100 dark:divide-white/[0.06] overflow-hidden rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-obsidian-850">
              {filteredExercises.map((ex) => {
                const exStats = statsMap?.[ex.id];
                const exPb = exStats?.pbBlock
                  ? formatPbSummary(exStats.pbBlock, weightUnit)
                  : exStats?.pbSummary;
                const lastWeight = exStats?.lastBlock?.sets[0]?.weightKg;
                return (
                  <button
                    key={ex.id}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleChoose(ex.id, ex.isUnilateral)}
                    className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-white dark:hover:bg-obsidian-900 disabled:opacity-60"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-semibold text-slate-900 dark:text-white">
                        {ex.name}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                        <span className="capitalize">{ex.category}</span>
                        <span>·</span>
                        <span>{ex.isUnilateral ? 'Unilateral L/R' : 'Bilateral'}</span>
                        {ex.loadMode === 'plate_per_side' && (
                          <>
                            <span>·</span>
                            <span>+{formatWeight(ex.baseSledKg ?? 0, weightUnit)} sled</span>
                          </>
                        )}
                        {lastWeight !== undefined && (
                          <>
                            <span>·</span>
                            <span className="font-mono font-semibold text-slate-700 dark:text-zinc-300">
                              Last: {formatWeight(lastWeight, weightUnit)}
                            </span>
                          </>
                        )}
                      </div>
                      {exPb && (
                        <div className="mt-0.5 truncate font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                          PB: {exPb}
                        </div>
                      )}
                    </div>
                    <span className="shrink-0 text-xs font-bold text-slate-500 dark:text-zinc-400">
                      Select
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
