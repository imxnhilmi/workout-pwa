import { computeTotalWeightKg, createDefaultSetTags } from '../../domain/calculations';
import type {
  Exercise,
  WorkoutExerciseBlock,
  WorkoutSession,
  WorkoutSetLog,
} from '../../types/workout';
import { INITIAL_EXERCISES } from '../seedData';

const exerciseById = new Map<string, Exercise>(
  INITIAL_EXERCISES.map((ex) => [ex.id, ex])
);

interface SeedSetInput {
  weightKg: number;
  reps?: number;
  repsLeft?: number;
  repsRight?: number;
}

function buildSeededBlock(
  sessionId: string,
  exerciseId: string,
  setInputs: SeedSetInput[]
): WorkoutExerciseBlock {
  const ex = exerciseById.get(exerciseId);
  if (!ex) {
    throw new Error(`Missing seeded exercise for id: ${exerciseId}`);
  }
  const tags = createDefaultSetTags(setInputs.length);
  const sets: WorkoutSetLog[] = setInputs.map((input, idx) => {
    const totalWeightKg =
      ex.loadMode === 'plate_per_side'
        ? computeTotalWeightKg(input.weightKg, ex.loadMode, ex.baseSledKg)
        : undefined;

    if (ex.isUnilateral) {
      const rL = input.repsLeft ?? input.reps ?? ex.targetRepMax;
      const rR = input.repsRight ?? input.reps ?? ex.targetRepMax;
      return {
        id: `${sessionId}-${exerciseId}-set-${idx + 1}`,
        setNumber: idx + 1,
        tag: tags[idx] ?? 'fail',
        weightKg: input.weightKg,
        totalWeightKg,
        repsLeft: rL,
        repsRight: rR,
        completed: true,
      };
    }

    return {
      id: `${sessionId}-${exerciseId}-set-${idx + 1}`,
      setNumber: idx + 1,
      tag: tags[idx] ?? 'fail',
      weightKg: input.weightKg,
      totalWeightKg,
      reps: input.reps ?? ex.targetRepMax,
      completed: true,
    };
  });

  return {
    id: `${sessionId}-block-${exerciseId}`,
    exerciseId: ex.id,
    exerciseName: ex.name,
    loadMode: ex.loadMode,
    baseSledKg: ex.baseSledKg,
    isUnilateral: ex.isUnilateral,
    targetRepMax: ex.targetRepMax,
    restSeconds: 120,
    sets,
    notes: ex.notes,
  };
}

