import type { LoadMode, SetTag, WorkoutExerciseBlock, WorkoutSession } from '../types/workout';

export function computeTotalWeightKg(
  weightKg: number,
  loadMode: LoadMode,
  baseSledKg = 0
): number {
  if (loadMode === 'plate_per_side') {
    return Math.round((weightKg * 2 + baseSledKg) * 100) / 100;
  }
  if (loadMode === 'per_side_only') {
    return Math.round(weightKg * 2 * 100) / 100;
  }
  return weightKg;
}

export function createDefaultSetTags(workingSetCount: number): SetTag[] {
  if (workingSetCount <= 0) {
    return [];
  }
  if (workingSetCount >= 3) {
    return ['rir1', ...Array.from({ length: workingSetCount - 1 }, (): SetTag => 'fail')];
  }
  return Array.from({ length: workingSetCount }, (): SetTag => 'fail');
}

export function isReadyToProgress(
  block: Pick<WorkoutExerciseBlock, 'isUnilateral' | 'targetRepMax' | 'sets'>
): boolean {
  const workingSets = block.sets.filter(
    (s) => s.completed && s.tag !== 'warmup' && s.tag !== 'dropset'
  );

  if (workingSets.length === 0) {
    return false;
  }

  return workingSets.every((s) => {
    if (block.isUnilateral) {
      return (
        (s.repsLeft ?? 0) >= block.targetRepMax &&
        (s.repsRight ?? 0) >= block.targetRepMax
      );
    }
    return (s.reps ?? 0) >= block.targetRepMax;
  });
}

export function computeEffectiveLoadScore(
  weightKg: number,
  loadMode: LoadMode,
  baseSledKg = 0
): number {
  if (loadMode === 'assisted_bw') {
    return -weightKg;
  }
  return computeTotalWeightKg(weightKg, loadMode, baseSledKg);
}

export function computeSetVolumeKg(
  weightKg: number,
  reps: number,
  loadMode: LoadMode,
  baseSledKg = 0,
  bodyweightKg?: number | null
): number {
  if (!Number.isFinite(weightKg) || !Number.isFinite(reps) || reps <= 0) {
    return 0;
  }
  if (loadMode === 'assisted_bw') {
    if (bodyweightKg !== undefined && bodyweightKg !== null && Number.isFinite(bodyweightKg) && bodyweightKg > 0) {
      const liftedKg = Math.max(0, bodyweightKg - weightKg);
      return Math.round(liftedKg * reps * 100) / 100;
    }
    return 0;
  }
  const totalLoad = computeTotalWeightKg(weightKg, loadMode, baseSledKg);
  return Math.round(totalLoad * reps * 100) / 100;
}

export function computeSessionVolumeKg(
  session: WorkoutSession,
  bodyweightKg?: number | null
): number {
  let vol = 0;
  for (const block of session.blocks) {
    const workingSets = block.sets.filter((s) => s.completed && s.tag !== 'warmup');
    for (const set of workingSets) {
      const reps = block.isUnilateral
        ? ((set.repsLeft ?? 0) + (set.repsRight ?? 0)) / 2
        : (set.reps ?? 0);
      vol += computeSetVolumeKg(
        set.weightKg,
        reps,
        block.loadMode,
        block.baseSledKg,
        bodyweightKg
      );
    }
  }
  return Math.round(vol * 100) / 100;
}

export function computeProgressionDeltaPct(
  firstWeightKg: number,
  lastWeightKg: number,
  loadMode: LoadMode
): number | null {
  if (!Number.isFinite(firstWeightKg) || !Number.isFinite(lastWeightKg) || firstWeightKg <= 0) {
    return null;
  }
  if (loadMode === 'assisted_bw') {
    return Math.round(((firstWeightKg - lastWeightKg) / firstWeightKg) * 1000) / 10;
  }
  return Math.round(((lastWeightKg - firstWeightKg) / firstWeightKg) * 1000) / 10;
}

export function estimateOneRepMax(
  weightKg: number,
  reps: number,
  loadMode: LoadMode,
  baseSledKg = 0,
  bodyweightKg?: number | null
): number {
  if (reps <= 0) {
    return 0;
  }
  if (loadMode === 'assisted_bw') {
    if (bodyweightKg !== undefined && bodyweightKg !== null && Number.isFinite(bodyweightKg) && bodyweightKg > 0) {
      const liftedKg = Math.max(0, bodyweightKg - weightKg);
      if (reps === 1) {
        return Math.round(liftedKg * 10) / 10;
      }
      return Math.round(liftedKg * (1 + reps / 30) * 10) / 10;
    }
    const effectiveWeight = -weightKg;
    if (reps === 1) {
      return effectiveWeight;
    }
    return Math.round((effectiveWeight / (1 + reps / 30)) * 10) / 10;
  }
  const effectiveWeight = computeEffectiveLoadScore(weightKg, loadMode, baseSledKg);
  if (reps === 1) {
    return effectiveWeight;
  }
  return Math.round(effectiveWeight * (1 + reps / 30) * 10) / 10;
}
