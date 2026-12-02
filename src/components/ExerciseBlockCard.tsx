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
} from 'lucide-react';
import { getExerciseHistoryAndPB, type ExerciseHistoryAndPB } from '../db/database';
import { MAX_REPS, MAX_WEIGHT_KG } from '../domain/backupValidation';
import { computeTotalWeightKg, isReadyToProgress } from '../domain/calculations';
import { formatPbSummary } from '../domain/textExport';
import {
  displayToKg,
  formatWeight,
  kgToDisplay,
  type WeightUnit,
} from '../domain/units';
import type { SetTag, WorkoutExerciseBlock, WorkoutSetLog } from '../types/workout';

interface ExerciseBlockCardProps {
  block: WorkoutExerciseBlock;
  weightUnit?: WeightUnit;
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

const INCREMENT_STEPS_KG = [0.5, 1.25, 2.25, 2.5, 5];
const INCREMENT_STEPS_LB = [1, 2.5, 5, 10];

function resolveDefaultStep(unit: WeightUnit, defaultIncrementKg: number): number {
  if (unit === 'lb') {
    const approxLb = kgToDisplay(defaultIncrementKg, 'lb');
    return INCREMENT_STEPS_LB.reduce((closest, candidate) =>
      Math.abs(candidate - approxLb) < Math.abs(closest - approxLb) ? candidate : closest
    );
  }
  return INCREMENT_STEPS_KG.includes(defaultIncrementKg) ? defaultIncrementKg : 2.5;
}

const SET_TAG_OPTIONS: Array<{ value: SetTag; label: string }> = [
  { value: 'warmup', label: 'W' },
  { value: 'rir2', label: 'RIR 2' },
  { value: 'rir1', label: 'RIR 1' },
  { value: 'fail', label: 'Fail' },
  { value: 'dropset', label: 'Drop' },
];

export const ExerciseBlockCard: React.FC<ExerciseBlockCardProps> = ({
  block,
  weightUnit = 'kg',
  defaultIncrementKg = 2.5,
  historyInfo: externalHistoryInfo,
  onOpenSwap,
  onToggleUnilateral,
  onUpdateSet,
  onAddSet,
  onRemoveSet,
}) => {
  const incrementSteps = weightUnit === 'lb' ? INCREMENT_STEPS_LB : INCREMENT_STEPS_KG;
  const [stepAmount, setStepAmount] = useState<number>(() =>
    resolveDefaultStep(weightUnit, defaultIncrementKg)
  );
  const [fetchedHistoryInfo, setFetchedHistoryInfo] = useState<ExerciseHistoryAndPB | null>(
    null
  );
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});

  useEffect(() => {
    setStepAmount(resolveDefaultStep(weightUnit, defaultIncrementKg));
    setDraftValues({});
  }, [block.exerciseId, defaultIncrementKg, weightUnit]);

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
    if (field === 'weightKg') {
      const asKg = displayToKg(Math.max(0, parsed), weightUnit);
      const clampedKg = Math.min(MAX_WEIGHT_KG, Math.max(0, asKg));
      onUpdateSet(block.id, setId, { weightKg: clampedKg });
      return;
    }
    const clampedReps = Math.min(MAX_REPS, Math.max(0, Math.trunc(parsed)));
    onUpdateSet(block.id, setId, { [field]: clampedReps });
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

  const adjustWeight = (set: WorkoutSetLog, deltaInDisplayUnit: number) => {
    clearDraftField(set.id, 'weightKg');
    const nextWeight =
      weightUnit === 'lb'
        ? Math.min(
            MAX_WEIGHT_KG,
            Math.max(0, displayToKg(Math.max(0, kgToDisplay(set.weightKg, 'lb') + deltaInDisplayUnit), 'lb'))
          )
        : Math.min(
            MAX_WEIGHT_KG,
            Math.max(0, Math.round((set.weightKg + deltaInDisplayUnit) * 100) / 100)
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

  const unitSuffix =
    block.loadMode === 'plate_per_side' || block.loadMode === 'per_side_only'
      ? `${weightUnit}/side`
      : block.loadMode === 'assisted_bw'
        ? `${weightUnit} assist`
        : weightUnit;

  const resolvedBaseSledKg = block.baseSledKg ?? 0;
  const formattedPbSummary = historyInfo?.pbBlock
    ? formatPbSummary(historyInfo.pbBlock, weightUnit)
    : historyInfo?.pbSummary;

  return (
    <article className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 shadow-sm">
      {/* Card Header */}
      <div className="p-3.5 sm:p-4 border-b border-slate-100 dark:border-white/[0.06] space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="text-[15px] font-extrabold tracking-tight text-slate-900 dark:text-white">
                {block.exerciseName}
              </h2>
              {showReadyBadge && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 text-[10px] font-bold">
                  ↗ Ready to Progress
                </span>
              )}
              {block.isUnilateral && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200/70 dark:border-amber-500/30 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                  Start L
                </span>
              )}
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
              {formattedPbSummary ? (
                <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-700 dark:text-zinc-200">
                  <Award className="h-3 w-3 text-amber-500" />
                  <span>PB: {formattedPbSummary}</span>
                </span>
              ) : (
                <span>No prior PB</span>
              )}
              <span>·</span>
              <span>Target {block.targetRepMax} reps</span>
              {block.notes && (
                <>
                  <span>·</span>
                  <span>{block.notes}</span>
                </>
              )}
            </div>
          </div>

          <span className="font-mono text-[10px] uppercase font-bold text-slate-400 dark:text-zinc-500 shrink-0 pt-0.5">
            {unitSuffix}
          </span>
        </div>

        {/* Action Row: Unilateral L/R & Swap */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={block.isUnilateral}
            onClick={() => onToggleUnilateral(block.id, !block.isUnilateral)}
            className={`app-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
              block.isUnilateral
                ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-obsidian-850 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-obsidian-800'
            }`}
          >
            <SplitSquareHorizontal className="h-3.5 w-3.5" />
            <span>Unilateral L/R</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenSwap(block)}
            className="app-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-obsidian-850 hover:bg-slate-100 dark:hover:bg-obsidian-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-200"
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Swap</span>
          </button>
        </div>
      </div>

      {/* Micro-Increment Step Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-obsidian-850/60 border-b border-slate-100 dark:border-white/[0.06] px-3.5 py-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <span className="text-[11px] font-semibold text-slate-400 dark:text-zinc-500">Step</span>
          <div className="inline-flex items-center gap-0.5 rounded-lg bg-slate-200/60 dark:bg-obsidian-900 p-0.5">
            {incrementSteps.map((inc) => (
              <button
                key={inc}
                type="button"
                onClick={() => setStepAmount(inc)}
                className={`min-h-[30px] rounded-md px-2 py-0.5 font-mono text-[11px] font-bold transition-all ${
                  stepAmount === inc
                    ? 'bg-white dark:bg-emerald-500 text-slate-900 dark:text-obsidian-950 shadow-sm'
                    : 'text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {inc}
                {weightUnit}
              </button>
            ))}
          </div>
        </div>

        {block.loadMode === 'plate_per_side' && (
          <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
            +{formatWeight(resolvedBaseSledKg, weightUnit)} sled
          </span>
        )}
        {block.loadMode === 'assisted_bw' && (
          <span className="text-[11px] text-slate-500 dark:text-zinc-400">
            Lower assist = heavier
          </span>
        )}
      </div>

      {/* Set Rows */}
      <div className="p-3 space-y-2">
        {block.sets.map((set) => {
          const totalSledWeightKg =
            block.loadMode === 'plate_per_side'
              ? computeTotalWeightKg(set.weightKg, 'plate_per_side', resolvedBaseSledKg)
              : undefined;

          const hasImbalance =
            block.isUnilateral &&
            set.repsLeft !== undefined &&
            set.repsRight !== undefined &&
            set.repsLeft !== set.repsRight;

          const displayWeight = kgToDisplay(set.weightKg, weightUnit);

          return (
            <div
              key={set.id}
              className={`rounded-xl p-2.5 transition-colors space-y-2.5 ${
                set.completed
                  ? 'bg-emerald-500/10 ring-1 ring-emerald-500/25'
                  : 'bg-slate-50 dark:bg-obsidian-850'
              }`}
            >
              {/* Top Mini Bar: Set #, Effort Tags, Imbalance/Remove */}
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-white dark:bg-obsidian-900 border border-slate-200/80 dark:border-white/10 font-mono text-[11px] font-bold text-slate-600 dark:text-zinc-300">
                    {set.setNumber}
                  </span>

                  <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg bg-white dark:bg-obsidian-900 border border-slate-200/80 dark:border-white/[0.08] p-0.5">
                    {SET_TAG_OPTIONS.map((tagOpt) => (
                      <button
                        key={tagOpt.value}
                        type="button"
                        onClick={() => onUpdateSet(block.id, set.id, { tag: tagOpt.value })}
                        className={`min-h-[28px] rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                          set.tag === tagOpt.value
                            ? tagOpt.value === 'fail'
                              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                              : tagOpt.value === 'warmup'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'text-slate-400 dark:text-zinc-500 hover:text-slate-800 dark:hover:text-zinc-200'
                        }`}
                      >
                        {tagOpt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {hasImbalance && (
                    <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-700 dark:text-amber-300">
                      {set.repsLeft}L/{set.repsRight}R
                    </span>
                  )}
                  {block.sets.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onRemoveSet(block.id, set.id)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 hover:text-rose-600"
                      aria-label={`Remove set ${set.setNumber}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Controls: Weight, Reps (Bilateral or L/R), Complete */}
              <div className="flex flex-wrap items-end justify-between gap-2">
                {/* Weight */}
                <div className="flex flex-col">
                  <span className="mb-1 text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                    Load ({unitSuffix})
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => adjustWeight(set, -stepAmount)}
                      className="app-btn flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200"
                      aria-label="Decrease weight"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={MAX_WEIGHT_KG * 2.5}
                      step="any"
                      inputMode="decimal"
                      value={getNumericInputValue(set.id, 'weightKg', displayWeight)}
                      onChange={(e) =>
                        handleNumericInputChange(set.id, 'weightKg', e.target.value, true)
                      }
                      onBlur={() => handleNumericInputBlur(set.id, 'weightKg')}
                      className="h-10 w-16 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-center font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                      aria-label={`Set ${set.setNumber} weight`}
                    />
                    <button
                      type="button"
                      onClick={() => adjustWeight(set, stepAmount)}
                      className="app-btn flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200"
                      aria-label="Increase weight"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Reps */}
                {block.isUnilateral ? (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="flex flex-col">
                      <span className="mb-1 text-[10px] font-mono font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                        L Reps
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => adjustReps(set, 'repsLeft', -1)}
                          className="app-btn flex h-10 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200"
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
                          className="h-10 w-12 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-center font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                          aria-label={`Set ${set.setNumber} Left Reps`}
                        />
                        <button
                          type="button"
                          onClick={() => adjustReps(set, 'repsLeft', 1)}
                          className="app-btn flex h-10 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200"
                          aria-label="Increase Left Reps"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-col">
                      <span className="mb-1 text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                        R Reps
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => adjustReps(set, 'repsRight', -1)}
                          className="app-btn flex h-10 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200"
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
                          className="h-10 w-12 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-center font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                          aria-label={`Set ${set.setNumber} Right Reps`}
                        />
                        <button
                          type="button"
                          onClick={() => adjustReps(set, 'repsRight', 1)}
                          className="app-btn flex h-10 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200"
                          aria-label="Increase Right Reps"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col">
                    <span className="mb-1 text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                      Reps
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => adjustReps(set, 'reps', -1)}
                        className="app-btn flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200"
                        aria-label="Decrease Reps"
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
                          'reps',
                          set.reps ?? block.targetRepMax
                        )}
                        onChange={(e) =>
                          handleNumericInputChange(set.id, 'reps', e.target.value, false)
                        }
                        onBlur={() => handleNumericInputBlur(set.id, 'reps')}
                        className="h-10 w-14 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-center font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                        aria-label={`Set ${set.setNumber} Reps`}
                      />
                      <button
                        type="button"
                        onClick={() => adjustReps(set, 'reps', 1)}
                        className="app-btn flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200"
                        aria-label="Increase Reps"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Complete Set Button */}
                <button
                  type="button"
                  onClick={() => handleToggleCompleted(set)}
                  className={`app-btn flex h-10 w-10 items-center justify-center rounded-lg transition-all ${
                    set.completed
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-white/10 text-slate-400 hover:border-emerald-500 hover:text-emerald-600'
                  }`}
                  aria-label={`Complete set ${set.setNumber}`}
                >
                  {set.tag === 'fail' && set.completed ? (
                    <Flame className="h-4 w-4" />
                  ) : (
                    <Check className="h-4 w-4" strokeWidth={2.6} />
                  )}
                </button>
              </div>

              {totalSledWeightKg !== undefined && (
                <div className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                  = {formatWeight(totalSledWeightKg, weightUnit)} total (incl.{' '}
                  {formatWeight(resolvedBaseSledKg, weightUnit)} sled)
                </div>
              )}
              {block.loadMode === 'assisted_bw' && (
                <div className="font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                  BW - {formatWeight(set.weightKg, weightUnit)}
                </div>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => onAddSet(block.id)}
          className="mt-1 w-full min-h-[38px] rounded-xl text-xs font-semibold text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors flex items-center justify-center gap-1"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add Set</span>
        </button>
      </div>
    </article>
  );
};
