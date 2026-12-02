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
import type { Exercise } from '../types/workout';

interface SwapExerciseModalProps {
  isOpen: boolean;
  mode?: 'swap' | 'add';
  currentExerciseName?: string;
  currentExerciseId?: string;
  initialUnilateral?: boolean;
  exercises: Exercise[];
  statsMap?: Record<string, ExerciseHistoryAndPB>;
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
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#18181b]/45 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'swap' ? 'Swap Exercise' : 'Add Exercise'}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleDismiss();
        }
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-t-[18px] border border-[#18181b]/12 bg-white text-[#18181b] shadow-xl sm:rounded-[14px]">
        <div className="flex items-center justify-between border-b border-[#18181b]/10 px-5 py-4">
          <div className="min-w-0 pr-3">
            <h2 className="flex items-center gap-2 text-base font-semibold tracking-[-0.015em] text-[#18181b]">
              {mode === 'swap' ? (
                <>
                  <ArrowLeftRight className="h-4 w-4 text-[#15803d]" />
                  <span>Swap exercise</span>
                </>
              ) : (
                <>
                  <PlusCircle className="h-4 w-4 text-[#15803d]" />
                  <span>Add exercise</span>
                </>
              )}
            </h2>
            {currentExerciseName && mode === 'swap' && (
              <p className="mt-0.5 truncate text-[13px] text-[#57606a]">
                Replacing <span className="font-medium text-[#18181b]">{currentExerciseName}</span>
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleDismiss}
            className="app-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] text-[#4b5563] hover:text-[#18181b] disabled:opacity-60"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {errorMessage && (
            <div
              role="alert"
              className="rounded-[10px] border border-[#fecdd3] bg-[#fff1f2] px-3.5 py-2.5 text-sm font-medium text-[#be123c]"
            >
              {errorMessage}
            </div>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#57606a]" />
            <input
              type="text"
              maxLength={MAX_EXERCISE_NAME_LENGTH}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Type or search exercise to swap..."
              autoFocus
              className="min-h-[48px] w-full rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] py-3 pl-10 pr-4 text-base text-[#18181b] placeholder-[#57606a] focus:border-[#15803d] focus:bg-white focus:outline-none sm:text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#18181b]/10 bg-[#f7f7f5] px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#18181b]">
              <SplitSquareHorizontal className="h-4 w-4 text-[#15803d]" />
              <span>Rep tracking</span>
            </div>
            <div className="inline-flex items-center gap-1 rounded-[8px] border border-[#18181b]/10 bg-white p-0.5">
              <button
                type="button"
                onClick={() => setUnilateralChoice(false)}
                className={`min-h-[36px] rounded-[6px] px-3 py-1 text-[13px] font-medium transition-colors ${
                  !effectiveUnilateralPreview
                    ? 'bg-[#15803d] text-white'
                    : 'text-[#4b5563] hover:text-[#18181b]'
                }`}
              >
                Bilateral
              </button>
              <button
                type="button"
                onClick={() => setUnilateralChoice(true)}
                className={`min-h-[36px] rounded-[6px] px-3 py-1 text-[13px] font-medium transition-colors ${
                  effectiveUnilateralPreview
                    ? 'bg-[#15803d] text-white'
                    : 'text-[#4b5563] hover:text-[#18181b]'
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
              className="app-btn flex min-h-[48px] w-full items-center justify-between gap-2 rounded-[10px] border border-[#15803d]/35 bg-[#ecfdf5] px-4 py-3 text-left text-sm font-semibold text-[#15803d] hover:bg-[#dcfce7] disabled:opacity-60"
            >
              <span className="flex items-center gap-2">
                <Plus className="h-4 w-4 shrink-0" />
                <span>Use &quot;{trimmedQuery}&quot;</span>
              </span>
              <span className="shrink-0 rounded-md border border-[#15803d]/20 bg-white px-2 py-0.5 text-[13px] font-medium text-[#18181b]">
                {effectiveUnilateralPreview ? 'Unilateral L/R' : 'Bilateral'}
              </span>
            </button>
          )}

          {suggestedExercises.length > 0 && !trimmedQuery && (
            <div>
              <p className="mb-2.5 text-[13px] font-medium text-[#57606a]">
                Suggested alternatives
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {suggestedExercises.map((sug) => {
                  const sugStats = statsMap?.[sug.id];
                  return (
                    <button
                      key={sug.id}
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => void handleChoose(sug.id, sug.isUnilateral)}
                      className="app-btn flex min-h-[48px] flex-col items-start justify-center rounded-[10px] border border-[#18181b]/12 bg-[#f7f7f5] px-3.5 py-2.5 text-left hover:border-[#15803d] hover:bg-white disabled:opacity-60"
                    >
                      <span className="text-[13px] font-medium text-[#18181b]">{sug.name}</span>
                      {sugStats?.pbSummary && (
                        <span className="mt-0.5 font-mono text-[13px] text-[#15803d]">
                          PB: {sugStats.pbSummary}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <p className="mb-2 text-[13px] font-medium text-[#57606a]">
              Exercise library ({filteredExercises.length})
            </p>
            <div className="divide-y divide-[#18181b]/[0.08] overflow-hidden rounded-[10px] border border-[#18181b]/10 bg-[#f7f7f5]">
              {filteredExercises.map((ex) => {
                const exStats = statsMap?.[ex.id];
                const lastWeight = exStats?.lastBlock?.sets[0]?.weightKg;
                return (
                  <button
                    key={ex.id}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleChoose(ex.id, ex.isUnilateral)}
                    className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-white disabled:opacity-60"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-[#18181b]">
                        {ex.name}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-[#57606a]">
                        <span className="capitalize">{ex.category}</span>
                        <span>•</span>
                        <span>{ex.isUnilateral ? 'Unilateral L/R' : 'Bilateral'}</span>
                        {ex.loadMode === 'plate_per_side' && (
                          <>
                            <span>•</span>
                            <span>+{ex.baseSledKg ?? 0} kg sled</span>
                          </>
                        )}
                        {lastWeight !== undefined && (
                          <>
                            <span>•</span>
                            <span className="font-mono text-[#18181b]">
                              Last: {lastWeight} kg
                            </span>
                          </>
                        )}
                      </div>
                      {exStats?.pbSummary && (
                        <div className="mt-0.5 truncate font-mono text-[13px] text-[#15803d]">
                          PB: {exStats.pbSummary}
                        </div>
                      )}
                    </div>
                    <span className="shrink-0 text-[13px] font-medium text-[#4b5563]">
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
