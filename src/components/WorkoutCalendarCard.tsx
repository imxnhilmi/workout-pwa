import React, { useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { buildWorkoutCalendarMonth } from '../domain/workoutMetrics';
import type { WorkoutSession } from '../types/workout';

const DAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

interface WorkoutCalendarCardProps {
  sessions: WorkoutSession[];
}

export const WorkoutCalendarCard: React.FC<WorkoutCalendarCardProps> = ({ sessions }) => {
  const [calendarCursor, setCalendarCursor] = useState<{ year: number; monthIndex: number }>(() => {
    const today = new Date();
    return { year: today.getFullYear(), monthIndex: today.getMonth() };
  });
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);

  const calendarMonth = useMemo(
    () => buildWorkoutCalendarMonth(sessions, calendarCursor.year, calendarCursor.monthIndex),
    [sessions, calendarCursor.year, calendarCursor.monthIndex]
  );

  const selectedCalendarDay = useMemo(
    () =>
      selectedDateKey
        ? calendarMonth.days.find((d) => d.dateKey === selectedDateKey && d.sessions.length > 0) ??
          null
        : null,
    [calendarMonth.days, selectedDateKey]
  );

  const handleShiftMonth = (delta: number) => {
    setCalendarCursor((prev) => {
      const shifted = new Date(prev.year, prev.monthIndex + delta, 1);
      return { year: shifted.getFullYear(), monthIndex: shifted.getMonth() };
    });
    setSelectedDateKey(null);
  };

  const handleJumpToday = () => {
    const today = new Date();
    setCalendarCursor({ year: today.getFullYear(), monthIndex: today.getMonth() });
    setSelectedDateKey(null);
  };

  const todayDate = new Date();
  const isCurrentCalendarMonth =
    calendarMonth.year === todayDate.getFullYear() &&
    calendarMonth.monthIndex === todayDate.getMonth();

  return (
    <section
      aria-label="Workout Calendar"
      className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarDays className="h-4 w-4 shrink-0 text-slate-400 dark:text-zinc-500" strokeWidth={1.75} />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Workout calendar
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {calendarMonth.monthLabel} ·{' '}
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {calendarMonth.markedDaysCount}{' '}
                {calendarMonth.markedDaysCount === 1 ? 'day' : 'days'}
              </span>
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!isCurrentCalendarMonth && (
            <button
              type="button"
              onClick={handleJumpToday}
              className="min-h-8 rounded-lg px-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10"
            >
              Today
            </button>
          )}
          <button
            type="button"
            onClick={() => handleShiftMonth(-1)}
            aria-label="Previous month"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300 hover:bg-slate-200/80 dark:hover:bg-obsidian-800"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => handleShiftMonth(1)}
            aria-label="Next month"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300 hover:bg-slate-200/80 dark:hover:bg-obsidian-800"
          >
            <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Day-of-week labels (Mon-Sun) */}
      <div className="mb-1.5 grid grid-cols-7 gap-1 text-center">
        {DAY_LABELS.map((label, idx) => (
          <span
            key={idx}
            className="text-[10px] font-mono font-semibold text-slate-400 dark:text-zinc-500"
          >
            {label}
          </span>
        ))}
      </div>

      {/* Month date grid */}
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: calendarMonth.leadingEmptyCells }, (_, idx) => (
          <div key={`empty-${idx}`} aria-hidden="true" className="h-9" />
        ))}

        {calendarMonth.days.map((day) => {
          const hasWorkout = day.sessions.length > 0;
          const isSelected = selectedDateKey === day.dateKey && hasWorkout;

          if (hasWorkout) {
            return (
              <button
                key={day.dateKey}
                type="button"
                onClick={() =>
                  setSelectedDateKey((prev) => (prev === day.dateKey ? null : day.dateKey))
                }
                aria-pressed={isSelected}
                aria-label={`${calendarMonth.monthLabel} ${day.day}, ${day.sessions.length} ${
                  day.sessions.length === 1 ? 'workout' : 'workouts'
                } logged`}
                className={`relative flex h-9 flex-col items-center justify-center rounded-xl font-mono text-xs font-semibold tabular-nums transition-[background-color,transform] active:scale-95 ${
                  isSelected
                    ? 'bg-emerald-600 text-white ring-2 ring-emerald-500/40 ring-offset-1 dark:ring-offset-obsidian-900'
                    : 'bg-emerald-500 text-white shadow-sm hover:bg-emerald-600'
                }`}
              >
                <span>{day.day}</span>
                {day.sessions.length > 1 && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-1 h-1 w-1 rounded-full bg-white/90"
                  />
                )}
              </button>
            );
          }

          return (
            <div
              key={day.dateKey}
              className={`flex h-9 items-center justify-center rounded-xl font-mono text-xs tabular-nums ${
                day.isToday
                  ? 'border border-emerald-500/60 bg-emerald-50/60 dark:bg-emerald-500/10 font-bold text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-zinc-500'
              }`}
            >
              {day.day}
            </div>
          );
        })}
      </div>

      {/* Selected date workout details */}
      {selectedCalendarDay && (
        <div className="mt-3 space-y-1.5 rounded-xl border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50/60 dark:bg-emerald-500/10 p-3">
          <div className="flex items-center justify-between text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
            <span>{selectedCalendarDay.dateKey}</span>
            <span className="font-mono">
              {selectedCalendarDay.sessions.length}{' '}
              {selectedCalendarDay.sessions.length === 1 ? 'session' : 'sessions'}
            </span>
          </div>
          {selectedCalendarDay.sessions.map((sess) => {
            const setCount = sess.blocks.reduce(
              (acc, b) => acc + b.sets.filter((s) => s.completed && s.tag !== 'warmup').length,
              0
            );
            return (
              <div
                key={sess.id}
                className="flex items-center justify-between gap-2 text-xs text-slate-800 dark:text-zinc-200"
              >
                <span className="truncate font-semibold">{sess.title}</span>
                <span className="shrink-0 font-mono text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                  {setCount} sets
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Legend */}
      <div className="mt-3 flex items-center justify-between border-t border-slate-100 dark:border-white/[0.06] pt-2.5 text-[11px] text-slate-400 dark:text-zinc-500">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            Workout logged
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border border-emerald-500/70" />
            Today
          </span>
        </div>
        <span>Tap a marked day</span>
      </div>
    </section>
  );
};
