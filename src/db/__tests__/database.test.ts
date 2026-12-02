import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addExerciseBlockToSession,
  addSetToBlock,
  completeWorkoutSession,
  db,
  ensureSeeded,
  getExerciseHistoryAndPB,
  removeSetFromBlock,
  setBlockUnilateralMode,
  startSessionFromTemplate,
  swapExerciseInSessionBlock,
  updateSetInBlock,
} from '../database';
import { SAMPLE_HISTORY_SESSIONS } from './seedFixtures';
import { toLocalDateKey } from '../../domain/workoutMetrics';

describe('Dexie WorkoutDatabase, Seeding, and Type-to-Swap', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await ensureSeeded();
  });

  it('seeds brand-agnostic exercises and exact Upper (6), Lower (7), and Arms (6) default templates', async () => {
    const exercises = await db.exercises.toArray();
    expect(exercises.length).toBeGreaterThanOrEqual(24);
    for (const ex of exercises) {
      expect(ex.name).not.toMatch(/Matrix|Precor|Anytime Fitness|\bAF\b/i);
      if (ex.notes) {
        expect(ex.notes).not.toMatch(/Matrix|Precor|Anytime Fitness|\bAF\b/i);
      }
    }

    const upper = await db.templates.get('upper');
    const lower = await db.templates.get('lower');
    const arms = await db.templates.get('arms');
    expect(upper?.defaultExerciseIds).toHaveLength(6);
    expect(lower?.defaultExerciseIds).toHaveLength(7);
    expect(arms?.defaultExerciseIds).toHaveLength(6);
    expect(arms?.defaultExerciseIds[0]).toBe('tricep-pushdown-dual-cable');

    // New users start with exercises & templates only — zero pre-logged workout sessions
    expect(await db.sessions.count()).toBe(0);
    const freshSession = await startSessionFromTemplate('upper');
    expect(freshSession.blocks[0].sets[0].weightKg).toBe(0);
  });

  it('is idempotent when ensureSeeded is called multiple times', async () => {
    const initialCount = await db.exercises.count();
    const initialSessions = await db.sessions.count();
    await ensureSeeded();
    expect(await db.exercises.count()).toBe(initialCount);
    expect(await db.sessions.count()).toBe(initialSessions);
  });

  it('populates last logged weights and sets when starting an Upper session, and swaps to existing or brand-new typed exercise without creating duplicates (Review Focus #4)', async () => {
    await db.sessions.bulkPut(SAMPLE_HISTORY_SESSIONS);
    const session = await startSessionFromTemplate('upper');
    expect(session.blocks[0].exerciseName).toBe('Incline DB Chest Press');
    expect(session.blocks[0].sets[0].weightKg).toBe(22.5);

    // Swap by typing existing exercise name case-insensitively
    const countBefore = await db.exercises.count();
    const swappedExisting = await swapExerciseInSessionBlock(
      session.id,
      session.blocks[0].id,
      '  cable chest press '
    );
    const countAfterExisting = await db.exercises.count();
    expect(countAfterExisting).toBe(countBefore);
    expect(swappedExisting.blocks[0].exerciseName).toBe('Cable Chest Press');
    expect(swappedExisting.blocks[0].sets[0].weightKg).toBe(50);

    // Swap by typing a brand-new exercise name on the fly with unilateral option enabled
    const swappedNew = await swapExerciseInSessionBlock(
      session.id,
      session.blocks[0].id,
      'Converging Plate Chest Press',
      true
    );
    expect(await db.exercises.count()).toBe(countBefore + 1);
    expect(swappedNew.blocks[0].exerciseName).toBe('Converging Plate Chest Press');
    expect(swappedNew.blocks[0].isUnilateral).toBe(true);
  });

  it('allows toggling an active exercise block between Bilateral and Unilateral while preserving set rep counts', async () => {
    await db.sessions.bulkPut(SAMPLE_HISTORY_SESSIONS);
    const session = await startSessionFromTemplate('upper');
    const blockId = session.blocks[0].id; // Incline DB Chest Press (starts bilateral: 7, 7)
    expect(session.blocks[0].isUnilateral).toBe(false);

    const toggledUni = await setBlockUnilateralMode(session.id, blockId, true);
    expect(toggledUni.blocks[0].isUnilateral).toBe(true);
    expect(toggledUni.blocks[0].sets[0].repsLeft).toBe(7);
    expect(toggledUni.blocks[0].sets[0].repsRight).toBe(7);

    const toggledBi = await setBlockUnilateralMode(session.id, blockId, false);
    expect(toggledBi.blocks[0].isUnilateral).toBe(false);
    expect(toggledBi.blocks[0].sets[0].reps).toBe(7);
  });

  it('computes PB, progression history points, and Ready to Progress status from seeded history', async () => {
    await db.sessions.bulkPut(SAMPLE_HISTORY_SESSIONS);
    const cableChest = await db.exercises.where('name').equals('Cable Chest Press').first();
    const stats = await getExerciseHistoryAndPB(cableChest!.id);
    expect(stats.pbWeightKg).toBe(50);
    expect(stats.readyToProgress).toBe(true);
    expect(stats.historyPoints.length).toBeGreaterThanOrEqual(1);

    const inclineDb = await db.exercises.where('name').equals('Incline DB Chest Press').first();
    const inclineStats = await getExerciseHistoryAndPB(inclineDb!.id);
    expect(inclineStats.pbWeightKg).toBe(22.5);
    expect(inclineStats.readyToProgress).toBe(false);
    expect(inclineStats.historyPoints.length).toBeGreaterThanOrEqual(2);
    expect(inclineStats.historyPoints[0].topWeightKg).toBe(17.5);
    expect(inclineStats.historyPoints[inclineStats.historyPoints.length - 1].topWeightKg).toBe(22.5);

    const legPress = await db.exercises.where('name').equals('Free-Weight 45° Leg Press').first();
    const legPressStats = await getExerciseHistoryAndPB(legPress!.id);
    expect(legPressStats.pbWeightKg).toBe(65);
    expect(legPressStats.readyToProgress).toBe(true);
    expect(legPressStats.historyPoints[0].topWeightKg).toBe(40);
    expect(legPressStats.historyPoints[legPressStats.historyPoints.length - 1].topWeightKg).toBe(65);

    const assistedPullUp = await db.exercises
      .where('name')
      .equals('Assisted Pull-Up Machine')
      .first();
    const assistedStats = await getExerciseHistoryAndPB(assistedPullUp!.id);
    expect(assistedStats.pbWeightKg).toBe(20.4);
    expect(assistedStats.historyPoints.length).toBeGreaterThanOrEqual(2);
    expect(assistedStats.historyPoints[0].estimated1RM).toBeLessThan(0);
    expect(
      assistedStats.historyPoints[assistedStats.historyPoints.length - 1].estimated1RM
    ).toBeGreaterThan(assistedStats.historyPoints[0].estimated1RM);
  });

  it('supports updating sets, adding/removing sets, adding exercise blocks, and completing a session', async () => {
    const session = await startSessionFromTemplate('lower');
    expect(session.blocks).toHaveLength(7);
    const firstBlockId = session.blocks[0].id;
    const firstSetId = session.blocks[0].sets[0].id;

    // Update set weight & completion
    const updated = await updateSetInBlock(session.id, firstBlockId, firstSetId, {
      weightKg: 70,
      reps: 8,
      completed: true,
    });
    expect(updated.blocks[0].sets[0].weightKg).toBe(70);
    expect(updated.blocks[0].sets[0].totalWeightKg).toBe(207); // 70 * 2 + 67 sled
    expect(updated.blocks[0].sets[0].completed).toBe(true);

    // Add set
    const withExtraSet = await addSetToBlock(session.id, firstBlockId);
    expect(withExtraSet.blocks[0].sets).toHaveLength(4);

    // Remove set
    const extraSetId = withExtraSet.blocks[0].sets[3].id;
    const afterRemove = await removeSetFromBlock(session.id, firstBlockId, extraSetId);
    expect(afterRemove.blocks[0].sets).toHaveLength(3);

    // Add a custom block to session
    const withNewBlock = await addExerciseBlockToSession(session.id, 'Hack Squat Machine', false);
    expect(withNewBlock.blocks).toHaveLength(8);
    expect(withNewBlock.blocks[7].exerciseName).toBe('Hack Squat Machine');

    // Complete session
    const completed = await completeWorkoutSession(session.id, 'Great lower session');
    expect(completed.status).toBe('completed');
    expect(completed.completedAt).toBeDefined();
    expect(completed.sessionNotes).toBe('Great lower session');
  });

  it('prevents duplicate active sessions, guards last-set deletion, sanitizes non-finite weights, and runs concurrent set updates transactionally', async () => {
    const first = await startSessionFromTemplate('upper');
    const second = await startSessionFromTemplate('lower');
    expect(second.id).toBe(first.id);
    expect(await db.sessions.where('status').equals('active').count()).toBe(1);

    const blockId = first.blocks[0].id;
    const set1 = first.blocks[0].sets[0];
    const set2 = first.blocks[0].sets[1];

    // Concurrent updates on two different sets in the same block must both persist
    await Promise.all([
      updateSetInBlock(first.id, blockId, set1.id, { weightKg: 30 }),
      updateSetInBlock(first.id, blockId, set2.id, { reps: 10, completed: true }),
    ]);

    const afterConcurrent = await db.sessions.get(first.id);
    expect(afterConcurrent?.blocks[0].sets[0].weightKg).toBe(30);
    expect(afterConcurrent?.blocks[0].sets[1].reps).toBe(10);
    expect(afterConcurrent?.blocks[0].sets[1].completed).toBe(true);

    // Non-finite and out-of-bounds values are sanitized
    const afterInvalid = await updateSetInBlock(first.id, blockId, set1.id, {
      weightKg: Infinity,
      reps: 5000,
    });
    expect(afterInvalid.blocks[0].sets[0].weightKg).toBe(30); // preserved fallback
    expect(afterInvalid.blocks[0].sets[0].reps).toBe(1000); // clamped to MAX_REPS

    // Cannot remove the last remaining set
    await removeSetFromBlock(first.id, blockId, set2.id);
    const afterLastRemoveAttempt = await removeSetFromBlock(first.id, blockId, set1.id);
    expect(afterLastRemoveAttempt.blocks[0].sets).toHaveLength(1);
  });

  it('does not let 0-rep assisted_bw sets beat real sets in 1RM and preserves PB summary for names containing colons', async () => {
    const colonExId = 'row-single-arm-test';
    await db.exercises.put({
      id: colonExId,
      name: 'Cable Row: Single Arm',
      category: 'upper',
      loadMode: 'standard',
      isUnilateral: false,
      defaultWorkingSets: 2,
      targetRepMax: 8,
      defaultIncrementKg: 2.5,
      suggestedSwapIds: [],
      createdAt: '2026-11-01T00:00:00.000Z',
    });

    await db.sessions.put({
      id: 'session-edge-test',
      templateId: 'upper',
      title: 'Upper Session',
      startedAt: '2026-11-20T09:00:00.000Z',
      completedAt: '2026-11-20T10:00:00.000Z',
      status: 'completed',
      blocks: [
        {
          id: 'blk-colon',
          exerciseId: colonExId,
          exerciseName: 'Cable Row: Single Arm',
          loadMode: 'standard',
          isUnilateral: false,
          targetRepMax: 8,
          restSeconds: 120,
          sets: [{ id: 's-c1', setNumber: 1, tag: 'fail', weightKg: 42, reps: 8, completed: true }],
        },
        {
          id: 'blk-assisted',
          exerciseId: 'assisted-pull-up-machine',
          exerciseName: 'Assisted Pull-Up Machine',
          loadMode: 'assisted_bw',
          isUnilateral: false,
          targetRepMax: 8,
          restSeconds: 120,
          sets: [
            { id: 's-a1', setNumber: 1, tag: 'fail', weightKg: 20, reps: 6, completed: true },
            { id: 's-a2', setNumber: 2, tag: 'fail', weightKg: 20, reps: 0, completed: true },
          ],
        },
      ],
    });

    const colonStats = await getExerciseHistoryAndPB(colonExId);
    expect(colonStats.pbSummary).toBe('42 kg x 8 (fail)');

    const assistedStats = await getExerciseHistoryAndPB('assisted-pull-up-machine');
    const latestPoint = assistedStats.historyPoints[assistedStats.historyPoints.length - 1];
    expect(latestPoint.estimated1RM).toBeLessThan(0);
  });

  it('ignores skipped blocks with zero completed sets when computing PBs, history, and lastBlock', async () => {
    await db.sessions.put({
      id: 'session-with-skipped-block',
      templateId: 'upper',
      title: 'Upper Session',
      startedAt: '2026-11-22T09:00:00.000Z',
      completedAt: '2026-11-22T10:00:00.000Z',
      status: 'completed',
      blocks: [
        {
          id: 'blk-skipped',
          exerciseId: 'pec-fly-machine',
          exerciseName: 'Pec Fly Machine',
          loadMode: 'standard',
          isUnilateral: false,
          targetRepMax: 8,
          restSeconds: 120,
          sets: [
            { id: 'sk-1', setNumber: 1, tag: 'rir1', weightKg: 99, reps: 8, completed: false },
            { id: 'sk-2', setNumber: 2, tag: 'fail', weightKg: 99, reps: 8, completed: false },
          ],
        },
      ],
    });

    const stats = await getExerciseHistoryAndPB('pec-fly-machine');
    expect(stats.historyPoints).toHaveLength(0);
    expect(stats.pbWeightKg).toBeUndefined();
    expect(stats.lastBlock).toBeUndefined();
    expect(stats.readyToProgress).toBe(false);
  });

  it('uses local calendar dates in historyPoints, exposes pbBlock, uses bodyweightKg for assisted_bw, and passes defaultRestSeconds on swap/add', async () => {
    const localMidnight = new Date(2026, 10, 15, 0, 15, 0);
    await db.sessions.put({
      id: 'session-local-date',
      templateId: 'upper',
      title: 'Upper Session',
      startedAt: localMidnight.toISOString(),
      completedAt: localMidnight.toISOString(),
      status: 'completed',
      blocks: [
        {
          id: 'blk-local-assisted',
          exerciseId: 'assisted-pull-up-machine',
          exerciseName: 'Assisted Pull-Up Machine',
          loadMode: 'assisted_bw',
          isUnilateral: false,
          targetRepMax: 8,
          restSeconds: 120,
          sets: [{ id: 's-la-1', setNumber: 1, tag: 'fail', weightKg: 20, reps: 8, completed: true }],
        },
      ],
    });

    const statsWithoutBw = await getExerciseHistoryAndPB('assisted-pull-up-machine');
    expect(statsWithoutBw.historyPoints[0].date).toBe(toLocalDateKey(localMidnight));
    expect(statsWithoutBw.historyPoints[0].totalVolumeKg).toBe(0);
    expect(statsWithoutBw.pbBlock?.id).toBe('blk-local-assisted');

    const statsWithBw = await getExerciseHistoryAndPB('assisted-pull-up-machine', undefined, 75);
    expect(statsWithBw.historyPoints[0].totalVolumeKg).toBe(440);
    expect(statsWithBw.historyPoints[0].estimated1RM).toBeCloseTo(69.7, 1);

    const active = await startSessionFromTemplate('custom', 180);
    const added = await addExerciseBlockToSession(active.id, 'Brand New Press', false, 180);
    expect(added.blocks[0].restSeconds).toBe(180);

    const swapped = await swapExerciseInSessionBlock(
      active.id,
      added.blocks[0].id,
      'Another New Press',
      false,
      150
    );
    expect(swapped.blocks[0].restSeconds).toBe(150);
  });
});
