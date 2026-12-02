import Dexie, { type Table } from 'dexie';
import {
  MAX_EXERCISE_NAME_LENGTH,
  MAX_NOTES_LENGTH,
  MAX_REPS,
  MAX_WEIGHT_KG,
} from '../domain/backupValidation';
import {
  computeEffectiveLoadScore,
  computeSetVolumeKg,
  computeTotalWeightKg,
  createDefaultSetTags,
  estimateOneRepMax,
  isReadyToProgress,
} from '../domain/calculations';
import { formatPbSummary } from '../domain/textExport';
import { formatIsoAsLocalDate } from '../domain/workoutMetrics';
import type {
  Category,
  Exercise,
  WorkoutExerciseBlock,
  WorkoutSession,
  WorkoutSetLog,
  WorkoutTemplate,
} from '../types/workout';
import { DEFAULT_TEMPLATES, INITIAL_EXERCISES } from './seedData';

export class WorkoutDatabase extends Dexie {
  exercises!: Table<Exercise, string>;
  templates!: Table<WorkoutTemplate, string>;
  sessions!: Table<WorkoutSession, string>;

  constructor() {
    super('GymWorkoutPWA');
    this.version(1).stores({
      exercises: 'id, name, category',
      templates: 'id',
      sessions: 'id, templateId, status, startedAt, completedAt',
    });
  }
}

export const db = new WorkoutDatabase();

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function slugifyExerciseId(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return base ? `${base}-${suffix}` : createId('exercise');
}

function sanitizeWeight(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(MAX_WEIGHT_KG, Math.max(0, Math.round(value * 100) / 100));
}

function sanitizeReps(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(MAX_REPS, Math.max(0, Math.trunc(value)));
}

export async function ensureSeeded(): Promise<void> {
  await db.transaction('rw', db.exercises, db.templates, async () => {
    const exerciseCount = await db.exercises.count();
    if (exerciseCount === 0) {
      await db.exercises.bulkPut(INITIAL_EXERCISES);
      await db.templates.bulkPut(DEFAULT_TEMPLATES);
      return;
    }

    const templateCount = await db.templates.count();
    if (templateCount === 0) {
      await db.templates.bulkPut(DEFAULT_TEMPLATES);
    }
  });
}

export async function resetLocalDatabaseForAccountSwitch(): Promise<void> {
  await db.transaction('rw', db.exercises, db.templates, db.sessions, async () => {
    await db.sessions.clear();
    await db.exercises.clear();
    await db.templates.clear();
    await db.exercises.bulkPut(INITIAL_EXERCISES);
    await db.templates.bulkPut(DEFAULT_TEMPLATES);
  });
}

export interface ExerciseHistoryPoint {
  date: string;
  sessionId: string;
  topWeightKg: number;
  estimated1RM: number;
  totalVolumeKg: number;
  block: WorkoutExerciseBlock;
}

export interface ExerciseHistoryAndPB {
  lastBlock?: WorkoutExerciseBlock;
  pbBlock?: WorkoutExerciseBlock;
  pbWeightKg?: number;
  pbSummary?: string;
  readyToProgress: boolean;
  historyPoints: ExerciseHistoryPoint[];
}

