import React from 'react';
import { Activity, CalendarCheck, Layers } from 'lucide-react';
import type { MuscleRecoveryItem, WeeklyWorkoutSummary } from '../domain/workoutMetrics';

interface WeeklyOverviewCardsProps {
  weeklySummary: WeeklyWorkoutSummary;
  muscleRecovery: MuscleRecoveryItem[];
}

export const WeeklyOverviewCards: React.FC<WeeklyOverviewCardsProps> = ({
  weeklySummary,
  muscleRecovery,
}) => {
  return (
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
  );
};
