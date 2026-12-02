import { isValidBackupPayload } from '../src/domain/backupValidation.js';

export interface SupabaseEnvConfig {
  url: string;
  apiKey: string;
}

export interface SupabaseAuthContext {
  userId: string;
  accessToken: string;
}

export interface SupabaseSyncResult {
  ok: boolean;
  code?:
    | 'EMPTY'
    | 'NOT_CONFIGURED'
    | 'UNAUTHORIZED'
    | 'RLS_BLOCKED'
    | 'TABLE_MISSING'
    | 'INVALID_PAYLOAD'
    | 'UPSTREAM_ERROR'
    | 'ERROR';
  message: string;
  syncedAt?: string;
  payload?: unknown;
}

const VALID_USER_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
export const UPSTREAM_TIMEOUT_MS = 10_000;

export const NORMALIZED_PUSH_RPC = 'sync_push_normalized_workout_state';
export const NORMALIZED_PULL_RPC = 'sync_pull_normalized_workout_state';

export function resolveSupabaseConfig(
  env: Record<string, string | undefined>
): SupabaseEnvConfig | null {
  const rawUrl = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const apiKey = (
    env.SUPABASE_API_KEY ??
    env.SUPABASE_ANON_KEY ??
    env.SUPABASE_SECRET_KEY ??
    env.SUPABASE_SERVICE_ROLE_KEY ??
    ''
  ).trim();

  if (!rawUrl || !apiKey) {
    return null;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return null;
  }

  const isLocalHost =
    parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1';
  if (parsedUrl.protocol !== 'https:' && !isLocalHost) {
    return null;
  }

  return { url: parsedUrl.origin, apiKey };
}

export function buildSupabaseHeaders(
  apiKey: string,
  userAccessToken?: string,
  extra?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: apiKey,
    'Content-Type': 'application/json',
    ...extra,
  };

  if (userAccessToken) {
    headers.Authorization = `Bearer ${userAccessToken}`;
  } else if (apiKey.split('.').length === 3) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  return headers;
}

export function getSupabaseStatusFromEnv(
  env: Record<string, string | undefined>,
  authenticated = false,
  userId?: string
): {
  configured: boolean;
  authenticated: boolean;
  userId?: string;
  message: string;
} {
  const config = resolveSupabaseConfig(env);
  if (!config) {
    return {
      configured: false,
      authenticated: false,
      message: 'Cloud sync is not configured on the server.',
    };
  }
  if (!authenticated) {
    return {
      configured: true,
      authenticated: false,
      message: 'Sign in on the Profile tab to enable automatic cloud sync.',
    };
  }
  return {
    configured: true,
    authenticated: true,
    userId,
    message: 'Cloud sync is active for your account.',
  };
}

function isMissingRpcOrTableError(status: number, errText: string): boolean {
  return (
    status === 404 ||
    errText.includes('PGRST202') ||
    errText.includes('PGRST205') ||
    errText.includes('does not exist')
  );
}

function isRlsOrPermissionError(status: number, errText: string): boolean {
  return (
    status === 401 ||
    status === 403 ||
    errText.includes('42501') ||
    errText.includes('row-level security') ||
    errText.includes('permission denied')
  );
}