function aggregateCompletedSessions(
  completedSessions: WorkoutSession[],
  filterExerciseId?: string,
  bodyweightKg?: number | null
): Map<string, ExerciseHistoryAndPB> {
  const sorted = [...completedSessions].sort((a, b) => {
    const dateA = a.completedAt ?? a.startedAt ?? '';
    const dateB = b.completedAt ?? b.startedAt ?? '';
    return dateA.localeCompare(dateB);
  });

  const acc = new Map<
    string,
    {
      historyPoints: ExerciseHistoryPoint[];
      bestScore: number;
      pbWeightKg?: number;
      pbBlock?: WorkoutExerciseBlock;
    }
  >();

  for (const session of sorted) {
    const localDate = formatIsoAsLocalDate(session.completedAt ?? session.startedAt);
    for (const block of session.blocks) {
      if (filterExerciseId !== undefined && block.exerciseId !== filterExerciseId) {
        continue;
      }

      const workingSets = block.sets.filter((s) => s.completed && s.tag !== 'warmup');
      if (workingSets.length === 0) {
        continue;
      }

      let entry = acc.get(block.exerciseId);
      if (!entry) {
        entry = { historyPoints: [], bestScore: -Infinity };
        acc.set(block.exerciseId, entry);
      }

      let blockBestScore = -Infinity;
      let blockTopWeightKg = workingSets[0].weightKg;
      let blockMax1RM = -Infinity;
      let blockVolumeKg = 0;

      for (const set of workingSets) {
        const score = computeEffectiveLoadScore(
          set.weightKg,
          block.loadMode,
          block.baseSledKg
        );
        if (score > blockBestScore) {
          blockBestScore = score;
          blockTopWeightKg = set.weightKg;
        }
        if (score > entry.bestScore) {
          entry.bestScore = score;
          entry.pbWeightKg = set.weightKg;
          entry.pbBlock = block;
        }

        const effectiveReps = block.isUnilateral
          ? Math.max(set.repsLeft ?? 0, set.repsRight ?? 0)
          : (set.reps ?? 0);

        if (effectiveReps > 0) {
          const set1RM = estimateOneRepMax(
            set.weightKg,
            effectiveReps,
            block.loadMode,
            block.baseSledKg,
            bodyweightKg
          );
          if (set1RM > blockMax1RM) {
            blockMax1RM = set1RM;
          }
        }

        const avgReps = block.isUnilateral
          ? ((set.repsLeft ?? 0) + (set.repsRight ?? 0)) / 2
          : (set.reps ?? 0);
        blockVolumeKg += computeSetVolumeKg(
          set.weightKg,
          avgReps,
          block.loadMode,
          block.baseSledKg,
          bodyweightKg
        );
      }

      const resolvedMax1RM = Number.isFinite(blockMax1RM) ? blockMax1RM : 0;

      entry.historyPoints.push({
        date: localDate,
        sessionId: session.id,
        topWeightKg: blockTopWeightKg,
        estimated1RM: Math.round(resolvedMax1RM * 10) / 10,
        totalVolumeKg: Math.round(blockVolumeKg * 10) / 10,
        block,
      });
    }
  }

  const result = new Map<string, ExerciseHistoryAndPB>();
  for (const [exId, entry] of acc.entries()) {
    const lastBlock =
      entry.historyPoints.length > 0
        ? entry.historyPoints[entry.historyPoints.length - 1].block
        : undefined;
    const readyToProgress = lastBlock ? isReadyToProgress(lastBlock) : false;
    const pbSummary = entry.pbBlock ? formatPbSummary(entry.pbBlock) : undefined;
    result.set(exId, {
      lastBlock,
      pbBlock: entry.pbBlock,
      pbWeightKg: entry.pbWeightKg,
      pbSummary,
      readyToProgress,
      historyPoints: entry.historyPoints,
    });
  }

  return result;
}

const EMPTY_EXERCISE_HISTORY: ExerciseHistoryAndPB = {
  readyToProgress: false,
  historyPoints: [],
};

export async function getExerciseHistoryAndPB(
  exerciseId: string,
  preloadedCompletedSessions?: WorkoutSession[],
  bodyweightKg?: number | null
): Promise<ExerciseHistoryAndPB> {
  const completedSessions = preloadedCompletedSessions
    ? preloadedCompletedSessions
    : await db.sessions.where('status').equals('completed').toArray();

  const map = aggregateCompletedSessions(completedSessions, exerciseId, bodyweightKg);
  return map.get(exerciseId) ?? { ...EMPTY_EXERCISE_HISTORY, historyPoints: [] };
}

