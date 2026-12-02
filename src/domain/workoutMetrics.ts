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
