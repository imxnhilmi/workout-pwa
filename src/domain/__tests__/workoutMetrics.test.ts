import { describe, expect, it } from 'vitest';
import { INITIAL_EXERCISES } from '../../db/seedData';
import type { WorkoutSession } from '../../types/workout';
import {
  buildWorkoutCalendarMonth,
  computeMuscleRecovery,
  computeWeeklyWorkoutSummary,
  computeWeekStreak,
} from '../workoutMetrics';

function makeCompletedSession(
  id: string,
  templateId: 'upper' | 'lower' | 'arms',
  exerciseId: string,
  completedAt: string,
  workingSetCount: number,
  warmupCount = 0
): WorkoutSession {
  const sets = [
    ...Array.from({ length: warmupCount }, (_, i) => ({
      id: `${id}-w-${i}`,
      setNumber: i + 1,
      tag: 'warmup' as const,
      weightKg: 20,
      reps: 10,
      completed: true,
    })),
    ...Array.from({ length: workingSetCount }, (_, i) => ({
      id: `${id}-s-${i}`,
      setNumber: warmupCount + i + 1,
      tag: 'fail' as const,
      weightKg: 50,
      reps: 8,
      completed: true,
    })),
  ];

  return {
    id,
    templateId,
    title: `${templateId} Session`,
    startedAt: completedAt,
    completedAt,
    status: 'completed',
    blocks: [
      {
        id: `${id}-blk`,
        exerciseId,
        exerciseName: exerciseId,
        loadMode: 'standard',
        isUnilateral: false,
        targetRepMax: 8,
        restSeconds: 120,
        sets,
      },
    ],
  };
}

