import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Award,
  Check,
  Flame,
  Minus,
  Plus,
  SplitSquareHorizontal,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { getExerciseHistoryAndPB, type ExerciseHistoryAndPB } from '../db/database';
import { MAX_REPS, MAX_WEIGHT_KG } from '../domain/backupValidation';
import { computeTotalWeightKg, isReadyToProgress } from '../domain/calculations';
import type { SetTag, WorkoutExerciseBlock, WorkoutSetLog } from '../types/workout';

interface ExerciseBlockCardProps {
  block: WorkoutExerciseBlock;
  defaultIncrementKg?: number;
  historyInfo?: ExerciseHistoryAndPB;
  onOpenSwap: (block: WorkoutExerciseBlock) => void;
  onToggleUnilateral: (blockId: string, nextUnilateral: boolean) => Promise<void> | void;
  onUpdateSet: (
    blockId: string,
    setId: string,
    patch: Partial<WorkoutSetLog>,
    triggerTimerSeconds?: number
  ) => Promise<void> | void;
  onAddSet: (blockId: string) => Promise<void> | void;
  onRemoveSet: (blockId: string, setId: string) => Promise<void> | void;
}

const INCREMENT_STEPS = [0.5, 1.25, 2.25, 2.5, 5];

const SET_TAG_OPTIONS: Array<{ value: SetTag; label: string }> = [
  { value: 'warmup', label: 'W' },
  { value: 'rir2', label: 'RIR 2' },
  { value: 'rir1', label: 'RIR 1' },
  { value: 'fail', label: 'Fail' },
  { value: 'dropset', label: 'Drop' },
];

