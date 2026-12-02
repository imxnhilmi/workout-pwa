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

  const now = new Date().toISOString();
  const endpoint = `${config.url}/rest/v1/workout_snapshots?on_conflict=id`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildSupabaseHeaders(config.apiKey, auth.accessToken, {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      }),
      body: JSON.stringify({
        id: auth.userId,
        payload,
        updated_at: now,
      }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error('[supabaseSync] push failed', {
        status: res.status,
        detail: errText.slice(0, 300),
      });
      if (res.status === 401 || res.status === 403 || errText.includes('row-level security')) {
        return {
          ok: false,
          code: 'RLS_BLOCKED',
          message: 'Cloud sync write was rejected by storage policy.',
        };
      }
      if (res.status === 404 || errText.includes('PGRST205') || errText.includes('does not exist')) {
        return {
          ok: false,
          code: 'TABLE_MISSING',
          message: 'Cloud sync storage table is not initialized.',
        };
      }
      return {
        ok: false,
        code: 'UPSTREAM_ERROR',
        message: 'Cloud sync push failed. Please try again.',
      };
    }

    return {
      ok: true,
      message: 'Synced workout data to cloud.',
      syncedAt: now,
    };
  } catch (err) {
    console.error('[supabaseSync] push network error', err);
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

  const endpoint = `${config.url}/rest/v1/workout_snapshots?id=eq.${encodeURIComponent(
    auth.userId
  )}&select=payload,updated_at`;

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: buildSupabaseHeaders(config.apiKey, auth.accessToken),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error('[supabaseSync] pull failed', {
        status: res.status,
        detail: errText.slice(0, 300),
      });
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          code: 'RLS_BLOCKED',
          message: 'Cloud sync read was rejected by storage policy.',
        };
      }
      return {
        ok: false,
        code: res.status === 404 || errText.includes('PGRST205') ? 'TABLE_MISSING' : 'UPSTREAM_ERROR',
        message: 'Cloud sync pull failed. Please try again.',
      };
    }

    const rows = (await res.json()) as Array<{ payload: unknown; updated_at?: string }>;
    if (!Array.isArray(rows) || rows.length === 0 || !rows[0]?.payload) {
      return {
        ok: false,
        code: 'EMPTY',
        message: 'No cloud backup snapshot found yet.',
      };
    }

    if (!isValidBackupPayload(rows[0].payload)) {
      console.error('[supabaseSync] stored remote snapshot failed schema validation');
      return {
        ok: false,
        code: 'INVALID_PAYLOAD',
        message: 'Stored cloud snapshot is malformed and was rejected.',
      };
    }

    const parsedUpdatedAt = rows[0].updated_at ? Date.parse(rows[0].updated_at) : NaN;
    const normalizedSyncedAt = Number.isFinite(parsedUpdatedAt)
      ? new Date(parsedUpdatedAt).toISOString()
      : new Date().toISOString();

    return {
      ok: true,
      message: 'Pulled latest workout data from cloud.',
      payload: rows[0].payload,
      syncedAt: normalizedSyncedAt,
    };
  } catch (err) {
    console.error('[supabaseSync] pull network error', err);
    return {
      ok: false,
      code: 'UPSTREAM_ERROR',
      message: 'Unable to reach cloud sync service.',
    };
  }
}