export async function pushSnapshotToSupabase(
  env: Record<string, string | undefined>,
  payload: unknown,
  auth: SupabaseAuthContext
): Promise<SupabaseSyncResult> {
  const config = resolveSupabaseConfig(env);
  if (!config) {
    return {
      ok: false,
      code: 'NOT_CONFIGURED',
      message: 'Cloud sync is not configured on the server.',
    };
  }

  if (!auth.userId || !VALID_USER_ID_RE.test(auth.userId) || !auth.accessToken) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'Sign in required to sync workouts.',
    };
  }

  if (!isValidBackupPayload(payload)) {
    return {
      ok: false,
      code: 'INVALID_PAYLOAD',
      message: 'Backup payload failed schema validation.',
    };
  }

  const endpoint = `${config.url}/rest/v1/rpc/${NORMALIZED_PUSH_RPC}`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildSupabaseHeaders(config.apiKey, auth.accessToken),
      body: JSON.stringify({ p_payload: payload }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error('[supabaseSync] normalized push failed', {
        status: res.status,
        detail: errText.slice(0, 300),
      });
      if (isRlsOrPermissionError(res.status, errText)) {
        return {
          ok: false,
          code: 'RLS_BLOCKED',
          message: 'Cloud sync write was rejected by storage policy.',
        };
      }
      if (isMissingRpcOrTableError(res.status, errText)) {
        return {
          ok: false,
          code: 'TABLE_MISSING',
          message:
            'Normalized cloud sync schema is not initialized. Run migration 20261203_01_normalized_workout_schema.sql.',
        };
      }
      return {
        ok: false,
        code: 'UPSTREAM_ERROR',
        message: 'Cloud sync push failed. Please try again.',
      };
    }

    let rawSyncedAt: unknown = null;
    try {
      rawSyncedAt = await res.json();
    } catch {
      rawSyncedAt = null;
    }

    const parsedMs = typeof rawSyncedAt === 'string' ? Date.parse(rawSyncedAt) : NaN;
    const syncedAt = Number.isFinite(parsedMs)
      ? new Date(parsedMs).toISOString()
      : new Date().toISOString();

    return {
      ok: true,
      message: 'Synced workout data to normalized cloud tables.',
      syncedAt,
    };
  } catch (err) {
    console.error('[supabaseSync] normalized push network error', err);
    return {
      ok: false,
      code: 'UPSTREAM_ERROR',
      message: 'Unable to reach cloud sync service.',
    };
  }
}

export async function pullSnapshotFromSupabase(
  env: Record<string, string | undefined>,
  auth: SupabaseAuthContext
): Promise<SupabaseSyncResult> {
  const config = resolveSupabaseConfig(env);
  if (!config) {
    return {
      ok: false,
      code: 'NOT_CONFIGURED',
      message: 'Cloud sync is not configured on the server.',
    };
  }

  if (!auth.userId || !VALID_USER_ID_RE.test(auth.userId) || !auth.accessToken) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'Sign in required to sync workouts.',
    };
  }

  const endpoint = `${config.url}/rest/v1/rpc/${NORMALIZED_PULL_RPC}`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildSupabaseHeaders(config.apiKey, auth.accessToken),
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error('[supabaseSync] normalized pull failed', {
        status: res.status,
        detail: errText.slice(0, 300),
      });
      if (isRlsOrPermissionError(res.status, errText)) {
        return {
          ok: false,
          code: 'RLS_BLOCKED',
          message: 'Cloud sync read was rejected by storage policy.',
        };
      }
      if (isMissingRpcOrTableError(res.status, errText)) {
        return {
          ok: false,
          code: 'TABLE_MISSING',
          message:
            'Normalized cloud sync schema is not initialized. Run migration 20261203_01_normalized_workout_schema.sql.',
        };
      }
      return {
        ok: false,
        code: 'UPSTREAM_ERROR',
        message: 'Cloud sync pull failed. Please try again.',
      };
    }

    const data = (await res.json()) as {
      syncedAt?: string;
      payload?: unknown;
    } | null;

    if (!data || !data.payload) {
      return {
        ok: false,
        code: 'EMPTY',
        message: 'No cloud workout data found yet.',
      };
    }

    if (!isValidBackupPayload(data.payload)) {
      console.error('[supabaseSync] reconstructed remote payload failed schema validation');
      return {
        ok: false,
        code: 'INVALID_PAYLOAD',
        message: 'Stored cloud workout data is malformed and was rejected.',
      };
    }

    const parsedUpdatedAt = data.syncedAt ? Date.parse(data.syncedAt) : NaN;
    const normalizedSyncedAt = Number.isFinite(parsedUpdatedAt)
      ? new Date(parsedUpdatedAt).toISOString()
      : new Date().toISOString();

    return {
      ok: true,
      message: 'Pulled latest workout data from cloud.',
      payload: data.payload,
      syncedAt: normalizedSyncedAt,
    };
  } catch (err) {
    console.error('[supabaseSync] normalized pull network error', err);
    return {
      ok: false,
      code: 'UPSTREAM_ERROR',
      message: 'Unable to reach cloud sync service.',
    };
  }
}
