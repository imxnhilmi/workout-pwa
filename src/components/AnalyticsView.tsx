import React, { useEffect, useMemo, useState } from 'react';
import { Award, Search, TrendingUp } from 'lucide-react';
import { getAllExercisesHistoryAndPB, type ExerciseHistoryAndPB } from '../db/database';
import { computeTotalWeightKg } from '../domain/calculations';
import {
  formatCompactVolume,
  formatWeight,
  kgToDisplay,
  type WeightUnit,
} from '../domain/units';
import type { Category, Exercise, WorkoutSession } from '../types/workout';

interface AnalyticsViewProps {
  exercises: Exercise[];
  sessions?: WorkoutSession[];
  weightUnit?: WeightUnit;
}

type MetricType = 'topWeightKg' | 'estimated1RM' | 'totalVolumeKg';

function computeSessionVolumeKg(session: WorkoutSession): number {
  let vol = 0;
  for (const block of session.blocks) {
    const workingSets = block.sets.filter((s) => s.completed && s.tag !== 'warmup');
    for (const set of workingSets) {
      const totalLoad = computeTotalWeightKg(
        set.weightKg,
        block.loadMode,
        block.baseSledKg
      );
      const reps = block.isUnilateral
        ? ((set.repsLeft ?? 0) + (set.repsRight ?? 0)) / 2
        : (set.reps ?? 0);
      vol += totalLoad * reps;
    }
  }
  return vol;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  exercises,
  sessions = [],
  weightUnit = 'kg',
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | Category | 'ready'>('all');
  const [selectedExerciseId, setSelectedExerciseId] = useState<string>(
    exercises[0]?.id ?? 'incline-db-chest-press'
  );
  const [metric, setMetric] = useState<MetricType>('topWeightKg');
  const [pbMap, setPbMap] = useState<Record<string, ExerciseHistoryAndPB>>({});

  useEffect(() => {
    let mounted = true;
    getAllExercisesHistoryAndPB(exercises)
      .then((map) => {
        if (mounted) {
          setPbMap(map);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [exercises, sessions]);

  const completedSessions = useMemo(
    () => sessions.filter((s) => s.status === 'completed'),
    [sessions]
  );

  const totalVolumeKg = useMemo(
    () => completedSessions.reduce((sum, s) => sum + computeSessionVolumeKg(s), 0),
    [completedSessions]
  );

  const readyCount = useMemo(
    () => Object.values(pbMap).filter((info) => info.readyToProgress).length,
    [pbMap]
  );

  const keyLifts = useMemo(() => {
    return exercises
      .map((ex) => {
        const info = pbMap[ex.id];
        const pts = info?.historyPoints ?? [];
        if (pts.length === 0) return null;
        const weights = pts.slice(-6).map((p) => p.topWeightKg);
        const first = weights[0];
        const last = weights[weights.length - 1];
        const deltaPct =
          weights.length >= 2 && first > 0
            ? Math.round(((last - first) / first) * 1000) / 10
            : null;
        const maxW = Math.max(...weights, 1);
        const minW = Math.min(...weights);
        const spanW = maxW - minW;
        const bars = weights.map((w) => {
          if (spanW <= 0) return 75;
          return Math.round(35 + ((w - minW) / spanW) * 65);
        });
        const suffix =
          ex.loadMode === 'plate_per_side' || ex.loadMode === 'per_side_only'
            ? '/side'
            : '';
        return {
          exercise: ex,
          info,
          latestWeightKg: info.pbWeightKg ?? last,
          suffix,
          deltaPct,
          bars,
          sessionCount: pts.length,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => {
        if (a.info.readyToProgress !== b.info.readyToProgress) {
          return a.info.readyToProgress ? -1 : 1;
        }
        return b.sessionCount - a.sessionCount;
      })
      .slice(0, 5);
  }, [exercises, pbMap]);

  const filteredExercises = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return exercises.filter((ex) => {
      if (categoryFilter === 'ready') {
        if (!pbMap[ex.id]?.readyToProgress) return false;
      } else if (categoryFilter !== 'all' && ex.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        ex.name.toLowerCase().includes(q) ||
        (ex.notes && ex.notes.toLowerCase().includes(q))
      );
    });
  }, [exercises, searchQuery, categoryFilter, pbMap]);

  const selectedExercise =
    exercises.find((e) => e.id === selectedExerciseId) ?? exercises[0];
  const selectedStats = selectedExercise ? pbMap[selectedExercise.id] : undefined;
  const points = selectedStats?.historyPoints ?? [];

  const metricLabel: Record<MetricType, string> = {
    topWeightKg: `Top weight (${weightUnit})`,
    estimated1RM: `Estimated 1RM (${weightUnit})`,
    totalVolumeKg: `Working volume (${weightUnit})`,
  };

  const chartWidth = 560;
  const chartHeight = 200;
  const padX = 48;
  const padY = 28;
  const bottomY = chartHeight - padY;

  const displayPoints = points.map((pt) => {
    const rawVal = pt[metric];
    const displayVal = Number.isFinite(rawVal) ? kgToDisplay(rawVal, weightUnit) : 0;
    return {
      date: pt.date,
      val: displayVal,
    };
  });

  const values = displayPoints.map((p) => p.val);
  const minVal = values.length > 0 ? values.reduce((a, b) => Math.min(a, b), Infinity) : 0;
  const maxVal = values.length > 0 ? values.reduce((a, b) => Math.max(a, b), -Infinity) : 100;
  const span =
    maxVal - minVal === 0 ? Math.max(1, Math.abs(maxVal) * 0.2 || 10) : maxVal - minVal;

  const chartCoords = displayPoints.map((pt, idx) => {
    const x =
      displayPoints.length === 1
        ? chartWidth / 2
        : padX + (idx / (displayPoints.length - 1)) * (chartWidth - padX * 2);
    const normY = (pt.val - (minVal - span * 0.1)) / (span * 1.2);
    const y = bottomY - normY * (chartHeight - padY * 2);
    return { x, y, val: pt.val, date: pt.date };
  });

  const labelStep = chartCoords.length > 8 ? Math.ceil(chartCoords.length / 8) : 1;
  const polylinePoints = chartCoords.map((c) => `${c.x},${c.y}`).join(' ');
  const areaPoints =
    chartCoords.length > 1
      ? `${chartCoords[0].x},${bottomY} ${polylinePoints} ${chartCoords[chartCoords.length - 1].x},${bottomY}`
      : '';

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-[22px] font-extrabold tracking-tight text-slate-900 dark:text-white">
          Progress
        </h1>
        <p className="mt-0.5 text-[13px] text-slate-500 dark:text-zinc-400">
          Volume trends, personal bests &amp; overload targets.
        </p>
      </header>

      {/* Compact 3-Col Mobile KPI Cards */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 p-3">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
            Volume
          </span>
          <span className="mt-1 block font-mono text-sm font-extrabold text-slate-900 dark:text-white tabular-nums">
            {formatCompactVolume(totalVolumeKg, weightUnit)}
          </span>
          <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
            Working sets
          </span>
        </div>

        <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 p-3">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
            Sessions
          </span>
          <span className="mt-1 block font-mono text-sm font-extrabold text-slate-900 dark:text-white tabular-nums">
            {completedSessions.length}
          </span>
          <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
            Completed
          </span>
        </div>

        <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50/70 dark:bg-emerald-500/10 p-3">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
            Ready
          </span>
          <span className="mt-1 block font-mono text-sm font-extrabold text-emerald-800 dark:text-emerald-300 tabular-nums">
            {readyCount}
          </span>
          <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
            ↗ Primed
          </span>
        </div>
      </div>

      {/* Key Lift Progression with Sparkline Bars */}
      {keyLifts.length > 0 && (
        <section className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 p-4">
          <h2 className="mb-2 text-sm font-bold text-slate-900 dark:text-white">
            Key Lift Progression
          </h2>
          <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {keyLifts.map((item) => {
              const isSelected = selectedExercise?.id === item.exercise.id;
              return (
                <button
                  key={item.exercise.id}
                  type="button"
                  onClick={() => setSelectedExerciseId(item.exercise.id)}
                  className={`w-full py-3 flex items-center justify-between gap-3 text-left transition-colors rounded-lg ${
                    isSelected ? 'bg-emerald-500/[0.05] px-2 -mx-2' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-semibold text-slate-900 dark:text-white">
                        {item.exercise.name}
                      </span>
                      {item.info.readyToProgress && (
                        <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700 dark:text-emerald-400">
                          ↗ Ready
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 font-mono text-xs">
                      <span className="font-bold text-slate-700 dark:text-zinc-300 tabular-nums">
                        {formatWeight(item.latestWeightKg, weightUnit, item.suffix)}
                      </span>
                      {item.deltaPct !== null && (
                        <span
                          className={`text-[11px] font-semibold ${
                            item.deltaPct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {item.deltaPct >= 0 ? `+${item.deltaPct}%` : `${item.deltaPct}%`}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Mini Sparkline Bars */}
                  <div className="flex h-7 shrink-0 items-end gap-1" aria-hidden="true">
                    {item.bars.map((h, i) => (
                      <div
                        key={i}
                        className={`w-1.5 rounded-full ${
                          i === item.bars.length - 1
                            ? 'bg-emerald-500'
                            : 'bg-slate-200 dark:bg-zinc-700'
                        }`}
                        style={{ height: `${Math.max(4, Math.round(h * 0.28))}px` }}
                      />
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Interactive Progression Chart */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900">
        <div className="flex flex-col gap-3 border-b border-slate-100 dark:border-white/[0.06] p-4">
          <select
            aria-label="Select exercise for chart"
            value={selectedExercise?.id ?? ''}
            onChange={(e) => setSelectedExerciseId(e.target.value)}
            className="min-h-[44px] w-full rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2 text-sm font-semibold text-slate-900 dark:text-white focus:border-emerald-500 focus:outline-none"
          >
            {exercises.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.name} ({ex.category})
              </option>
            ))}
          </select>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 dark:bg-obsidian-850 p-1">
            {(
              [
                ['topWeightKg', 'Top Weight'],
                ['estimated1RM', 'Estimated 1RM'],
                ['totalVolumeKg', 'Total Working Volume'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setMetric(key)}
                className={`min-h-[34px] flex-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                  metric === key
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 divide-x divide-slate-100 dark:divide-white/[0.06] border-b border-slate-100 dark:border-white/[0.06] bg-slate-50/70 dark:bg-obsidian-850/60">
          <div className="px-3 py-2.5">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
              Personal best
            </span>
            <span className="mt-0.5 flex items-center gap-1 font-mono text-xs font-bold text-slate-900 dark:text-white">
              <Award className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span className="truncate">
                {selectedStats?.pbSummary ? `PB: ${selectedStats.pbSummary}` : 'None yet'}
              </span>
            </span>
          </div>
          <div className="px-3 py-2.5">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
              Logged
            </span>
            <span className="mt-0.5 block font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
              {points.length} {points.length === 1 ? 'session' : 'sessions'}
            </span>
          </div>
          <div className="px-3 py-2.5">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
              Status
            </span>
            <span className="mt-0.5 block text-xs font-bold">
              {selectedStats?.readyToProgress ? (
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <TrendingUp className="h-3.5 w-3.5" />
                  Ready
                </span>
              ) : (
                <span className="text-slate-500 dark:text-zinc-400">Building</span>
              )}
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-bold text-slate-900 dark:text-white truncate pr-2">
              {selectedExercise?.name ?? 'No exercise selected'}
            </span>
            <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
              {metricLabel[metric]}
            </span>
          </div>

          {chartCoords.length === 0 ? (
            <div className="flex h-40 items-center justify-center text-xs text-slate-400 dark:text-zinc-500">
              No completed sessions logged for this exercise yet.
            </div>
          ) : (
            <svg
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              className="h-44 w-full overflow-visible"
              role="img"
              aria-label={`Progression chart for ${selectedExercise?.name ?? 'exercise'}`}
            >
              <defs>
                <linearGradient id="gymlog-area-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
                </linearGradient>
              </defs>

              {[0.15, 0.5, 0.85].map((ratio, i) => {
                const y = padY + ratio * (chartHeight - padY * 2);
                return (
                  <line
                    key={i}
                    x1={padX}
                    y1={y}
                    x2={chartWidth - padX}
                    y2={y}
                    className="stroke-slate-200 dark:stroke-white/10"
                    strokeDasharray="4 4"
                  />
                );
              })}

              {areaPoints && (
                <polygon points={areaPoints} fill="url(#gymlog-area-fill)" />
              )}

              {chartCoords.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={polylinePoints}
                />
              )}

              {chartCoords.map((pt, idx) => {
                const showLabel =
                  idx % labelStep === 0 || idx === chartCoords.length - 1;
                return (
                  <g key={idx}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r="5"
                      fill="#10b981"
                      className="stroke-white dark:stroke-obsidian-900"
                      strokeWidth="2.5"
                    />
                    {showLabel && (
                      <>
                        <text
                          x={pt.x}
                          y={pt.y - 12}
                          textAnchor="middle"
                          className="fill-slate-900 dark:fill-white font-mono text-[12px] font-semibold"
                        >
                          {pt.val}
                        </text>
                        <text
                          x={pt.x}
                          y={chartHeight - 6}
                          textAnchor="middle"
                          className="fill-slate-400 dark:fill-zinc-500 font-mono text-[11px]"
                        >
                          {pt.date.slice(5)}
                        </text>
                      </>
                    )}
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </section>

      {/* Personal Best Directory */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white">
            Personal Best Directory
          </h2>
          <span className="font-mono text-xs text-slate-400 dark:text-zinc-500 tabular-nums">
            {filteredExercises.length} of {exercises.length}
          </span>
        </div>

        <div className="space-y-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search exercises or notes..."
              aria-label="Search exercises or notes"
              className="min-h-[44px] w-full rounded-2xl border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-obsidian-900 py-2.5 pl-10 pr-4 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(
              [
                ['all', 'All'],
                ['upper', 'Upper'],
                ['lower', 'Lower'],
                ['arms', 'Arms'],
                ['ready', 'Ready to Progress'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCategoryFilter(key)}
                className={`app-btn shrink-0 min-h-[36px] rounded-full px-3.5 py-1 text-xs font-semibold transition-colors ${
                  categoryFilter === key
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'border border-slate-200/80 dark:border-white/[0.1] bg-white dark:bg-obsidian-900 text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          {filteredExercises.map((ex) => {
            const info = pbMap[ex.id];
            const isSelected = selectedExercise?.id === ex.id;
            return (
              <button
                key={ex.id}
                type="button"
                onClick={() => setSelectedExerciseId(ex.id)}
                className={`flex flex-col justify-between rounded-2xl border p-4 text-left bg-white dark:bg-obsidian-900 transition-all ${
                  isSelected
                    ? 'border-emerald-500 ring-1 ring-emerald-500/25'
                    : 'border-slate-200/80 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/20'
                }`}
              >
                <div className="w-full">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[11px] font-medium capitalize text-slate-400 dark:text-zinc-500">
                        {ex.category} · {ex.isUnilateral ? 'Unilateral L/R' : 'Bilateral'}
                      </span>
                      <h3 className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white">
                        {ex.name}
                      </h3>
                    </div>

                    {info?.readyToProgress && (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                        ↗ Ready
                      </span>
                    )}
                  </div>

                  <div className="mt-2.5 border-t border-slate-100 dark:border-white/[0.06] pt-2 font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    {info?.pbSummary ? `PB: ${info.pbSummary}` : 'No logged sets yet'}
                  </div>

                  {ex.notes && (
                    <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
                      {ex.notes}
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