describe('workoutMetrics', () => {
  it('counts completed working sets and weekly sessions within the current Mon-Sun week only', () => {
    // Wednesday 2026-12-02 15:00 local
    const now = new Date(2026, 11, 2, 15, 0, 0);
    const monIso = new Date(2026, 10, 30, 10, 0, 0).toISOString(); // Mon of this week
    const wedIso = new Date(2026, 11, 2, 9, 0, 0).toISOString(); // Wed of this week
    const lastWeekIso = new Date(2026, 10, 29, 18, 0, 0).toISOString(); // Sun of previous week

    const sessions: WorkoutSession[] = [
      makeCompletedSession('s-mon', 'upper', 'incline-db-chest-press', monIso, 3, 1),
      makeCompletedSession('s-wed', 'lower', 'free-weight-45-leg-press', wedIso, 4, 0),
      makeCompletedSession('s-prev', 'arms', 'cable-hammer-curls', lastWeekIso, 5, 0),
    ];

    const summary = computeWeeklyWorkoutSummary(sessions, 4, now);
    expect(summary.sessionsThisWeek).toBe(2);
    expect(summary.weeklyTarget).toBe(4);
    expect(summary.setsLoggedThisWeek).toBe(7); // 3 + 4 working sets (excludes 1 warmup & last week)
    expect(summary.completionPct).toBe(50);
    expect(summary.dayActive).toEqual([true, false, true, false, false, false, false]);
  });

  it('returns fresh 100% recovery when no sessions are logged and computes recovery tiers from elapsed hours', () => {
    const now = new Date('2026-12-02T12:00:00.000Z');

    const emptyRecovery = computeMuscleRecovery([], INITIAL_EXERCISES, now);
    expect(emptyRecovery.every((m) => m.recoveryPct === 100 && m.status === 'ready')).toBe(true);
    expect(emptyRecovery.every((m) => m.lastTrainedLabel === 'Not trained yet')).toBe(true);

    const sessions: WorkoutSession[] = [
      // Upper trained 36h ago out of 48h -> 75% (recovering)
      makeCompletedSession(
        's-upper',
        'upper',
        'incline-db-chest-press',
        '2026-12-01T00:00:00.000Z',
        3
      ),
      // Lower trained 12h ago out of 72h -> 17% (fatigued / Resting)
      makeCompletedSession(
        's-lower',
        'lower',
        'free-weight-45-leg-press',
        '2026-12-02T00:00:00.000Z',
        3
      ),
      // Arms trained 48h ago out of 36h -> 100% (ready)
      makeCompletedSession(
        's-arms',
        'arms',
        'cable-hammer-curls',
        '2026-11-30T12:00:00.000Z',
        3
      ),
    ];

    const recovery = computeMuscleRecovery(sessions, INITIAL_EXERCISES, now);
    const upper = recovery.find((m) => m.category === 'upper')!;
    const lower = recovery.find((m) => m.category === 'lower')!;
    const arms = recovery.find((m) => m.category === 'arms')!;

    expect(upper.recoveryPct).toBe(75);
    expect(upper.status).toBe('recovering');
    expect(upper.lastTrainedLabel).toBe('1d ago');

    expect(lower.recoveryPct).toBe(17);
    expect(lower.status).toBe('fatigued');
    expect(lower.statusLabel).toBe('Resting');
    expect(lower.lastTrainedLabel).toBe('12h ago');

    expect(arms.recoveryPct).toBe(100);
    expect(arms.status).toBe('ready');
    expect(arms.statusLabel).toBe('Ready');
  });

  it('builds a Monday-first calendar month with marked workout dates and counts', () => {
    const now = new Date(2026, 11, 2, 12, 0, 0); // Wed Dec 2, 2026
    const dec1 = new Date(2026, 11, 1, 9, 0, 0).toISOString();
    const dec2a = new Date(2026, 11, 2, 8, 0, 0).toISOString();
    const dec2b = new Date(2026, 11, 2, 18, 0, 0).toISOString();
    const nov30 = new Date(2026, 10, 30, 10, 0, 0).toISOString();

    const sessions: WorkoutSession[] = [
      makeCompletedSession('s-dec1', 'upper', 'incline-db-chest-press', dec1, 3),
      makeCompletedSession('s-dec2a', 'lower', 'free-weight-45-leg-press', dec2a, 3),
      makeCompletedSession('s-dec2b', 'arms', 'cable-hammer-curls', dec2b, 2),
      makeCompletedSession('s-nov30', 'upper', 'incline-db-chest-press', nov30, 3),
    ];

    const dec = buildWorkoutCalendarMonth(sessions, 2026, 11, now);
    expect(dec.monthLabel).toBe('December 2026');
    // Dec 1, 2026 is a Tuesday -> 1 leading empty cell (Monday)
    expect(dec.leadingEmptyCells).toBe(1);
    expect(dec.days).toHaveLength(31);
    expect(dec.markedDaysCount).toBe(2);
    expect(dec.totalSessionsInMonth).toBe(3);

    expect(dec.days[0].sessions).toHaveLength(1); // Dec 1
    expect(dec.days[1].sessions).toHaveLength(2); // Dec 2
    expect(dec.days[1].isToday).toBe(true);
    expect(dec.days[2].sessions).toHaveLength(0); // Dec 3
  });

  it('computes consecutive week streaks and preserves streak until the current week ends', () => {
    const now = new Date(2026, 11, 2, 12, 0, 0); // Wed Dec 2, 2026 (week of Nov 30)

    expect(computeWeekStreak([], now)).toEqual({
      currentWeeks: 0,
      bestWeeks: 0,
      trainedThisWeek: false,
    });

    // Trained last week (Nov 28), week before (Nov 18), and 3 weeks ago (Nov 10) -> 3w streak alive!
    // Plus an older isolated 4-week run in Oct (Oct 2, Oct 10, Oct 17, Oct 24 -> wait Oct 26 is same week as Oct 28 -> 4w!)
    const sessions: WorkoutSession[] = [
      makeCompletedSession('s-nov28', 'upper', 'incline-db-chest-press', new Date(2026, 10, 28, 9, 0).toISOString(), 3),
      makeCompletedSession('s-nov18', 'upper', 'incline-db-chest-press', new Date(2026, 10, 18, 9, 0).toISOString(), 3),
      makeCompletedSession('s-nov10', 'lower', 'free-weight-45-leg-press', new Date(2026, 10, 10, 9, 0).toISOString(), 3),
    ];

    const aliveStreak = computeWeekStreak(sessions, now);
    expect(aliveStreak.currentWeeks).toBe(3);
    expect(aliveStreak.bestWeeks).toBe(3);
    expect(aliveStreak.trainedThisWeek).toBe(false);

    // Adding a workout this week extends the streak to 4w
    const withThisWeek = [
      ...sessions,
      makeCompletedSession('s-dec2', 'arms', 'cable-hammer-curls', new Date(2026, 11, 2, 9, 0).toISOString(), 3),
    ];
    const activeStreak = computeWeekStreak(withThisWeek, now);
    expect(activeStreak.currentWeeks).toBe(4);
    expect(activeStreak.bestWeeks).toBe(4);
    expect(activeStreak.trainedThisWeek).toBe(true);

    // If a week was missed (only older sessions from Oct), current streak is 0 while bestWeeks is retained
    const olderOnly: WorkoutSession[] = [
      makeCompletedSession('s-oct02', 'arms', 'cable-hammer-curls', new Date(2026, 9, 2, 9, 0).toISOString(), 3),
      makeCompletedSession('s-oct10', 'lower', 'free-weight-45-leg-press', new Date(2026, 9, 10, 9, 0).toISOString(), 3),
    ];
    const brokenStreak = computeWeekStreak(olderOnly, now);
    expect(brokenStreak.currentWeeks).toBe(0);
    expect(brokenStreak.bestWeeks).toBe(2);
    expect(brokenStreak.trainedThisWeek).toBe(false);
  });
});
