import React, { useEffect, useMemo, useState } from 'react';
import { Award, Search, TrendingUp } from 'lucide-react';
import { getAllExercisesHistoryAndPB, type ExerciseHistoryAndPB } from '../db/database';
import type { Category, Exercise, WorkoutSession } from '../types/workout';

interface AnalyticsViewProps {
  exercises: Exercise[];
  sessions?: WorkoutSession[];
}

type MetricType = 'topWeightKg' | 'estimated1RM' | 'totalVolumeKg';

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ exercises, sessions }) => {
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
    topWeightKg: 'Top weight (kg)',
    estimated1RM: 'Estimated 1RM (kg)',
    totalVolumeKg: 'Working volume (kg)',
  };

  const chartWidth = 560;
  const chartHeight = 200;
  const padX = 48;
  const padY = 28;
  const bottomY = chartHeight - padY;

  const values = points
    .map((p) => p[metric])
    .filter((v) => Number.isFinite(v));
  const minVal = values.length > 0 ? values.reduce((a, b) => Math.min(a, b), Infinity) : 0;
  const maxVal = values.length > 0 ? values.reduce((a, b) => Math.max(a, b), -Infinity) : 100;
  const span =
    maxVal - minVal === 0 ? Math.max(1, Math.abs(maxVal) * 0.2 || 10) : maxVal - minVal;

  const chartCoords = points.map((pt, idx) => {
    const x =
      points.length === 1
        ? chartWidth / 2
        : padX + (idx / (points.length - 1)) * (chartWidth - padX * 2);
    const rawVal = pt[metric];
    const val = Number.isFinite(rawVal) ? rawVal : 0;
    const normY = (val - (minVal - span * 0.1)) / (span * 1.2);
    const y = bottomY - normY * (chartHeight - padY * 2);
    return { x, y, val, date: pt.date };
  });

  const labelStep = chartCoords.length > 8 ? Math.ceil(chartCoords.length / 8) : 1;
  const polylinePoints = chartCoords.map((c) => `${c.x},${c.y}`).join(' ');
  const areaPoints =
    chartCoords.length > 1
      ? `${chartCoords[0].x},${bottomY} ${polylinePoints} ${chartCoords[chartCoords.length - 1].x},${bottomY}`
      : '';

  return (
    <div className="space-y-8 pb-28">
      <header>
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em] text-[#18181b]">
          Progress
        </h1>
        <p className="mt-1 text-[15px] text-[#4b5563]">
          Track top weight, estimated 1RM, working volume, and exercises ready for a load increase.
        </p>
      </header>

      <section className="overflow-hidden rounded-[14px] border border-[#18181b]/10 bg-white">
        <div className="flex flex-col gap-3 border-b border-[#18181b]/10 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <select
            aria-label="Select exercise for chart"
            value={selectedExercise?.id ?? ''}
            onChange={(e) => setSelectedExerciseId(e.target.value)}
            className="min-h-[44px] w-full flex-1 rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] px-3.5 py-2 text-sm font-medium text-[#18181b] focus:border-[#15803d] focus:bg-white focus:outline-none sm:max-w-sm"
          >
            {exercises.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.name} ({ex.category})
              </option>
            ))}
          </select>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-[8px] border border-[#18181b]/10 bg-[#f7f7f5] p-0.5">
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
                className={`min-h-[36px] rounded-[6px] px-3 py-1 text-[13px] font-medium transition-colors ${
                  metric === key
                    ? 'bg-[#15803d] text-white'
                    : 'text-[#4b5563] hover:text-[#18181b]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 divide-y divide-[#18181b]/[0.08] border-b border-[#18181b]/[0.08] bg-[#f7f7f5] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="px-5 py-3">
            <span className="block text-[13px] text-[#57606a]">Personal best</span>
            <span className="mt-0.5 flex items-center gap-1.5 font-mono text-sm font-semibold text-[#18181b]">
              <Award className="h-3.5 w-3.5 shrink-0 text-[#b45309]" />
              <span className="truncate">
                {selectedStats?.pbSummary ? `PB: ${selectedStats.pbSummary}` : 'None yet'}
              </span>
            </span>
          </div>
          <div className="px-5 py-3">
            <span className="block text-[13px] text-[#57606a]">Logged sessions</span>
            <span className="mt-0.5 block font-mono text-sm font-semibold text-[#18181b]">
              {points.length}
            </span>
          </div>
          <div className="px-5 py-3">
            <span className="block text-[13px] text-[#57606a]">Overload status</span>
            <span className="mt-0.5 block text-sm font-medium">
              {selectedStats?.readyToProgress ? (
                <span className="inline-flex items-center gap-1.5 text-[#15803d]">
                  <TrendingUp className="h-4 w-4" />
                  Ready to Progress
                </span>
              ) : (
                <span className="text-[#4b5563]">Building reps</span>
              )}
            </span>
          </div>
        </div>

        <div className="bg-white p-4 sm:p-5">
          <div className="mb-2 flex items-center justify-between text-[13px] text-[#4b5563]">
            <span className="font-medium text-[#18181b]">
              {selectedExercise?.name ?? 'No exercise selected'}
            </span>
            <span className="font-mono font-medium text-[#15803d]">{metricLabel[metric]}</span>
          </div>

          {chartCoords.length === 0 ? (
            <div className="flex h-44 items-center justify-center text-sm text-[#57606a]">
              No completed sessions logged for this exercise yet.
            </div>
          ) : (
            <svg
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              className="h-48 w-full overflow-visible"
              role="img"
              aria-label={`Progression chart for ${selectedExercise?.name ?? 'exercise'}`}
            >
              <defs>
                <linearGradient id="gymlog-area-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#15803d" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="#15803d" stopOpacity="0" />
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
                    stroke="rgba(24,24,27,0.10)"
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
                  stroke="#15803d"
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
                      fill="#15803d"
                      stroke="#ffffff"
                      strokeWidth="2.5"
                    />
                    {showLabel && (
                      <>
                        <text
                          x={pt.x}
                          y={pt.y - 12}
                          textAnchor="middle"
                          className="fill-[#18181b] font-mono text-[12px] font-semibold"
                        >
                          {pt.val}
                        </text>
                        <text
                          x={pt.x}
                          y={chartHeight - 6}
                          textAnchor="middle"
                          className="fill-[#57606a] font-mono text-[11px]"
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

      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#18181b]">
            Personal Best Directory
          </h2>
          <span className="font-mono text-[13px] text-[#57606a]">
            {filteredExercises.length} of {exercises.length} exercises
          </span>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#57606a]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search exercises or notes..."
              aria-label="Search exercises or notes"
              className="min-h-[44px] w-full rounded-[10px] border border-[#18181b]/15 bg-white py-2.5 pl-10 pr-4 text-base text-[#18181b] placeholder-[#57606a] focus:border-[#15803d] focus:outline-none sm:text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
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
                className={`app-btn min-h-[44px] rounded-[10px] px-3.5 py-2 text-[13px] font-medium ${
                  categoryFilter === key
                    ? 'bg-[#15803d] text-white'
                    : 'border border-[#18181b]/12 bg-white text-[#4b5563] hover:border-[#18181b]/25 hover:text-[#18181b]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {filteredExercises.map((ex) => {
            const info = pbMap[ex.id];
            const isSelected = selectedExercise?.id === ex.id;
            return (
              <button
                key={ex.id}
                type="button"
                onClick={() => setSelectedExerciseId(ex.id)}
                className={`app-card-interactive flex flex-col justify-between rounded-[14px] border p-4 text-left bg-white ${
                  isSelected
                    ? 'border-[#15803d] ring-1 ring-[#15803d]/20'
                    : 'border-[#18181b]/10'
                }`}
              >
                <div className="w-full">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[13px] capitalize text-[#57606a]">
                        {ex.category} • {ex.isUnilateral ? 'Unilateral L/R' : 'Bilateral'}
                      </span>
                      <h3 className="mt-0.5 text-[15px] font-semibold text-[#18181b]">
                        {ex.name}
                      </h3>
                    </div>

                    {info?.readyToProgress && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#15803d]/25 bg-[#ecfdf5] px-2 py-0.5 text-[13px] font-medium text-[#15803d]">
                        <TrendingUp className="h-3.5 w-3.5" />
                        Ready
                      </span>
                    )}
                  </div>

                  <div className="mt-3 border-t border-[#18181b]/[0.08] pt-2.5 font-mono text-[13px] font-medium text-[#15803d]">
                    {info?.pbSummary ? `PB: ${info.pbSummary}` : 'No logged sets yet'}
                  </div>

                  {ex.notes && (
                    <p className="mt-1.5 text-[13px] leading-relaxed text-[#4b5563]">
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
