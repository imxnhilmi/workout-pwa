import { db } from '../db/database';
import { isValidBackupPayload as validateBackupSchema } from '../domain/backupValidation';
import type { Exercise, WorkoutSession, WorkoutTemplate } from '../types/workout';

export interface BackupPayload {
  version: 1;
  exportedAt: string;
  exercises: Exercise[];
  templates: WorkoutTemplate[];
  sessions: WorkoutSession[];
}

export async function safeParseJson<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function isValidBackupPayload(data: unknown): data is BackupPayload {
  return validateBackupSchema(data);
}

export async function exportDatabasePayload(): Promise<BackupPayload> {
  return db.transaction('r', db.exercises, db.templates, db.sessions, async () => {
    const [exercises, templates, sessions] = await Promise.all([
      db.exercises.toArray(),
      db.templates.toArray(),
      db.sessions.toArray(),
    ]);

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      exercises,
      templates,
      sessions,
    };
  });
}

export async function importDatabasePayload(
  jsonString: string
): Promise<{ exercisesCount: number; sessionsCount: number }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    throw new Error('Invalid backup format: file is not valid JSON');
  }

  if (!isValidBackupPayload(parsed)) {
    throw new Error('Invalid backup format: missing required workout collections or version');
  }

  await db.transaction('rw', db.exercises, db.templates, db.sessions, async () => {
    await db.exercises.clear();
    await db.sessions.clear();

    await db.exercises.bulkPut(parsed.exercises);
    if (Array.isArray(parsed.templates)) {
      await db.templates.clear();
      if (parsed.templates.length > 0) {
        await db.templates.bulkPut(parsed.templates);
      }
    }
    await db.sessions.bulkPut(parsed.sessions);
  });

  return {
    exercisesCount: parsed.exercises.length,
    sessionsCount: parsed.sessions.length,
  };
}

export async function shareOrDownloadBackupFile(): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const payload = await exportDatabasePayload();
  const jsonContent = JSON.stringify(payload, null, 2);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const fileName = `workout-backup-${dateStamp}.json`;

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    typeof navigator.share === 'function' &&
    typeof File !== 'undefined'
  ) {
    const file = new File([jsonContent], fileName, { type: 'application/json' });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          files: [file],
          title: 'Workout Tracker Backup',
          text: `Gym Workout Tracker backup (${dateStamp})`,
        });
        return 'shared';
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return 'cancelled';
        }
        throw err;
      }
    }
  }

  const blob = new Blob([jsonContent], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);

  return 'downloaded';
}

export interface SupabaseStatusResponse {
  configured: boolean;
  authenticated: boolean;
  userId?: string;
  message: string;
  reason?: 'unconfigured' | 'unauthorized' | 'offline' | 'error';
}

export async function getSupabaseServerStatus(): Promise<SupabaseStatusResponse> {
  try {
    const response = await fetch('/api/supabase/status', {
      credentials: 'same-origin',
    });
    const data = await safeParseJson<{
      configured?: boolean;
      authenticated?: boolean;
      userId?: string;
      code?: string;
      message?: string;
    }>(response);

    if (response.status === 401 || data?.code === 'UNAUTHORIZED') {
      return {
        configured: true,
        authenticated: false,
        reason: 'unauthorized',
        message: data?.message ?? 'Sign in to enable automatic cloud sync.',
      };
    }

    if (!response.ok || !data) {
      return {
        configured: false,
        authenticated: false,
        reason: response.status >= 500 ? 'offline' : 'error',
        message: 'Cloud sync endpoint is currently unavailable.',
      };
    }

    const configured = Boolean(data.configured);
    const authenticated = configured && Boolean(data.authenticated);

    return {
      configured,
      authenticated,
      userId: data.userId,
      reason: !configured ? 'unconfigured' : !authenticated ? 'unauthorized' : undefined,
      message:
        data.message ??
        (authenticated
          ? 'Cloud sync is active for your account.'
          : configured
            ? 'Sign in on the Profile tab to enable automatic cloud sync.'
            : 'Cloud sync is not configured on the server.'),
    };
  } catch {
    return {
      configured: false,
      authenticated: false,
      reason: 'offline',
      message: 'Cloud sync is unavailable while offline.',
    };
  }
}

export async function syncWithSupabaseServer(
  direction: 'push' | 'pull'
): Promise<{ ok: boolean; code?: string; message: string; syncedAt?: string; imported?: boolean }> {
  try {
    if (direction === 'push') {
      const payload = await exportDatabasePayload();
      const response = await fetch('/api/supabase/push', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload }),
      });
      const data = await safeParseJson<{
        ok?: boolean;
        code?: string;
        message?: string;
        syncedAt?: string;
      }>(response);

      if (response.status === 401 || data?.code === 'UNAUTHORIZED') {
        return {
          ok: false,
          code: 'UNAUTHORIZED',
          message: data?.message ?? 'Sign in required to sync workouts.',
        };
      }

      if (!data) {
        return {
          ok: false,
          code: 'ERROR',
          message: `Cloud sync push failed (${response.status}).`,
        };
      }

      return {
        ok: Boolean(data.ok),
        code: data.code,
        message:
          data.message ??
          (data.ok ? 'Synced workout data to cloud.' : 'Failed to push to cloud.'),
        syncedAt: data.syncedAt,
      };
    }

    const response = await fetch('/api/supabase/pull', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
    });
    const data = await safeParseJson<{
      ok?: boolean;
      code?: string;
      message?: string;
      syncedAt?: string;
      payload?: unknown;
    }>(response);

    if (response.status === 401 || data?.code === 'UNAUTHORIZED') {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: data?.message ?? 'Sign in required to sync workouts.',
      };
    }

    if (!data || !data.ok || !data.payload) {
      return {
        ok: false,
        code: data?.code ?? 'ERROR',
        message: data?.message ?? 'Failed to pull workout data from cloud.',
      };
    }

    const serialized =
      typeof data.payload === 'string' ? data.payload : JSON.stringify(data.payload);
    await importDatabasePayload(serialized);

    return {
      ok: true,
      message: data.message ?? 'Restored workout data from cloud.',
      syncedAt: data.syncedAt,
      imported: true,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'ERROR',
      message:
        err instanceof Error
          ? err.message
          : 'Network error while communicating with cloud sync endpoint.',
    };
  }
}
