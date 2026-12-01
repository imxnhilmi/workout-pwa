export interface SupabaseEnvConfig {
  url: string;
  apiKey: string;
  snapshotId: string;
}

export interface SupabaseSyncResult {
  ok: boolean;
  code?: 'EMPTY' | 'NOT_CONFIGURED' | 'RLS_BLOCKED' | 'TABLE_MISSING' | 'ERROR';
  message: string;
  syncedAt?: string;
  payload?: unknown;
}

export function resolveSupabaseConfig(
  env: Record<string, string | undefined>
): SupabaseEnvConfig | null {
  const url = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const apiKey = (
    env.SUPABASE_SECRET_KEY ??
    env.SUPABASE_SERVICE_ROLE_KEY ??
    env.SUPABASE_API_KEY ??
    ''
  ).trim();
  const snapshotId = (env.SUPABASE_SNAPSHOT_ID ?? 'default').trim() || 'default';

  if (!url || !apiKey) {
    return null;
  }

  return { url, apiKey, snapshotId };
}

function buildSupabaseHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: apiKey,
    'Content-Type': 'application/json',
    ...extra,
  };

  // Legacy JWT keys (anon / service_role) use Authorization: Bearer;
  // new opaque sb_publishable_ / sb_secret_ keys authenticate via apikey header.
  if (apiKey.split('.').length === 3) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  return headers;
}

export function getSupabaseStatusFromEnv(env: Record<string, string | undefined>): {
  configured: boolean;
  message: string;
} {
  const config = resolveSupabaseConfig(env);
  if (!config) {
    return {
      configured: false,
      message:
        'Add SUPABASE_URL and SUPABASE_API_KEY (or SUPABASE_SECRET_KEY) to your server .env or Vercel Environment Variables to enable cloud sync.',
    };
  }
  return {
    configured: true,
    message: 'Supabase cloud sync is configured on the server.',
  };
}

export async function pushSnapshotToSupabase(
  env: Record<string, string | undefined>,
  payload: unknown
): Promise<SupabaseSyncResult> {
  const config = resolveSupabaseConfig(env);
  if (!config) {
    return {
      ok: false,
      code: 'NOT_CONFIGURED',
      message:
        'Server Supabase credentials (SUPABASE_URL, SUPABASE_API_KEY) are not configured.',
    };
  }

  if (!payload || typeof payload !== 'object') {
    return { ok: false, code: 'ERROR', message: 'Missing backup payload.' };
  }

  const now = new Date().toISOString();
  const endpoint = `${config.url}/rest/v1/workout_snapshots?on_conflict=id`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildSupabaseHeaders(config.apiKey, {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      }),
      body: JSON.stringify({
        id: config.snapshotId,
        payload,
        updated_at: now,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      if (res.status === 401 || res.status === 403 || errText.includes('row-level security')) {
        return {
          ok: false,
          code: 'RLS_BLOCKED',
          message:
            'Supabase blocked the write (RLS policy). Either use your sb_secret key in .env or add an RLS policy for workout_snapshots.',
        };
      }
      if (res.status === 404 || errText.includes('PGRST205') || errText.includes('does not exist')) {
        return {
          ok: false,
          code: 'TABLE_MISSING',
          message:
            'Table public.workout_snapshots was not found. Run the SQL table setup in your Supabase SQL Editor first.',
        };
      }
      return {
        ok: false,
        code: 'ERROR',
        message: `Supabase push failed (${res.status}): ${errText || res.statusText}`,
      };
    }

    return {
      ok: true,
      message: 'Synced workout data to Supabase.',
      syncedAt: now,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'ERROR',
      message: err instanceof Error ? err.message : 'Network error reaching Supabase.',
    };
  }
}

export async function pullSnapshotFromSupabase(
  env: Record<string, string | undefined>
): Promise<SupabaseSyncResult> {
  const config = resolveSupabaseConfig(env);
  if (!config) {
    return {
      ok: false,
      code: 'NOT_CONFIGURED',
      message:
        'Server Supabase credentials (SUPABASE_URL, SUPABASE_API_KEY) are not configured.',
    };
  }

  const endpoint = `${config.url}/rest/v1/workout_snapshots?id=eq.${encodeURIComponent(
    config.snapshotId
  )}&select=payload,updated_at`;

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: buildSupabaseHeaders(config.apiKey),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        code: res.status === 404 || errText.includes('PGRST205') ? 'TABLE_MISSING' : 'ERROR',
        message: `Supabase pull failed (${res.status}): ${errText || res.statusText}`,
      };
    }

    const rows = (await res.json()) as Array<{ payload: unknown; updated_at?: string }>;
    if (!Array.isArray(rows) || rows.length === 0 || !rows[0]?.payload) {
      return {
        ok: false,
        code: 'EMPTY',
        message: 'No backup snapshot found in Supabase yet. Push from a device first.',
      };
    }

    return {
      ok: true,
      message: 'Pulled latest workout data from Supabase.',
      payload: rows[0].payload,
      syncedAt: rows[0].updated_at ?? new Date().toISOString(),
    };
  } catch (err) {
    return {
      ok: false,
      code: 'ERROR',
      message: err instanceof Error ? err.message : 'Network error reaching Supabase.',
    };
  }
}
