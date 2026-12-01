import {
  getSupabaseServerStatus,
  importDatabasePayload,
  syncWithSupabaseServer,
} from './backupService';

export type AutoSyncState =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'pending'
  | 'offline'
  | 'local-only';

export interface AutoSyncStatus {
  state: AutoSyncState;
  lastSyncedAt: string | null;
  detail?: string;
}

interface StoredSyncMeta {
  lastSyncedAt: string | null;
  hasPendingLocalChanges: boolean;
}

const SYNC_META_KEY = 'gymlog_supabase_sync_meta_v1';

function readSyncMeta(): StoredSyncMeta {
  try {
    if (typeof localStorage === 'undefined') {
      return { lastSyncedAt: null, hasPendingLocalChanges: false };
    }
    const raw = localStorage.getItem(SYNC_META_KEY);
    if (!raw) {
      return { lastSyncedAt: null, hasPendingLocalChanges: false };
    }
    const parsed = JSON.parse(raw) as Partial<StoredSyncMeta>;
    return {
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
      hasPendingLocalChanges: Boolean(parsed.hasPendingLocalChanges),
    };
  } catch {
    return { lastSyncedAt: null, hasPendingLocalChanges: false };
  }
}

function writeSyncMeta(meta: StoredSyncMeta): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta));
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearAutoSyncMeta(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(SYNC_META_KEY);
    }
  } catch {
    // Ignore
  }
}

export function markPendingLocalChanges(): void {
  const current = readSyncMeta();
  writeSyncMeta({ ...current, hasPendingLocalChanges: true });
}

export function hasPendingLocalChanges(): boolean {
  return readSyncMeta().hasPendingLocalChanges;
}

async function fetchRemoteSnapshotRaw(): Promise<{
  ok: boolean;
  code?: string;
  message: string;
  syncedAt?: string;
  payload?: unknown;
}> {
  try {
    const response = await fetch('/api/supabase/pull', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    const data = (await response.json()) as {
      ok?: boolean;
      code?: string;
      message?: string;
      syncedAt?: string;
      payload?: unknown;
    };
    return {
      ok: Boolean(data.ok),
      code: data.code,
      message: data.message ?? '',
      syncedAt: data.syncedAt,
      payload: data.payload,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'ERROR',
      message: err instanceof Error ? err.message : 'Network error',
    };
  }
}

/**
 * Runs on app launch and on tab focus/reconnect:
 * 1. If offline or Supabase server env isn't configured, fails quietly without blocking.
 * 2. If local device has unsynced offline changes, pushes them first so nothing is lost.
 * 3. Otherwise pulls from Supabase:
 *    - If Supabase is empty (first run), automatically pushes the seeded local DB up.
 *    - If Supabase has a newer snapshot than lastSyncedAt, imports it and triggers onDataPulled.
 */
export async function runAutoSyncCycle(
  onDataPulled?: () => Promise<void> | void
): Promise<AutoSyncStatus> {
  const meta = readSyncMeta();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      state: meta.hasPendingLocalChanges ? 'pending' : 'offline',
      lastSyncedAt: meta.lastSyncedAt,
      detail: 'Offline — changes saved locally and will sync automatically.',
    };
  }

  const serverStatus = await getSupabaseServerStatus();
  if (!serverStatus.configured) {
    const isOfflineMsg = serverStatus.message.toLowerCase().includes('offline');
    return {
      state: meta.hasPendingLocalChanges ? 'pending' : isOfflineMsg ? 'offline' : 'local-only',
      lastSyncedAt: meta.lastSyncedAt,
      detail: serverStatus.message,
    };
  }

  // Push pending offline changes first so we never clobber local work
  if (meta.hasPendingLocalChanges) {
    return pushAutoSyncNow();
  }

  const remote = await fetchRemoteSnapshotRaw();

  if (!remote.ok) {
    // First time connecting an empty Supabase table -> automatically seed cloud from local DB
    if (remote.code === 'EMPTY') {
      return pushAutoSyncNow();
    }
    return {
      state: 'offline',
      lastSyncedAt: meta.lastSyncedAt,
      detail: remote.message || 'Could not reach Supabase.',
    };
  }

  const remoteTime = remote.syncedAt ?? null;
  const shouldImportRemote =
    Boolean(remote.payload) &&
    (!meta.lastSyncedAt || (remoteTime !== null && remoteTime > meta.lastSyncedAt));

  if (shouldImportRemote) {
    const serialized =
      typeof remote.payload === 'string'
        ? remote.payload
        : JSON.stringify(remote.payload);
    await importDatabasePayload(serialized);
    writeSyncMeta({
      lastSyncedAt: remoteTime ?? new Date().toISOString(),
      hasPendingLocalChanges: false,
    });
    if (onDataPulled) {
      await onDataPulled();
    }
    return {
      state: 'synced',
      lastSyncedAt: remoteTime ?? new Date().toISOString(),
      detail: 'Synced latest data from cloud.',
    };
  }

  writeSyncMeta({
    lastSyncedAt: remoteTime ?? meta.lastSyncedAt,
    hasPendingLocalChanges: false,
  });

  return {
    state: 'synced',
    lastSyncedAt: remoteTime ?? meta.lastSyncedAt,
    detail: 'Up to date with Supabase.',
  };
}

/**
 * Pushes current IndexedDB snapshot to Supabase and clears pending flag on success.
 */
export async function pushAutoSyncNow(): Promise<AutoSyncStatus> {
  const meta = readSyncMeta();
  markPendingLocalChanges();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      state: 'pending',
      lastSyncedAt: meta.lastSyncedAt,
      detail: 'Offline — queued for automatic sync when online.',
    };
  }

  const res = await syncWithSupabaseServer('push');
  if (res.ok) {
    const syncedAt = res.syncedAt ?? new Date().toISOString();
    writeSyncMeta({
      lastSyncedAt: syncedAt,
      hasPendingLocalChanges: false,
    });
    return {
      state: 'synced',
      lastSyncedAt: syncedAt,
      detail: res.message,
    };
  }

  const isNotConfigured = res.code === 'NOT_CONFIGURED';
  return {
    state: isNotConfigured ? 'local-only' : 'pending',
    lastSyncedAt: meta.lastSyncedAt,
    detail: res.message,
  };
}
