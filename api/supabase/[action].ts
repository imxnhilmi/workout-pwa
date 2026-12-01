import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  PayloadTooLargeError,
  readBoundedJsonBody,
  setApiSecurityHeaders,
  verifySameOrigin,
  verifySyncAuth,
} from '../../server/apiSecurity.js';
import {
  getSupabaseStatusFromEnv,
  pullSnapshotFromSupabase,
  pushSnapshotToSupabase,
  resolveSupabaseConfig,
  type SupabaseSyncResult,
} from '../../server/supabaseSync.js';

type VercelRequest = IncomingMessage & {
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

function respond(res: VercelResponse, statusCode: number, body: unknown): void {
  setApiSecurityHeaders(res);
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const statusRes = res.status(statusCode);
    if (typeof statusRes.json === 'function') {
      statusRes.json(body);
      return;
    }
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function mapSyncResultStatus(result: SupabaseSyncResult): number {
  if (result.ok) return 200;
  switch (result.code) {
    case 'EMPTY':
      return 200;
    case 'NOT_CONFIGURED':
      return 503;
    case 'INVALID_PAYLOAD':
      return 400;
    case 'RLS_BLOCKED':
    case 'TABLE_MISSING':
    case 'UPSTREAM_ERROR':
      return 502;
    default:
      return 500;
  }
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  if (!verifySameOrigin(req)) {
    respond(res, 403, { ok: false, code: 'FORBIDDEN', message: 'Cross-origin request rejected.' });
    return;
  }

  const actionParam = req.query?.action;
  const action = Array.isArray(actionParam) ? actionParam[0] : actionParam;

  const isKnownRoute =
    (req.method === 'GET' && action === 'status') ||
    (req.method === 'POST' && (action === 'push' || action === 'pull'));

  if (!isKnownRoute) {
    respond(res, 404, { ok: false, message: 'Unknown Supabase API route.' });
    return;
  }

  // If Supabase itself is not configured, report unconfigured cleanly without prompting for auth
  if (!resolveSupabaseConfig(process.env)) {
    if (req.method === 'GET' && action === 'status') {
      respond(res, 200, getSupabaseStatusFromEnv(process.env));
      return;
    }
    respond(res, 503, {
      ok: false,
      code: 'NOT_CONFIGURED',
      message: 'Cloud sync is not configured on the server.',
    });
    return;
  }

  const auth = verifySyncAuth(req, process.env);
  if (!auth.ok) {
    if (auth.reason === 'UNCONFIGURED_AUTH') {
      respond(res, 503, {
        ok: false,
        code: 'AUTH_NOT_CONFIGURED',
        message: 'Cloud sync authentication is not configured on the server.',
      });
      return;
    }
    respond(res, 401, {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'Valid sync passphrase required.',
    });
    return;
  }

  if (req.method === 'GET' && action === 'status') {
    respond(res, 200, getSupabaseStatusFromEnv(process.env));
    return;
  }

  if (req.method === 'POST' && action === 'push') {
    const contentType = req.headers['content-type'] ?? '';
    if (!contentType.toLowerCase().includes('application/json')) {
      respond(res, 415, {
        ok: false,
        code: 'INVALID_PAYLOAD',
        message: 'Content-Type must be application/json.',
      });
      return;
    }

    try {
      const body = (await readBoundedJsonBody(req)) as Record<string, unknown>;
      if (!body || typeof body !== 'object' || Array.isArray(body) || !('payload' in body)) {
        respond(res, 400, {
          ok: false,
          code: 'INVALID_PAYLOAD',
          message: 'Request body must include a valid "payload" object.',
        });
        return;
      }
      const result = await pushSnapshotToSupabase(process.env, body.payload);
      respond(res, mapSyncResultStatus(result), result);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        respond(res, 413, { ok: false, code: 'INVALID_PAYLOAD', message: err.message });
        return;
      }
      respond(res, 400, {
        ok: false,
        code: 'INVALID_PAYLOAD',
        message: 'Invalid JSON request body.',
      });
    }
    return;
  }

  if (req.method === 'POST' && action === 'pull') {
    const result = await pullSnapshotFromSupabase(process.env);
    respond(res, mapSyncResultStatus(result), result);
    return;
  }
}
