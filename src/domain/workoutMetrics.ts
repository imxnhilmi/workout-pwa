import type { Category, Exercise, WorkoutSession } from '../types/workout';

export interface WeeklyWorkoutSummary {
  setsLoggedThisWeek: number;
  sessionsThisWeek: number;
  weeklyTarget: number;
  completionPct: number;
  dayActive: boolean[]; // Mon..Sun
}

export type RecoveryStatus = 'ready' | 'recovering' | 'fatigued';

export interface MuscleRecoveryItem {
  category: Category;
  label: string;
  recoveryPct: number;
  status: RecoveryStatus;
  statusLabel: string;
  lastTrainedLabel: string;
  hoursSinceLastTrained: number | null;
}

const RECOVERY_CONFIG: Array<{
  category: Category;
  label: string;
  fullRecoveryHours: number;
}> = [
  { category: 'upper', label: 'Upper', fullRecoveryHours: 48 },
  { category: 'lower', label: 'Lower', fullRecoveryHours: 72 },
  { category: 'arms', label: 'Arms', fullRecoveryHours: 36 },
];

export function getCurrentWeekBounds(now: Date = new Date()): {
  mondayStart: Date;
  nextMondayStart: Date;
} {
  const dayOfWeek = now.getDay(); // 0=Sun..6=Sat
  const offsetToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const mondayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - offsetToMonday,
    0,
    0,
    0,
    0
  );
  const nextMondayStart = new Date(mondayStart);
  nextMondayStart.setDate(mondayStart.getDate() + 7);
  return { mondayStart, nextMondayStart };
}

export function computeWeeklyWorkoutSummary(
  sessions: WorkoutSession[],
  weeklyTarget = 4,
  now: Date = new Date()
): WeeklyWorkoutSummary {
  const { mondayStart, nextMondayStart } = getCurrentWeekBounds(now);
  const dayActive = [false, false, false, false, false, false, false];

  let sessionsThisWeek = 0;
  let setsLoggedThisWeek = 0;

  for (const session of sessions) {
    const iso = session.completedAt ?? session.startedAt;
    if (!iso) continue;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) continue;
    if (d < mondayStart || d >= nextMondayStart) continue;

    if (session.status === 'completed') {
      sessionsThisWeek += 1;
      const dayIdx = d.getDay() === 0 ? 6 : d.getDay() - 1;
      dayActive[dayIdx] = true;
    }

    for (const block of session.blocks) {
      for (const set of block.sets) {
        if (set.completed && set.tag !== 'warmup') {
          setsLoggedThisWeek += 1;
        }
      }
    }
  }

  const completionPct =
    weeklyTarget > 0
      ? Math.min(100, Math.round((sessionsThisWeek / weeklyTarget) * 100))
      : 0;

  return {
    setsLoggedThisWeek,
    sessionsThisWeek,
    weeklyTarget,
    completionPct,
    dayActive,
  };
}