export function computeAllExercisesHistoryAndPB(
  exercises: Exercise[],
  sessions: WorkoutSession[],
  bodyweightKg?: number | null
): Record<string, ExerciseHistoryAndPB> {
  const completedSessions = sessions.filter((s) => s.status === 'completed');
  const aggregated = aggregateCompletedSessions(completedSessions, undefined, bodyweightKg);

  const out: Record<string, ExerciseHistoryAndPB> = {};
  for (const ex of exercises) {
    out[ex.id] = aggregated.get(ex.id) ?? { ...EMPTY_EXERCISE_HISTORY, historyPoints: [] };
  }
  return out;
}

export async function getAllExercisesHistoryAndPB(
  exercises: Exercise[],
  bodyweightKg?: number | null
): Promise<Record<string, ExerciseHistoryAndPB>> {
  const completedSessions = await db.sessions
    .where('status')
    .equals('completed')
    .toArray();

  return computeAllExercisesHistoryAndPB(exercises, completedSessions, bodyweightKg);
}

async function buildExerciseBlock(
  exercise: Exercise,
  options?: {
    blockId?: string;
    overrideUnilateral?: boolean;
    swappedFromExerciseId?: string;
    fallbackSetCount?: number;
    defaultRestSeconds?: number;
    completedSessions?: WorkoutSession[];
  }
): Promise<WorkoutExerciseBlock> {
  const { lastBlock } = await getExerciseHistoryAndPB(
    exercise.id,
    options?.completedSessions
  );
  const isUnilateral = options?.overrideUnilateral ?? exercise.isUnilateral;
  const blockId = options?.blockId ?? createId('block');

  const templateSetsCount =
    lastBlock && lastBlock.sets.length > 0
      ? lastBlock.sets.length
      : (options?.fallbackSetCount ?? exercise.defaultWorkingSets);

  const defaultTags = createDefaultSetTags(templateSetsCount);

  const sets: WorkoutSetLog[] = Array.from(
    { length: templateSetsCount },
    (_, idx): WorkoutSetLog => {
      const prevSet = lastBlock?.sets[idx] ?? lastBlock?.sets[lastBlock.sets.length - 1];
      const weightKg = prevSet?.weightKg ?? 0;
      const totalWeightKg =
        exercise.loadMode === 'plate_per_side'
          ? computeTotalWeightKg(weightKg, exercise.loadMode, exercise.baseSledKg)
          : undefined;
      const tag = prevSet?.tag ?? defaultTags[idx] ?? 'fail';

      if (isUnilateral) {
        const defaultRep = prevSet?.reps ?? exercise.targetRepMax;
        return {
          id: createId('set'),
          setNumber: idx + 1,
          tag,
          weightKg,
          totalWeightKg,
          repsLeft: prevSet?.repsLeft ?? defaultRep,
          repsRight: prevSet?.repsRight ?? defaultRep,
          completed: false,
        };
      }

      const bilateralReps =
        prevSet?.reps ??
        (prevSet?.repsLeft !== undefined && prevSet?.repsRight !== undefined
          ? Math.min(prevSet.repsLeft, prevSet.repsRight)
          : exercise.targetRepMax);

      return {
        id: createId('set'),
        setNumber: idx + 1,
        tag,
        weightKg,
        totalWeightKg,
        reps: bilateralReps,
        completed: false,
      };
    }
  );

  return {
    id: blockId,
    exerciseId: exercise.id,
    exerciseName: exercise.name,
    swappedFromExerciseId: options?.swappedFromExerciseId,
    loadMode: exercise.loadMode,
    baseSledKg: exercise.baseSledKg,
    isUnilateral,
    targetRepMax: exercise.targetRepMax,
    restSeconds: lastBlock?.restSeconds ?? options?.defaultRestSeconds ?? 120,
    sets,
    notes: exercise.notes,
  };
}

