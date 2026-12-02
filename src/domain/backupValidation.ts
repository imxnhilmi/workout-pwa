import type { Category, LoadMode, SetTag } from '../types/workout';

const VALID_CATEGORIES = new Set<Category>(['upper', 'lower', 'arms']);
const VALID_LOAD_MODES = new Set<LoadMode>([
  'standard',
  'plate_per_side',
  'per_side_only',
  'assisted_bw',
]);
const VALID_SET_TAGS = new Set<SetTag>(['warmup', 'rir2', 'rir1', 'fail', 'dropset']);
const VALID_TEMPLATE_IDS = new Set(['upper', 'lower', 'arms', 'custom']);
const VALID_DEFAULT_TEMPLATE_IDS = new Set(['upper', 'lower', 'arms']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const MAX_WEIGHT_KG = 2000;
export const MAX_REPS = 1000;
export const MAX_EXERCISE_NAME_LENGTH = 120;
export const MAX_NOTES_LENGTH = 5000;
export const MAX_BACKUP_EXERCISES = 2000;
export const MAX_BACKUP_SESSIONS = 10_000;
export const MAX_BACKUP_TEMPLATES = 50;
export const MAX_BLOCKS_PER_SESSION = 100;
export const MAX_SETS_PER_BLOCK = 100;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSafeId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 128 &&
    !FORBIDDEN_KEYS.has(value)
  );
}

function isFiniteNonNeg(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
}

function isSafeInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isIsoLikeString(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 10 &&
    value.length <= 64 &&
    Number.isFinite(Date.parse(value))
  );
}

export function isValidBackupPayload(data: unknown): boolean {
  if (!isPlainObject(data)) {
    return false;
  }
  if (data.version !== 1) {
    return false;
  }
  if (data.exportedAt !== undefined && !isIsoLikeString(data.exportedAt)) {
    return false;
  }
  if (!Array.isArray(data.exercises) || !Array.isArray(data.sessions)) {
    return false;
  }
  if (
    data.exercises.length > MAX_BACKUP_EXERCISES ||
    data.sessions.length > MAX_BACKUP_SESSIONS
  ) {
    return false;
  }
  if (
    data.templates !== undefined &&
    (!Array.isArray(data.templates) || data.templates.length > MAX_BACKUP_TEMPLATES)
  ) {
    return false;
  }

  for (const ex of data.exercises) {
    if (!isPlainObject(ex)) return false;
    if (
      !isSafeId(ex.id) ||
      typeof ex.name !== 'string' ||
      ex.name.trim().length === 0 ||
      ex.name.length > MAX_EXERCISE_NAME_LENGTH ||
      !VALID_CATEGORIES.has(ex.category as Category) ||
      !VALID_LOAD_MODES.has(ex.loadMode as LoadMode) ||
      typeof ex.isUnilateral !== 'boolean' ||
      !isSafeInt(ex.defaultWorkingSets, 0, 100) ||
      !isSafeInt(ex.targetRepMax, 0, MAX_REPS) ||
      !isFiniteNonNeg(ex.defaultIncrementKg, 200) ||
      !Array.isArray(ex.suggestedSwapIds) ||
      ex.suggestedSwapIds.length > 100 ||
      !ex.suggestedSwapIds.every(isSafeId) ||
      (ex.baseSledKg !== undefined && !isFiniteNonNeg(ex.baseSledKg, 500)) ||
      (ex.notes !== undefined &&
        (typeof ex.notes !== 'string' || ex.notes.length > MAX_NOTES_LENGTH)) ||
      !isIsoLikeString(ex.createdAt)
    ) {
      return false;
    }
  }

  if (Array.isArray(data.templates)) {
    for (const tmpl of data.templates) {
      if (!isPlainObject(tmpl)) return false;
      if (
        typeof tmpl.id !== 'string' ||
        !VALID_DEFAULT_TEMPLATE_IDS.has(tmpl.id) ||
        typeof tmpl.name !== 'string' ||
        tmpl.name.trim().length === 0 ||
        tmpl.name.length > 120 ||
        !Array.isArray(tmpl.defaultExerciseIds) ||
        tmpl.defaultExerciseIds.length > 100 ||
        !tmpl.defaultExerciseIds.every(isSafeId)
      ) {
        return false;
      }
    }
  }

  for (const sess of data.sessions) {
    if (!isPlainObject(sess)) return false;
    if (
      !isSafeId(sess.id) ||
      typeof sess.templateId !== 'string' ||
      !VALID_TEMPLATE_IDS.has(sess.templateId) ||
      typeof sess.title !== 'string' ||
      sess.title.trim().length === 0 ||
      sess.title.length > 120 ||
      !isIsoLikeString(sess.startedAt) ||
      (sess.completedAt !== undefined && !isIsoLikeString(sess.completedAt)) ||
      (sess.status !== 'active' && sess.status !== 'completed') ||
      (sess.sessionNotes !== undefined &&
        (typeof sess.sessionNotes !== 'string' ||
          sess.sessionNotes.length > MAX_NOTES_LENGTH)) ||
      !Array.isArray(sess.blocks) ||
      sess.blocks.length > MAX_BLOCKS_PER_SESSION
    ) {
      return false;
    }

    for (const blk of sess.blocks) {
      if (!isPlainObject(blk)) return false;
      if (
        !isSafeId(blk.id) ||
        !isSafeId(blk.exerciseId) ||
        typeof blk.exerciseName !== 'string' ||
        blk.exerciseName.trim().length === 0 ||
        blk.exerciseName.length > MAX_EXERCISE_NAME_LENGTH ||
        (blk.swappedFromExerciseId !== undefined && !isSafeId(blk.swappedFromExerciseId)) ||
        !VALID_LOAD_MODES.has(blk.loadMode as LoadMode) ||
        (blk.baseSledKg !== undefined && !isFiniteNonNeg(blk.baseSledKg, 500)) ||
        typeof blk.isUnilateral !== 'boolean' ||
        !isSafeInt(blk.targetRepMax, 0, MAX_REPS) ||
        !isSafeInt(blk.restSeconds, 0, 3600) ||
        (blk.notes !== undefined &&
          (typeof blk.notes !== 'string' || blk.notes.length > MAX_NOTES_LENGTH)) ||
        !Array.isArray(blk.sets) ||
        blk.sets.length > MAX_SETS_PER_BLOCK
      ) {
        return false;
      }

      for (const set of blk.sets) {
        if (!isPlainObject(set)) return false;
        if (
          !isSafeId(set.id) ||
          !isSafeInt(set.setNumber, 1, MAX_SETS_PER_BLOCK) ||
          !VALID_SET_TAGS.has(set.tag as SetTag) ||
          !isFiniteNonNeg(set.weightKg, MAX_WEIGHT_KG) ||
          (set.totalWeightKg !== undefined &&
            !isFiniteNonNeg(set.totalWeightKg, MAX_WEIGHT_KG * 2 + 500)) ||
          (set.reps !== undefined && !isSafeInt(set.reps, 0, MAX_REPS)) ||
          (set.repsLeft !== undefined && !isSafeInt(set.repsLeft, 0, MAX_REPS)) ||
          (set.repsRight !== undefined && !isSafeInt(set.repsRight, 0, MAX_REPS)) ||
          typeof set.completed !== 'boolean'
        ) {
          return false;
        }
      }
    }
  }

  return true;
}