function formatHoursElapsed(hours: number): string {
  if (hours < 1) return 'Just now';
  if (hours < 24) return `${Math.floor(hours)}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function computeMuscleRecovery(
  sessions: WorkoutSession[],
  exercises: Exercise[],
  now: Date = new Date()
): MuscleRecoveryItem[] {
  const categoryByExerciseId = new Map<string, Category>(
    exercises.map((ex) => [ex.id, ex.category])
  );
  const lastTrainedMs: Partial<Record<Category, number>> = {};

  for (const session of sessions) {
    if (session.status !== 'completed') continue;
    const iso = session.completedAt ?? session.startedAt;
    if (!iso) continue;
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts)) continue;

    const touchedCategories = new Set<Category>();

    for (const block of session.blocks) {
      const hasWorkingSet = block.sets.some((s) => s.completed && s.tag !== 'warmup');
      if (!hasWorkingSet) continue;
      const cat = categoryByExerciseId.get(block.exerciseId);
      if (cat) {
        touchedCategories.add(cat);
      }
    }

    if (
      touchedCategories.size === 0 &&
      (session.templateId === 'upper' ||
        session.templateId === 'lower' ||
        session.templateId === 'arms')
    ) {
      touchedCategories.add(session.templateId);
    }

    for (const cat of touchedCategories) {
      const prev = lastTrainedMs[cat];
      if (prev === undefined || ts > prev) {
        lastTrainedMs[cat] = ts;
      }
    }
  }

  const nowMs = now.getTime();

  return RECOVERY_CONFIG.map(({ category, label, fullRecoveryHours }) => {
    const lastMs = lastTrainedMs[category];
    if (lastMs === undefined) {
      return {
        category,
        label,
        recoveryPct: 100,
        status: 'ready',
        statusLabel: 'Fresh',
        lastTrainedLabel: 'Not trained yet',
        hoursSinceLastTrained: null,
      };
    }

    const hoursAgo = Math.max(0, (nowMs - lastMs) / 3600000);
    const recoveryPct = Math.min(
      100,
      Math.max(5, Math.round((hoursAgo / fullRecoveryHours) * 100))
    );

    let status: RecoveryStatus;
    let statusLabel: string;
    if (recoveryPct >= 90) {
      status = 'ready';
      statusLabel = 'Ready';
    } else if (recoveryPct >= 55) {
      status = 'recovering';
      statusLabel = 'Recovering';
    } else {
      status = 'fatigued';
      statusLabel = 'Resting';
    }

    return {
      category,
      label,
      recoveryPct,
      status,
      statusLabel,
      lastTrainedLabel: formatHoursElapsed(hoursAgo),
      hoursSinceLastTrained: hoursAgo,
    };
  });
}

export interface WorkoutCalendarDay {
  dateKey: string;
  day: number;
  isToday: boolean;
  sessions: WorkoutSession[];
}

export interface WorkoutCalendarMonth {
  year: number;
  monthIndex: number; // 0..11
  monthLabel: string;
  leadingEmptyCells: number; // Monday-first offset (0..6)
  days: WorkoutCalendarDay[];
  markedDaysCount: number;
  totalSessionsInMonth: number;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatIsoAsLocalDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return iso.slice(0, 10);
  }
  return toLocalDateKey(d);
}

export interface WeekStreakSummary {
  currentWeeks: number;
  bestWeeks: number;
  trainedThisWeek: boolean;
}

const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000;

function toLocalMondayWeekIndex(date: Date): number {
  const dayOfWeek = date.getDay(); // 0=Sun..6=Sat
  const offsetToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const monday = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() - offsetToMonday
  );
  // Use Date.UTC on local Y/M/D so DST transitions never shift week boundaries
  const utcMondayMs = Date.UTC(
    monday.getFullYear(),
    monday.getMonth(),
    monday.getDate()
  );
  return Math.floor(utcMondayMs / MS_PER_WEEK);
}

export function computeWeekStreak(
  sessions: WorkoutSession[],
  now: Date = new Date()
): WeekStreakSummary {
  const activeWeekIndices = new Set<number>();

  for (const session of sessions) {
    if (session.status !== 'completed') continue;
    const iso = session.completedAt ?? session.startedAt;
    if (!iso) continue;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) continue;
    activeWeekIndices.add(toLocalMondayWeekIndex(d));
  }

  if (activeWeekIndices.size === 0) {
    return { currentWeeks: 0, bestWeeks: 0, trainedThisWeek: false };
  }

  const currentWeekIndex = toLocalMondayWeekIndex(now);
  const trainedThisWeek = activeWeekIndices.has(currentWeekIndex);

  let currentWeeks = 0;
  let cursor = trainedThisWeek
    ? currentWeekIndex
    : activeWeekIndices.has(currentWeekIndex - 1)
      ? currentWeekIndex - 1
      : null;

  while (cursor !== null && activeWeekIndices.has(cursor)) {
    currentWeeks += 1;
    cursor -= 1;
  }

  const sortedWeeks = [...activeWeekIndices].sort((a, b) => a - b);
  let bestWeeks = 1;
  let running = 1;
  for (let i = 1; i < sortedWeeks.length; i++) {
    if (sortedWeeks[i] === sortedWeeks[i - 1] + 1) {
      running += 1;
      if (running > bestWeeks) bestWeeks = running;
    } else {
      running = 1;
    }
  }

  return { currentWeeks, bestWeeks, trainedThisWeek };
}

export function buildWorkoutCalendarMonth(
  sessions: WorkoutSession[],
  year: number,
  monthIndex: number,
  now: Date = new Date()
): WorkoutCalendarMonth {
  const normalized = new Date(year, monthIndex, 1);
  const resolvedYear = normalized.getFullYear();
  const resolvedMonth = normalized.getMonth();
  const daysInMonth = new Date(resolvedYear, resolvedMonth + 1, 0).getDate();
  const firstDayOfWeek = normalized.getDay(); // 0=Sun..6=Sat
  const leadingEmptyCells = firstDayOfWeek === 0 ? 6 : firstDayOfWeek - 1;
  const todayKey = toLocalDateKey(now);

  const byDate = new Map<string, WorkoutSession[]>();
  for (const session of sessions) {
    if (session.status !== 'completed') continue;
    const iso = session.completedAt ?? session.startedAt;
    if (!iso) continue;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) continue;
    if (d.getFullYear() !== resolvedYear || d.getMonth() !== resolvedMonth) continue;
    const key = toLocalDateKey(d);
    const list = byDate.get(key) ?? [];
    list.push(session);
    byDate.set(key, list);
  }

  let markedDaysCount = 0;
  let totalSessionsInMonth = 0;
  const days: WorkoutCalendarDay[] = [];

  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = `${resolvedYear}-${String(resolvedMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const daySessions = byDate.get(dateKey) ?? [];
    if (daySessions.length > 0) {
      markedDaysCount += 1;
      totalSessionsInMonth += daySessions.length;
    }
    days.push({
      dateKey,
      day,
      isToday: dateKey === todayKey,
      sessions: daySessions,
    });
  }

  return {
    year: resolvedYear,
    monthIndex: resolvedMonth,
    monthLabel: `${MONTH_NAMES[resolvedMonth]} ${resolvedYear}`,
    leadingEmptyCells,
    days,
    markedDaysCount,
    totalSessionsInMonth,
  };
}