export async function startSessionFromTemplate(
  templateId: 'upper' | 'lower' | 'arms' | 'custom',
  defaultRestSeconds?: number
): Promise<WorkoutSession> {
  await ensureSeeded();

  return db.transaction('rw', db.exercises, db.templates, db.sessions, async () => {
    const existingActive = await db.sessions.where('status').equals('active').first();
    if (existingActive) {
      return existingActive;
    }

    const titleMap: Record<'upper' | 'lower' | 'arms' | 'custom', string> = {
      upper: 'Upper Session',
      lower: 'Lower Session',
      arms: 'Arms Session',
      custom: 'Custom Session',
    };

    const blocks: WorkoutExerciseBlock[] = [];
    const completedSessions = await db.sessions
      .where('status')
      .equals('completed')
      .toArray();

    if (templateId !== 'custom') {
      const template = await db.templates.get(templateId);
      if (template) {
        for (const exerciseId of template.defaultExerciseIds) {
          const exercise = await db.exercises.get(exerciseId);
          if (exercise) {
            const block = await buildExerciseBlock(exercise, {
              completedSessions,
              defaultRestSeconds,
            });
            blocks.push(block);
          }
        }
      }
    }

    const session: WorkoutSession = {
      id: createId('session'),
      templateId,
      title: titleMap[templateId],
      startedAt: new Date().toISOString(),
      status: 'active',
      blocks,
    };

    await db.sessions.put(session);
    return session;
  });
}

async function resolveOrCreateExercise(
  targetQueryOrExerciseId: string,
  fallbackCategory: Category,
  fallbackWorkingSets: number,
  overrideUnilateral?: boolean
): Promise<Exercise> {
  const trimmed = targetQueryOrExerciseId.trim().slice(0, MAX_EXERCISE_NAME_LENGTH);
  if (!trimmed) {
    throw new Error('Exercise name or ID cannot be empty');
  }

  const allExercises = await db.exercises.toArray();
  const lowerQuery = trimmed.toLowerCase();

  const existing =
    allExercises.find((ex) => ex.id === trimmed) ??
    allExercises.find((ex) => ex.id.toLowerCase() === lowerQuery) ??
    allExercises.find((ex) => ex.name.trim().toLowerCase() === lowerQuery);

  if (existing) {
    return existing;
  }

  const newExercise: Exercise = {
    id: slugifyExerciseId(trimmed),
    name: trimmed,
    category: fallbackCategory,
    loadMode: 'standard',
    isUnilateral: overrideUnilateral ?? false,
    defaultWorkingSets: fallbackWorkingSets,
    targetRepMax: 8,
    defaultIncrementKg: 2.5,
    suggestedSwapIds: [],
    createdAt: new Date().toISOString(),
  };

  await db.exercises.put(newExercise);
  return newExercise;
}

export async function swapExerciseInSessionBlock(
  sessionId: string,
  blockId: string,
  targetQueryOrExerciseId: string,
  overrideUnilateral?: boolean,
  defaultRestSeconds?: number
): Promise<WorkoutSession> {
  return db.transaction('rw', db.exercises, db.sessions, async () => {
    const session = await db.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const blockIndex = session.blocks.findIndex((b) => b.id === blockId);
    if (blockIndex === -1) {
      throw new Error(`Exercise block not found: ${blockId}`);
    }

    const currentBlock = session.blocks[blockIndex];
    const fallbackCategory: Category =
      session.templateId === 'custom' ? 'upper' : session.templateId;
    const fallbackSetCount = currentBlock.sets.length > 0 ? currentBlock.sets.length : 3;

    const targetExercise = await resolveOrCreateExercise(
      targetQueryOrExerciseId,
      fallbackCategory,
      fallbackSetCount,
      overrideUnilateral
    );

    const replacementBlock = await buildExerciseBlock(targetExercise, {
      blockId: currentBlock.id,
      overrideUnilateral,
      swappedFromExerciseId:
        currentBlock.swappedFromExerciseId ?? currentBlock.exerciseId,
      fallbackSetCount,
      defaultRestSeconds,
    });

    const updatedBlocks = [...session.blocks];
    updatedBlocks[blockIndex] = replacementBlock;
    const updatedSession: WorkoutSession = { ...session, blocks: updatedBlocks };
    await db.sessions.put(updatedSession);
    return updatedSession;
  });
}

