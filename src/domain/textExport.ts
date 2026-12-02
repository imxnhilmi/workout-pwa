import type { LoadMode, WorkoutExerciseBlock, WorkoutSession, WorkoutSetLog } from '../types/workout';
import { computeTotalWeightKg } from './calculations';
import { formatWeight, type WeightUnit } from './units';
import { formatIsoAsLocalDate } from './workoutMetrics';

interface WeightGroup {
  weightKg: number;
  sets: WorkoutSetLog[];
}

function formatWeightLabel(
  weightKg: number,
  loadMode: LoadMode,
  baseSledKg?: number,
  weightUnit: WeightUnit = 'kg'
): string {
  switch (loadMode) {
    case 'plate_per_side': {
      const totalKg = computeTotalWeightKg(weightKg, 'plate_per_side', baseSledKg);
      return `${formatWeight(weightKg, weightUnit, '/side')} (${formatWeight(totalKg, weightUnit)} total)`;
    }
    case 'per_side_only':
      return formatWeight(weightKg, weightUnit, '/side');
    case 'assisted_bw':
      return `BW - ${formatWeight(weightKg, weightUnit)}`;
    case 'standard':
    default:
      return formatWeight(weightKg, weightUnit);
  }
}

function formatSetReps(set: WorkoutSetLog, isUnilateral: boolean): string {
  if (isUnilateral) {
    return `${set.repsLeft ?? 0}L/${set.repsRight ?? 0}R`;
  }
  return `${set.reps ?? 0}`;
}

export function formatExerciseBlockLine(
  block: WorkoutExerciseBlock,
  weightUnit: WeightUnit = 'kg'
): string {
  const completedWorkingSets = block.sets.filter((s) => s.completed && s.tag !== 'warmup');

  if (completedWorkingSets.length === 0) {
    return `- ${block.exerciseName}: (no working sets)`;
  }

  const groups: WeightGroup[] = [];
  for (const set of completedWorkingSets) {
    const lastGroup = groups[groups.length - 1];
    if (lastGroup && lastGroup.weightKg === set.weightKg) {
      lastGroup.sets.push(set);
    } else {
      groups.push({ weightKg: set.weightKg, sets: [set] });
    }
  }

  const formattedGroups = groups.map((group) => {
    const weightStr = formatWeightLabel(
      group.weightKg,
      block.loadMode,
      block.baseSledKg,
      weightUnit
    );
    const repsStr = group.sets.map((s) => formatSetReps(s, block.isUnilateral)).join(', ');
    return `${weightStr} x ${repsStr}`;
  });

  const hasFail = completedWorkingSets.some((s) => s.tag === 'fail');
  const failSuffix = hasFail ? ' (fail)' : '';

  return `- ${block.exerciseName}: ${formattedGroups.join(' / ')}${failSuffix}`;
}

export function formatPbSummary(
  block: WorkoutExerciseBlock,
  weightUnit: WeightUnit = 'kg'
): string {
  const line = formatExerciseBlockLine(block, weightUnit);
  const prefix = `- ${block.exerciseName}: `;
  return line.startsWith(prefix) ? line.slice(prefix.length) : line;
}

export function formatSessionAsText(
  session: WorkoutSession,
  weightUnit: WeightUnit = 'kg'
): string {
  const dateSource = session.completedAt ?? session.startedAt;
  const formattedDate = formatIsoAsLocalDate(dateSource);
  const header = formattedDate ? `${session.title} — ${formattedDate}` : session.title;

  const blockLines = session.blocks.map((block) => formatExerciseBlockLine(block, weightUnit));
  const lines = [header, ...blockLines];

  if (session.sessionNotes && session.sessionNotes.trim().length > 0) {
    lines.push('', `Notes: ${session.sessionNotes.trim()}`);
  }

  return lines.join('\n');
}
