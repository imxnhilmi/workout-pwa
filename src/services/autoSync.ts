import {
  buildSyncApiHeaders,
  getSupabaseServerStatus,
  importDatabasePayload,
  safeParseJson,
  syncWithSupabaseServer,
} from './backupService';

export type AutoSyncState =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'pending'
  | 'offline'
  | 'local-only'
  | 'auth-required';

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

let localMutationRevision = 0;
let inFlightSync: Promise<AutoSyncStatus> | null = null;

function parseTimestampMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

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
  localMutationRevision = 0;
  inFlightSync = null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(SYNC_META_KEY);
    }
  } catch {
    // Ignore
  }
}

export function markPendingLocalChanges(): void {
  localMutationRevision += 1;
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
      headers: buildSyncApiHeaders({ 'Content-Type': 'application/json' }),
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
        message: data?.message ?? 'Sync passphrase required.',
      };
    }

    if (!data) {
      return {
        ok: false,
        code: 'ERROR',
        message: `Unexpected server response (${response.status}).`,
      };
    }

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

async function executePushAutoSyncNow(): Promise<AutoSyncStatus> {
  const meta = readSyncMeta();
  if (!meta.hasPendingLocalChanges) {
    markPendingLocalChanges();
  }

  const pushRevision = localMutationRevision;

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
    const mutatedDuringPush = localMutationRevision !== pushRevision;
    writeSyncMeta({
      lastSyncedAt: syncedAt,
      hasPendingLocalChanges: mutatedDuringPush,
    });
    if (mutatedDuringPush) {
      return executePushAutoSyncNow();
    }
    return {
      state: 'synced',
      lastSyncedAt: syncedAt,
      detail: res.message,
    };
  }

  if (res.code === 'UNAUTHORIZED') {
    return {
      state: 'auth-required',
      lastSyncedAt: meta.lastSyncedAt,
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

async function executeAutoSyncCycle(
  onDataPulled?: () => Promise<void> | void
): Promise<AutoSyncStatus> {
  const startRevision = localMutationRevision;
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
    if (serverStatus.reason === 'unauthorized') {
      return {
        state: 'auth-required',
        lastSyncedAt: meta.lastSyncedAt,
        detail: serverStatus.message,
      };
    }
    return {
      state: meta.hasPendingLocalChanges
        ? 'pending'
        : serverStatus.reason === 'offline'
          ? 'offline'
          : 'local-only',
      lastSyncedAt: meta.lastSyncedAt,
      detail: serverStatus.message,
    };
  }

  // Push pending offline changes first so we never clobber local work
  if (meta.hasPendingLocalChanges || localMutationRevision !== startRevision) {
    return executePushAutoSyncNow();
  }

  const remote = await fetchRemoteSnapshotRaw();

  if (!remote.ok) {
    if (remote.code === 'UNAUTHORIZED') {
      return {
        state: 'auth-required',
        lastSyncedAt: meta.lastSyncedAt,
        detail: remote.message,
      };
    }
    // First time connecting an empty Supabase table -> seed cloud from local DB
    if (remote.code === 'EMPTY') {
      return executePushAutoSyncNow();
    }
    return {
      state: 'offline',
      lastSyncedAt: meta.lastSyncedAt,
      detail: remote.message || 'Could not reach cloud sync service.',
    };
  }

  // Abort import if local edits occurred while pull request was in flight
  if (localMutationRevision !== startRevision || hasPendingLocalChanges()) {
    return executePushAutoSyncNow();
  }

  const remoteMs = parseTimestampMs(remote.syncedAt);
  const localMs = parseTimestampMs(meta.lastSyncedAt);
  const shouldImportRemote =
    Boolean(remote.payload) &&
    (localMs === null || (remoteMs !== null && remoteMs > localMs));

  if (shouldImportRemote) {
    const serialized =
      typeof remote.payload === 'string'
        ? remote.payload
        : JSON.stringify(remote.payload);

    // Final check immediately before destructive IndexedDB import
    if (localMutationRevision !== startRevision || hasPendingLocalChanges()) {
      return executePushAutoSyncNow();
    }

    await importDatabasePayload(serialized);
    const normalizedAt =
      remoteMs !== null ? new Date(remoteMs).toISOString() : new Date().toISOString();
    writeSyncMeta({
      lastSyncedAt: normalizedAt,
      hasPendingLocalChanges: false,
    });
    if (onDataPulled) {
      await onDataPulled();
    }
    return {
      state: 'synced',
      lastSyncedAt: normalizedAt,
      detail: 'Synced latest data from cloud.',
    };
  }

  const normalizedAt =
    remoteMs !== null ? new Date(remoteMs).toISOString() : meta.lastSyncedAt;
  writeSyncMeta({
    lastSyncedAt: normalizedAt,
    hasPendingLocalChanges: false,
  });

  return {
    state: 'synced',
    lastSyncedAt: normalizedAt,
    detail: 'Up to date with cloud.',
  };
}

/**
 * Single-flight sync cycle on app launch, focus, or reconnect.
 */
export function runAutoSyncCycle(
  onDataPulled?: () => Promise<void> | void
): Promise<AutoSyncStatus> {
  if (inFlightSync) {
    return inFlightSync;
  }
  const job = executeAutoSyncCycle(onDataPulled).finally(() => {
    inFlightSync = null;
  });
  inFlightSync = job;
  return job;
}

/**
 * Single-flight push of current IndexedDB snapshot to Supabase.
 */
export function pushAutoSyncNow(): Promise<AutoSyncStatus> {
  if (inFlightSync) {
    return inFlightSync.then(() => pushAutoSyncNow());
  }
  const job = executePushAutoSyncNow().finally(() => {
    inFlightSync = null;
  });
  inFlightSync = job;
  return job;
}