export async function setBlockUnilateralMode(
  sessionId: string,
  blockId: string,
  isUnilateral: boolean
): Promise<WorkoutSession> {
  return db.transaction('rw', db.sessions, async () => {
    const session = await db.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const blockIndex = session.blocks.findIndex((b) => b.id === blockId);
    if (blockIndex === -1) {
      throw new Error(`Exercise block not found: ${blockId}`);
    }

    const currentBlock = session.blocks[blockIndex];
    if (currentBlock.isUnilateral === isUnilateral) {
      return session;
    }

    const mappedSets: WorkoutSetLog[] = currentBlock.sets.map((set) => {
      if (isUnilateral) {
        const repVal =
          set.reps ?? set.repsLeft ?? set.repsRight ?? currentBlock.targetRepMax;
        const { reps: _omittedReps, ...rest } = set;
        return {
          ...rest,
          repsLeft: set.repsLeft ?? repVal,
          repsRight: set.repsRight ?? repVal,
        };
      } else {
        const left = set.repsLeft ?? set.reps ?? currentBlock.targetRepMax;
        const right = set.repsRight ?? set.reps ?? currentBlock.targetRepMax;
        const {
          repsLeft: _omittedLeft,
          repsRight: _omittedRight,
          ...rest
        } = set;
        return {
          ...rest,
          reps: Math.min(left, right),
        };
      }
    });

    const updatedBlock: WorkoutExerciseBlock = {
      ...currentBlock,
      isUnilateral,
      sets: mappedSets,
    };

    const updatedBlocks = [...session.blocks];
    updatedBlocks[blockIndex] = updatedBlock;
    const updatedSession: WorkoutSession = { ...session, blocks: updatedBlocks };
    await db.sessions.put(updatedSession);
    return updatedSession;
  });
}

export async function updateSetInBlock(
  sessionId: string,
  blockId: string,
  setId: string,
  patch: Partial<WorkoutSetLog>
): Promise<WorkoutSession> {
  return db.transaction('rw', db.sessions, async () => {
    const session = await db.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const blockIndex = session.blocks.findIndex((b) => b.id === blockId);
    if (blockIndex === -1) {
      throw new Error(`Exercise block not found: ${blockId}`);
    }

    const block = session.blocks[blockIndex];
    const updatedSets = block.sets.map((s) => {
      if (s.id !== setId) {
        return s;
      }
      const merged: WorkoutSetLog = { ...s, ...patch };
      merged.weightKg = sanitizeWeight(merged.weightKg, s.weightKg);
      if (merged.reps !== undefined) {
        merged.reps = sanitizeReps(merged.reps, s.reps ?? block.targetRepMax);
      }
      if (merged.repsLeft !== undefined) {
        merged.repsLeft = sanitizeReps(merged.repsLeft, s.repsLeft ?? block.targetRepMax);
      }
      if (merged.repsRight !== undefined) {
        merged.repsRight = sanitizeReps(merged.repsRight, s.repsRight ?? block.targetRepMax);
      }
      if (block.loadMode === 'plate_per_side') {
        merged.totalWeightKg = computeTotalWeightKg(
          merged.weightKg,
          block.loadMode,
          block.baseSledKg
        );
      }
      return merged;
    });

    const updatedBlocks = [...session.blocks];
    updatedBlocks[blockIndex] = {
      ...block,
      sets: updatedSets,
    };

    const updatedSession: WorkoutSession = { ...session, blocks: updatedBlocks };
    await db.sessions.put(updatedSession);
    return updatedSession;
  });
}