export const SAMPLE_HISTORY_SESSIONS: WorkoutSession[] = [
  {
    id: 'seed-session-2026-09-10-upper',
    templateId: 'upper',
    title: 'Upper Session',
    startedAt: '2026-09-10T09:00:00.000Z',
    completedAt: '2026-09-10T10:05:00.000Z',
    status: 'completed',
    sessionNotes: 'September baseline upper session',
    blocks: [
      buildSeededBlock('seed-session-2026-09-10-upper', 'incline-db-chest-press', [
        { weightKg: 17.5, reps: 8 },
        { weightKg: 17.5, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-09-10-upper', 't-bar-row', [
        { weightKg: 35, reps: 8 },
        { weightKg: 35, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-09-10-upper', 'pec-fly-machine', [
        { weightKg: 41, reps: 8 },
        { weightKg: 41, reps: 8 },
        { weightKg: 41, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-09-10-upper', 'lat-pulldown', [
        { weightKg: 45, reps: 8 },
        { weightKg: 45, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-09-10-upper', 'tricep-pushdown-dual-cable', [
        { weightKg: 18, reps: 8 },
        { weightKg: 18, reps: 8 },
        { weightKg: 18, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-09-10-upper', 'unilateral-cable-lateral-raises', [
        { weightKg: 4.5, repsLeft: 8, repsRight: 8 },
        { weightKg: 4.5, repsLeft: 8, repsRight: 8 },
        { weightKg: 4.5, repsLeft: 7, repsRight: 7 },
      ]),
      buildSeededBlock('seed-session-2026-09-10-upper', 'cable-chest-press', [
        { weightKg: 40, reps: 8 },
        { weightKg: 40, reps: 8 },
        { weightKg: 40, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-09-10-upper', 'neutral-grip-row', [
        { weightKg: 15, reps: 8 },
        { weightKg: 15, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-09-10-upper', 'wide-grip-row', [
        { weightKg: 40.5, reps: 8 },
        { weightKg: 40.5, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-09-10-upper', 'assisted-pull-up-machine', [
        { weightKg: 27.2, reps: 6 },
        { weightKg: 27.2, reps: 6 },
      ]),
      buildSeededBlock('seed-session-2026-09-10-upper', 'cable-shoulder-press', [
        { weightKg: 18, reps: 8 },
        { weightKg: 18, reps: 8 },
        { weightKg: 18, reps: 8 },
      ]),
    ],
  },
  {
    id: 'seed-session-2026-09-12-lower',
    templateId: 'lower',
    title: 'Lower Session',
    startedAt: '2026-09-12T09:00:00.000Z',
    completedAt: '2026-09-12T10:15:00.000Z',
    status: 'completed',
    sessionNotes: 'September baseline lower session',
    blocks: [
      buildSeededBlock('seed-session-2026-09-12-lower', 'free-weight-45-leg-press', [
        { weightKg: 40, reps: 8 },
        { weightKg: 40, reps: 8 },
        { weightKg: 40, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-09-12-lower', 'seated-hamstring-curls', [
        { weightKg: 36, reps: 8 },
        { weightKg: 36, reps: 8 },
        { weightKg: 36, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-09-12-lower', 'leg-extension', [
        { weightKg: 41, reps: 8 },
        { weightKg: 41, reps: 8 },
        { weightKg: 41, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-09-12-lower', 'hip-abduction', [
        { weightKg: 70, reps: 8 },
        { weightKg: 70, reps: 8 },
        { weightKg: 70, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-09-12-lower', 'hip-adductor', [
        { weightKg: 36, reps: 8 },
        { weightKg: 36, reps: 8 },
        { weightKg: 36, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-09-12-lower', 'calf-raises', [
        { weightKg: 20, reps: 12 },
        { weightKg: 20, reps: 12 },
        { weightKg: 20, reps: 10 },
      ]),
      buildSeededBlock('seed-session-2026-09-12-lower', 'hip-extensions', [
        { weightKg: 10, reps: 8 },
        { weightKg: 10, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-09-12-lower', 'unilateral-machine-leg-press', [
        { weightKg: 45, repsLeft: 8, repsRight: 8 },
        { weightKg: 45, repsLeft: 7, repsRight: 7 },
      ]),
      buildSeededBlock('seed-session-2026-09-12-lower', 'seated-hamstring-curls-heavy-stack', [
        { weightKg: 59, reps: 8 },
        { weightKg: 59, reps: 8 },
        { weightKg: 59, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-09-12-lower', 'leg-extension-heavy-stack', [
        { weightKg: 59, reps: 8 },
        { weightKg: 59, reps: 8 },
        { weightKg: 59, reps: 8 },
      ]),
    ],
  },
  {
    id: 'seed-session-2026-09-14-arms',
    templateId: 'arms',
    title: 'Arms Session',
    startedAt: '2026-09-14T09:00:00.000Z',
    completedAt: '2026-09-14T10:00:00.000Z',
    status: 'completed',
    sessionNotes: 'September baseline arms session',
    blocks: [
      buildSeededBlock('seed-session-2026-09-14-arms', 'tricep-pushdown-single-cable', [
        { weightKg: 20.3, reps: 8 },
        { weightKg: 20.3, reps: 8 },
        { weightKg: 20.3, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-09-14-arms', 'cable-hammer-curls', [
        { weightKg: 11, reps: 8 },
        { weightKg: 11, reps: 8 },
        { weightKg: 11, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-09-14-arms', 'tricep-overhead-extensions', [
        { weightKg: 10, reps: 8 },
        { weightKg: 10, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-09-14-arms', 'unilateral-cable-lateral-raises', [
        { weightKg: 4.5, repsLeft: 8, repsRight: 8 },
        { weightKg: 4.5, repsLeft: 8, repsRight: 8 },
        { weightKg: 4.5, repsLeft: 8, repsRight: 8 },
      ]),
      buildSeededBlock('seed-session-2026-09-14-arms', 'seated-db-alternating-curls', [
        { weightKg: 8, repsLeft: 7, repsRight: 8 },
        { weightKg: 8, repsLeft: 7, repsRight: 8 },
        { weightKg: 8, repsLeft: 6, repsRight: 7 },
      ]),
      buildSeededBlock('seed-session-2026-09-14-arms', 'barbell-reverse-curls', [
        { weightKg: 10, reps: 8 },
        { weightKg: 10, reps: 7 },
        { weightKg: 10, reps: 7 },
      ]),
    ],
  },
  {
    id: 'seed-session-2026-11-08-upper',
    templateId: 'upper',
    title: 'Upper Session',
    startedAt: '2026-11-08T09:00:00.000Z',
    completedAt: '2026-11-08T10:10:00.000Z',
    status: 'completed',
    sessionNotes: 'November upper progression & personal bests',
    blocks: [
      buildSeededBlock('seed-session-2026-11-08-upper', 'incline-db-chest-press', [
        { weightKg: 22.5, reps: 7 },
        { weightKg: 22.5, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-11-08-upper', 't-bar-row', [
        { weightKg: 55, reps: 7 },
        { weightKg: 55, reps: 6 },
      ]),
      buildSeededBlock('seed-session-2026-11-08-upper', 'pec-fly-machine', [
        { weightKg: 63, reps: 8 },
        { weightKg: 63, reps: 8 },
        { weightKg: 63, reps: 6 },
      ]),
      buildSeededBlock('seed-session-2026-11-08-upper', 'lat-pulldown', [
        { weightKg: 59, reps: 8 },
        { weightKg: 59, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-11-08-upper', 'tricep-pushdown-dual-cable', [
        { weightKg: 27, reps: 8 },
        { weightKg: 27, reps: 8 },
        { weightKg: 27, reps: 6 },
      ]),
      buildSeededBlock('seed-session-2026-11-08-upper', 'unilateral-cable-lateral-raises', [
        { weightKg: 6.8, repsLeft: 6, repsRight: 6 },
        { weightKg: 6.8, repsLeft: 6, repsRight: 6 },
        { weightKg: 6.8, repsLeft: 6, repsRight: 6 },
      ]),
      buildSeededBlock('seed-session-2026-11-08-upper', 'cable-chest-press', [
        { weightKg: 50, reps: 8 },
        { weightKg: 50, reps: 8 },
        { weightKg: 50, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-11-08-upper', 'neutral-grip-row', [
        { weightKg: 20, reps: 8 },
        { weightKg: 20, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-11-08-upper', 'wide-grip-row', [
        { weightKg: 47.3, reps: 7 },
        { weightKg: 47.3, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-11-08-upper', 'assisted-pull-up-machine', [
        { weightKg: 20.4, reps: 6 },
        { weightKg: 20.4, reps: 6 },
      ]),
      buildSeededBlock('seed-session-2026-11-08-upper', 'cable-shoulder-press', [
        { weightKg: 36, reps: 8 },
        { weightKg: 36, reps: 7 },
        { weightKg: 36, reps: 6 },
      ]),
    ],
  },
  {
    id: 'seed-session-2026-11-10-lower',
    templateId: 'lower',
    title: 'Lower Session',
    startedAt: '2026-11-10T09:00:00.000Z',
    completedAt: '2026-11-10T10:15:00.000Z',
    status: 'completed',
    sessionNotes: 'November lower progression & personal bests',
    blocks: [
      buildSeededBlock('seed-session-2026-11-10-lower', 'free-weight-45-leg-press', [
        { weightKg: 65, reps: 8 },
        { weightKg: 65, reps: 8 },
        { weightKg: 65, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-11-10-lower', 'seated-hamstring-curls', [
        { weightKg: 45, reps: 8 },
        { weightKg: 45, reps: 8 },
        { weightKg: 45, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-11-10-lower', 'leg-extension', [
        { weightKg: 54, reps: 8 },
        { weightKg: 54, reps: 8 },
        { weightKg: 54, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-11-10-lower', 'hip-abduction', [
        { weightKg: 77, reps: 8 },
        { weightKg: 77, reps: 8 },
        { weightKg: 77, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-11-10-lower', 'hip-adductor', [
        { weightKg: 50, reps: 8 },
        { weightKg: 50, reps: 8 },
        { weightKg: 50, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-11-10-lower', 'calf-raises', [
        { weightKg: 25, reps: 12 },
        { weightKg: 25, reps: 12 },
        { weightKg: 25, reps: 12 },
      ]),
      buildSeededBlock('seed-session-2026-11-10-lower', 'hip-extensions', [
        { weightKg: 15, reps: 8 },
        { weightKg: 15, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-11-10-lower', 'unilateral-machine-leg-press', [
        { weightKg: 54, repsLeft: 8, repsRight: 8 },
        { weightKg: 45, repsLeft: 8, repsRight: 8 },
      ]),
      buildSeededBlock('seed-session-2026-11-10-lower', 'seated-hamstring-curls-heavy-stack', [
        { weightKg: 68, reps: 8 },
        { weightKg: 68, reps: 8 },
        { weightKg: 68, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-11-10-lower', 'leg-extension-heavy-stack', [
        { weightKg: 68, reps: 8 },
        { weightKg: 68, reps: 8 },
        { weightKg: 68, reps: 8 },
      ]),
    ],
  },
  {
    id: 'seed-session-2026-11-12-arms',
    templateId: 'arms',
    title: 'Arms Session',
    startedAt: '2026-11-12T09:00:00.000Z',
    completedAt: '2026-11-12T10:00:00.000Z',
    status: 'completed',
    sessionNotes: 'November arms progression & personal bests',
    blocks: [
      buildSeededBlock('seed-session-2026-11-12-arms', 'tricep-pushdown-single-cable', [
        { weightKg: 25.3, reps: 8 },
        { weightKg: 25.3, reps: 8 },
        { weightKg: 25.3, reps: 8 },
      ]),
      buildSeededBlock('seed-session-2026-11-12-arms', 'cable-hammer-curls', [
        { weightKg: 22.5, reps: 8 },
        { weightKg: 22.5, reps: 8 },
        { weightKg: 22.5, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-11-12-arms', 'tricep-overhead-extensions', [
        { weightKg: 15.8, reps: 7 },
        { weightKg: 15.8, reps: 7 },
      ]),
      buildSeededBlock('seed-session-2026-11-12-arms', 'unilateral-cable-lateral-raises', [
        { weightKg: 6.8, repsLeft: 6, repsRight: 6 },
        { weightKg: 6.8, repsLeft: 6, repsRight: 6 },
        { weightKg: 6.8, repsLeft: 6, repsRight: 6 },
      ]),
      buildSeededBlock('seed-session-2026-11-12-arms', 'seated-db-alternating-curls', [
        { weightKg: 10, repsLeft: 8, repsRight: 8 },
        { weightKg: 10, repsLeft: 8, repsRight: 8 },
        { weightKg: 10, repsLeft: 8, repsRight: 8 },
      ]),
      buildSeededBlock('seed-session-2026-11-12-arms', 'barbell-reverse-curls', [
        { weightKg: 12.5, reps: 8 },
        { weightKg: 10, reps: 8 },
        { weightKg: 10, reps: 8 },
      ]),
    ],
  },
];