export const ExerciseBlockCard: React.FC<ExerciseBlockCardProps> = ({
  block,
  defaultIncrementKg = 2.5,
  historyInfo: externalHistoryInfo,
  onOpenSwap,
  onToggleUnilateral,
  onUpdateSet,
  onAddSet,
  onRemoveSet,
}) => {
  const [stepKg, setStepKg] = useState<number>(
    INCREMENT_STEPS.includes(defaultIncrementKg) ? defaultIncrementKg : 2.5
  );
  const [fetchedHistoryInfo, setFetchedHistoryInfo] = useState<ExerciseHistoryAndPB | null>(
    null
  );
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});

  useEffect(() => {
    setStepKg(INCREMENT_STEPS.includes(defaultIncrementKg) ? defaultIncrementKg : 2.5);
    setDraftValues({});
  }, [block.exerciseId, defaultIncrementKg]);

  useEffect(() => {
    if (externalHistoryInfo !== undefined) {
      return;
    }
    let mounted = true;
    getExerciseHistoryAndPB(block.exerciseId)
      .then((info) => {
        if (mounted) {
          setFetchedHistoryInfo(info);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [block.exerciseId, externalHistoryInfo]);

  const historyInfo = externalHistoryInfo ?? fetchedHistoryInfo;
  const currentReady = isReadyToProgress(block);
  const showReadyBadge = Boolean(historyInfo?.readyToProgress || currentReady);

  const clearDraftField = (setId: string, field: string) => {
    const key = `${setId}-${field}`;
    setDraftValues((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const getNumericInputValue = (setId: string, field: string, fallback: number): string | number => {
    const key = `${setId}-${field}`;
    return key in draftValues ? draftValues[key] : fallback;
  };

  const handleNumericInputChange = (
    setId: string,
    field: 'weightKg' | 'reps' | 'repsLeft' | 'repsRight',
    raw: string,
    isFloat: boolean
  ) => {
    const key = `${setId}-${field}`;
    setDraftValues((prev) => ({ ...prev, [key]: raw }));
    if (raw.trim() === '') {
      return;
    }
    const parsed = isFloat ? Number(raw) : parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      return;
    }
    const clamped = isFloat
      ? Math.min(MAX_WEIGHT_KG, Math.max(0, Math.round(parsed * 100) / 100))
      : Math.min(MAX_REPS, Math.max(0, Math.trunc(parsed)));
    onUpdateSet(block.id, setId, { [field]: clamped });
  };

  const handleNumericInputBlur = (
    setId: string,
    field: 'weightKg' | 'reps' | 'repsLeft' | 'repsRight'
  ) => {
    const key = `${setId}-${field}`;
    const raw = draftValues[key];
    clearDraftField(setId, field);
    if (raw !== undefined && raw.trim() === '') {
      onUpdateSet(block.id, setId, { [field]: 0 });
    }
  };

  const adjustWeight = (set: WorkoutSetLog, delta: number) => {
    clearDraftField(set.id, 'weightKg');
    const nextWeight = Math.min(
      MAX_WEIGHT_KG,
      Math.max(0, Math.round((set.weightKg + delta) * 100) / 100)
    );
    onUpdateSet(block.id, set.id, { weightKg: nextWeight });
  };

  const adjustReps = (
    set: WorkoutSetLog,
    field: 'reps' | 'repsLeft' | 'repsRight',
    delta: number
  ) => {
    clearDraftField(set.id, field);
    const currentVal = set[field] ?? block.targetRepMax;
    const nextVal = Math.min(MAX_REPS, Math.max(0, currentVal + delta));
    onUpdateSet(block.id, set.id, { [field]: nextVal });
  };

  const handleToggleCompleted = (set: WorkoutSetLog) => {
    const nextCompleted = !set.completed;
    onUpdateSet(
      block.id,
      set.id,
      { completed: nextCompleted },
      nextCompleted ? block.restSeconds : undefined
    );
  };

  const weightUnitLabel =
    block.loadMode === 'plate_per_side' || block.loadMode === 'per_side_only'
      ? 'kg/side'
      : block.loadMode === 'assisted_bw'
        ? 'kg assist'
        : 'kg';

  const resolvedBaseSledKg = block.baseSledKg ?? 0;

  return (
    <article className="overflow-hidden rounded-[14px] border border-[#18181b]/10 bg-white">
      {/* Card Header */}
      <div className="flex flex-col gap-3 border-b border-[#18181b]/10 p-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-[#18181b]">
              {block.exerciseName}
            </h2>
            {showReadyBadge && (
              <span className="inline-flex items-center gap-1 rounded-md border border-[#15803d]/25 bg-[#ecfdf5] px-2 py-0.5 text-[13px] font-medium text-[#15803d]">
                <TrendingUp className="h-3.5 w-3.5" />
                <span>Ready to Progress</span>
              </span>
            )}
            {block.isUnilateral && (
              <span className="inline-flex items-center rounded-md border border-[#fde68a] bg-[#fffbeb] px-2 py-0.5 text-[13px] font-medium text-[#b45309]">
                Start L
              </span>
            )}
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-[#57606a]">
            {historyInfo?.pbSummary ? (
              <span className="inline-flex items-center gap-1.5 font-mono text-[#18181b]">
                <Award className="h-3.5 w-3.5 text-[#b45309]" />
                <span>PB: {historyInfo.pbSummary}</span>
              </span>
            ) : (
              <span>No prior PB</span>
            )}
            <span className="text-[#18181b]/20" aria-hidden="true">•</span>
            <span>Target {block.targetRepMax} reps</span>
            {block.notes && (
              <>
                <span className="text-[#18181b]/20" aria-hidden="true">•</span>
                <span className="text-[#4b5563]">{block.notes}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            aria-pressed={block.isUnilateral}
            onClick={() => onToggleUnilateral(block.id, !block.isUnilateral)}
            className={`app-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-3 py-2 text-[13px] font-medium ${
              block.isUnilateral
                ? 'border-[#15803d]/35 bg-[#ecfdf5] text-[#15803d]'
                : 'border-[#18181b]/15 bg-white text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]'
            }`}
            title="Toggle between Bilateral and Unilateral Left/Right rep tracking"
          >
            <SplitSquareHorizontal className="h-4 w-4" />
            <span>Unilateral L/R</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenSwap(block)}
            className="app-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[#18181b]/15 bg-white px-3 py-2 text-[13px] font-medium text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
          >
            <ArrowLeftRight className="h-4 w-4 text-[#15803d]" />
            <span>Swap</span>
          </button>
        </div>
      </div>

      {/* Micro-Increment Step Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#18181b]/[0.08] bg-[#f7f7f5] px-4 py-2.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[13px] font-medium text-[#57606a]">Step</span>
          <div className="inline-flex flex-wrap items-center gap-1 rounded-[8px] border border-[#18181b]/10 bg-white p-0.5">
            {INCREMENT_STEPS.map((inc) => (
              <button
                key={inc}
                type="button"
                onClick={() => setStepKg(inc)}
                className={`min-h-[34px] rounded-[6px] px-2.5 py-1 font-mono text-[13px] font-medium transition-colors ${
                  stepKg === inc
                    ? 'bg-[#15803d] text-white'
                    : 'text-[#4b5563] hover:text-[#18181b]'
                }`}
              >
                {inc}kg
              </button>
            ))}
          </div>
        </div>

        {block.loadMode === 'plate_per_side' && (
          <span className="font-mono text-[13px] font-medium text-[#15803d]">
            Base sled {resolvedBaseSledKg} kg
          </span>
        )}
        {block.loadMode === 'assisted_bw' && (
          <span className="text-[13px] text-[#57606a]">
            Lower assist = heavier load
          </span>
        )}
      </div>

      {/* Hairlined Set Rows */}
      <div className="divide-y divide-[#18181b]/[0.08]">
        {block.sets.map((set) => {
          const totalSledWeight =
            block.loadMode === 'plate_per_side'
              ? computeTotalWeightKg(set.weightKg, 'plate_per_side', resolvedBaseSledKg)
              : undefined;

          const hasImbalance =
            block.isUnilateral &&
            set.repsLeft !== undefined &&
            set.repsRight !== undefined &&
            set.repsLeft !== set.repsRight;

          return (
            <div
              key={set.id}
              className={`relative px-4 py-3.5 transition-colors sm:px-5 ${
                set.completed ? 'bg-[#ecfdf5]/60' : ''
              }`}
            >
              {set.completed && (
                <span
                  className="absolute bottom-0 left-0 top-0 w-[3px] bg-[#15803d]"
                  aria-hidden="true"
                />
              )}

              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-[#f1f1ee] font-mono text-[13px] font-semibold text-[#18181b]">
                    {set.setNumber}
                  </span>

                  <div className="inline-flex flex-wrap items-center gap-1 rounded-[8px] border border-[#18181b]/10 bg-[#f7f7f5] p-0.5">
                    {SET_TAG_OPTIONS.map((tagOpt) => (
                      <button
                        key={tagOpt.value}
                        type="button"
                        onClick={() => onUpdateSet(block.id, set.id, { tag: tagOpt.value })}
                        className={`min-h-[32px] rounded-[6px] px-2.5 py-1 text-[13px] font-medium transition-colors ${
                          set.tag === tagOpt.value
                            ? tagOpt.value === 'fail'
                              ? 'bg-[#fff1f2] text-[#be123c] ring-1 ring-[#fecdd3]'
                              : tagOpt.value === 'warmup'
                                ? 'bg-[#fffbeb] text-[#b45309] ring-1 ring-[#fde68a]'
                                : 'bg-[#ecfdf5] text-[#15803d] ring-1 ring-[#15803d]/25'
                            : 'text-[#57606a] hover:text-[#18181b]'
                        }`}
                      >
                        {tagOpt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {hasImbalance && (
                    <span className="rounded-md border border-[#fde68a] bg-[#fffbeb] px-2 py-0.5 font-mono text-[13px] font-medium text-[#b45309]">
                      {set.repsLeft}L / {set.repsRight}R
                    </span>
                  )}
                  {block.sets.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onRemoveSet(block.id, set.id)}
                      className="flex h-11 w-11 items-center justify-center rounded-lg text-[#57606a] hover:bg-[#fff1f2] hover:text-[#be123c]"
                      aria-label={`Remove set ${set.setNumber}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3">
                {/* Weight Stepper */}
                <div className="flex flex-col">
                  <span className="mb-1.5 text-[13px] font-medium text-[#4b5563]">
                    Load ({weightUnitLabel})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => adjustWeight(set, -stepKg)}
                      className="app-btn flex h-11 w-11 items-center justify-center rounded-[10px] border border-[#18181b]/15 bg-white text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
                      aria-label="Decrease weight"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={MAX_WEIGHT_KG}
                      step="any"
                      inputMode="decimal"
                      value={getNumericInputValue(set.id, 'weightKg', set.weightKg)}
                      onChange={(e) =>
                        handleNumericInputChange(set.id, 'weightKg', e.target.value, true)
                      }
                      onBlur={() => handleNumericInputBlur(set.id, 'weightKg')}
                      className="h-11 w-20 rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] text-center font-mono text-base font-semibold text-[#18181b] focus:border-[#15803d] focus:bg-white focus:outline-none"
                      aria-label={`Set ${set.setNumber} weight`}
                    />
                    <button
                      type="button"
                      onClick={() => adjustWeight(set, stepKg)}
                      className="app-btn flex h-11 w-11 items-center justify-center rounded-[10px] border border-[#18181b]/15 bg-white text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
                      aria-label="Increase weight"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                  {totalSledWeight !== undefined && (
                    <span className="mt-1.5 font-mono text-[13px] font-medium text-[#15803d]">
                      = {totalSledWeight} kg total (incl. {resolvedBaseSledKg} kg sled)
                    </span>
                  )}
                  {block.loadMode === 'assisted_bw' && (
                    <span className="mt-1.5 font-mono text-[13px] text-[#57606a]">
                      BW - {set.weightKg} kg
                    </span>
                  )}
                </div>

                {/* Reps Stepper(s) */}
                {block.isUnilateral ? (
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="flex flex-col">
                      <span className="mb-1.5 text-[13px] font-medium text-[#b45309]">
                        L Reps
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => adjustReps(set, 'repsLeft', -1)}
                          className="app-btn flex h-11 w-10 items-center justify-center rounded-[10px] border border-[#18181b]/15 bg-white text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
                          aria-label="Decrease Left Reps"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={MAX_REPS}
                          inputMode="numeric"
                          value={getNumericInputValue(
                            set.id,
                            'repsLeft',
                            set.repsLeft ?? block.targetRepMax
                          )}
                          onChange={(e) =>
                            handleNumericInputChange(set.id, 'repsLeft', e.target.value, false)
                          }
                          onBlur={() => handleNumericInputBlur(set.id, 'repsLeft')}
                          className="h-11 w-14 rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] text-center font-mono text-base font-semibold text-[#18181b] focus:border-[#15803d] focus:bg-white focus:outline-none"
                          aria-label={`Set ${set.setNumber} Left Reps`}
                        />
                        <button
                          type="button"
                          onClick={() => adjustReps(set, 'repsLeft', 1)}
                          className="app-btn flex h-11 w-10 items-center justify-center rounded-[10px] border border-[#18181b]/15 bg-white text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
                          aria-label="Increase Left Reps"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-col">
                      <span className="mb-1.5 text-[13px] font-medium text-[#15803d]">
                        R Reps
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => adjustReps(set, 'repsRight', -1)}
                          className="app-btn flex h-11 w-10 items-center justify-center rounded-[10px] border border-[#18181b]/15 bg-white text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
                          aria-label="Decrease Right Reps"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={MAX_REPS}
                          inputMode="numeric"
                          value={getNumericInputValue(
                            set.id,
                            'repsRight',
                            set.repsRight ?? block.targetRepMax
                          )}
                          onChange={(e) =>
                            handleNumericInputChange(set.id, 'repsRight', e.target.value, false)
                          }
                          onBlur={() => handleNumericInputBlur(set.id, 'repsRight')}
                          className="h-11 w-14 rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] text-center font-mono text-base font-semibold text-[#18181b] focus:border-[#15803d] focus:bg-white focus:outline-none"
                          aria-label={`Set ${set.setNumber} Right Reps`}
                        />
                        <button
                          type="button"
                          onClick={() => adjustReps(set, 'repsRight', 1)}
                          className="app-btn flex h-11 w-10 items-center justify-center rounded-[10px] border border-[#18181b]/15 bg-white text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
                          aria-label="Increase Right Reps"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col">
                    <span className="mb-1.5 text-[13px] font-medium text-[#4b5563]">
                      Reps
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => adjustReps(set, 'reps', -1)}
                        className="app-btn flex h-11 w-11 items-center justify-center rounded-[10px] border border-[#18181b]/15 bg-white text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
                        aria-label="Decrease Reps"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={MAX_REPS}
                        inputMode="numeric"
                        value={getNumericInputValue(
                          set.id,
                          'reps',
                          set.reps ?? block.targetRepMax
                        )}
                        onChange={(e) =>
                          handleNumericInputChange(set.id, 'reps', e.target.value, false)
                        }
                        onBlur={() => handleNumericInputBlur(set.id, 'reps')}
                        className="h-11 w-16 rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] text-center font-mono text-base font-semibold text-[#18181b] focus:border-[#15803d] focus:bg-white focus:outline-none"
                        aria-label={`Set ${set.setNumber} Reps`}
                      />
                      <button
                        type="button"
                        onClick={() => adjustReps(set, 'reps', 1)}
                        className="app-btn flex h-11 w-11 items-center justify-center rounded-[10px] border border-[#18181b]/15 bg-white text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
                        aria-label="Increase Reps"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Complete Set Button */}
                <div className="flex flex-col items-end">
                  <span className="mb-1.5 text-[13px] font-medium text-[#4b5563]">
                    Done
                  </span>
                  <button
                    type="button"
                    onClick={() => handleToggleCompleted(set)}
                    className={`app-btn flex h-11 w-11 items-center justify-center rounded-[10px] border font-semibold ${
                      set.completed
                        ? 'border-[#15803d] bg-[#15803d] text-white'
                        : 'border-[#18181b]/15 bg-white text-[#57606a] hover:border-[#15803d] hover:text-[#15803d]'
                    }`}
                    aria-label={`Complete set ${set.setNumber}`}
                  >
                    {set.tag === 'fail' && set.completed ? (
                      <Flame className="h-5 w-5" />
                    ) : (
                      <Check className="h-5 w-5" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Card Footer */}
      <div className="flex items-center justify-between border-t border-[#18181b]/[0.08] bg-[#f7f7f5] px-4 py-2.5 sm:px-5">
        <button
          type="button"
          onClick={() => onAddSet(block.id)}
          className="app-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[#18181b]/15 bg-white px-3.5 py-2 text-[13px] font-medium text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
        >
          <Plus className="h-4 w-4 text-[#15803d]" />
          <span>Add Set</span>
        </button>

        <span className="font-mono text-[13px] text-[#57606a]">
          Rest {block.restSeconds}s
        </span>
      </div>
    </article>
  );
};