export async function addSetToBlock(
  sessionId: string,
  blockId: string
): Promise<WorkoutSession> {
  return db.transaction('rw', db.sessions, async () => {
    const session = await db.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const blockIndex = session.blocks.findIndex((b) => b.id === blockId);
    if (blockIndex === -1) {
      throw new Error(`Exercise block not found: ${blockId}`);
    }

    const block = session.blocks[blockIndex];
    const lastSet = block.sets[block.sets.length - 1];
    const weightKg = lastSet?.weightKg ?? 20;
    const totalWeightKg =
      block.loadMode === 'plate_per_side'
        ? computeTotalWeightKg(weightKg, block.loadMode, block.baseSledKg)
        : undefined;

    const newSet: WorkoutSetLog = block.isUnilateral
      ? {
        id: createId('set'),
        setNumber: block.sets.length + 1,
        tag: 'fail',
        weightKg,
        totalWeightKg,
        repsLeft: lastSet?.repsLeft ?? block.targetRepMax,
        repsRight: lastSet?.repsRight ?? block.targetRepMax,
        completed: false,
      }
      : {
        id: createId('set'),
        setNumber: block.sets.length + 1,
        tag: 'fail',
        weightKg,
        totalWeightKg,
        reps: lastSet?.reps ?? block.targetRepMax,
        completed: false,
      };

    const updatedBlocks = [...session.blocks];
    updatedBlocks[blockIndex] = {
      ...block,
      sets: [...block.sets, newSet],
    };

    const updatedSession: WorkoutSession = { ...session, blocks: updatedBlocks };
    await db.sessions.put(updatedSession);
    return updatedSession;
  });
}

export async function removeSetFromBlock(
  sessionId: string,
  blockId: string,
  setId: string
): Promise<WorkoutSession> {
  return db.transaction('rw', db.sessions, async () => {
    const session = await db.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const blockIndex = session.blocks.findIndex((b) => b.id === blockId);
    if (blockIndex === -1) {
      throw new Error(`Exercise block not found: ${blockId}`);
    }

    const block = session.blocks[blockIndex];
    if (block.sets.length <= 1) {
      return session;
    }

    const filteredSets = block.sets
      .filter((s) => s.id !== setId)
      .map((s, idx) => ({ ...s, setNumber: idx + 1 }));

    if (filteredSets.length === 0) {
      return session;
    }

    const updatedBlocks = [...session.blocks];
    updatedBlocks[blockIndex] = {
      ...block,
      sets: filteredSets,
    };

    const updatedSession: WorkoutSession = { ...session, blocks: updatedBlocks };
    await db.sessions.put(updatedSession);
    return updatedSession;
  });
}

export async function addExerciseBlockToSession(
  sessionId: string,
  targetQueryOrExerciseId: string,
  overrideUnilateral?: boolean,
  defaultRestSeconds?: number
): Promise<WorkoutSession> {
  return db.transaction('rw', db.exercises, db.sessions, async () => {
    const session = await db.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const fallbackCategory: Category =
      session.templateId === 'custom' ? 'upper' : session.templateId;

    const exercise = await resolveOrCreateExercise(
      targetQueryOrExerciseId,
      fallbackCategory,
      3,
      overrideUnilateral
    );

    const newBlock = await buildExerciseBlock(exercise, {
      overrideUnilateral,
      defaultRestSeconds,
    });

    const updatedBlocks = [...session.blocks, newBlock];
    const updatedSession: WorkoutSession = { ...session, blocks: updatedBlocks };
    await db.sessions.put(updatedSession);
    return updatedSession;
  });
}

export async function updateSessionNotes(
  sessionId: string,
  sessionNotes: string
): Promise<void> {
  const capped = sessionNotes.slice(0, MAX_NOTES_LENGTH);
  await db.transaction('rw', db.sessions, async () => {
    const existing = await db.sessions.get(sessionId);
    if (!existing) return;
    await db.sessions.update(sessionId, { sessionNotes: capped });
  });
}

export async function completeWorkoutSession(
  sessionId: string,
  sessionNotes?: string
): Promise<WorkoutSession> {
  return db.transaction('rw', db.sessions, async () => {
    const session = await db.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const completedAt = new Date().toISOString();
    const rawNotes = sessionNotes !== undefined ? sessionNotes : session.sessionNotes;
    const resolvedNotes =
      rawNotes !== undefined ? rawNotes.slice(0, MAX_NOTES_LENGTH) : undefined;

    const updatedSession: WorkoutSession = {
      ...session,
      status: 'completed',
      completedAt,
      sessionNotes: resolvedNotes,
    };
    await db.sessions.put(updatedSession);
    return updatedSession;
  });
}
