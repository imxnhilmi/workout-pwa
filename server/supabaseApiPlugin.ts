import type { ServerResponse } from 'node:http';
import { loadEnv, type Plugin } from 'vite';
import {
  PayloadTooLargeError,
  readBoundedJsonBody,
  setApiSecurityHeaders,
  verifySameOrigin,
  verifySyncAuth,
} from './apiSecurity.js';
import {
  getSupabaseStatusFromEnv,
  pullSnapshotFromSupabase,
  pushSnapshotToSupabase,
  resolveSupabaseConfig,
  type SupabaseSyncResult,
} from './supabaseSync.js';

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  setApiSecurityHeaders(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function mapSyncResultStatus(result: SupabaseSyncResult): number {
  if (result.ok || result.code === 'EMPTY') return 200;
  if (result.code === 'NOT_CONFIGURED') return 503;
  if (result.code === 'INVALID_PAYLOAD') return 400;
  return 502;
}

export function supabaseApiVitePlugin(): Plugin {
  let serverEnv: Record<string, string> = {};

  return {
    name: 'supabase-api-plugin',
    configResolved(config) {
      // Load all .env vars strictly on the server (never exposed to client bundle)
      serverEnv = loadEnv(config.mode, config.root, '');
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlPath = (req.url ?? '').split('?')[0];
        if (!urlPath.startsWith('/api/supabase/')) {
          return next();
        }

        if (!verifySameOrigin(req)) {
          return sendJson(res, 403, {
            ok: false,
            code: 'FORBIDDEN',
            message: 'Cross-origin request rejected.',
          });
        }

        const mergedEnv: Record<string, string | undefined> = {
          ...serverEnv,
          ...process.env,
        };

        const isStatus = req.method === 'GET' && urlPath === '/api/supabase/status';
        const isPush = req.method === 'POST' && urlPath === '/api/supabase/push';
        const isPull = req.method === 'POST' && urlPath === '/api/supabase/pull';

        if (!isStatus && !isPush && !isPull) {
          return sendJson(res, 404, { ok: false, message: 'Unknown Supabase API route.' });
        }

        if (!resolveSupabaseConfig(mergedEnv)) {
          if (isStatus) {
            return sendJson(res, 200, getSupabaseStatusFromEnv(mergedEnv));
          }
          return sendJson(res, 503, {
            ok: false,
            code: 'NOT_CONFIGURED',
            message: 'Cloud sync is not configured on the server.',
          });
        }

        const auth = verifySyncAuth(req, mergedEnv);
        if (!auth.ok) {
          if (auth.reason === 'UNCONFIGURED_AUTH') {
            return sendJson(res, 503, {
              ok: false,
              code: 'AUTH_NOT_CONFIGURED',
              message: 'Cloud sync authentication is not configured on the server.',
            });
          }
          return sendJson(res, 401, {
            ok: false,
            code: 'UNAUTHORIZED',
            message: 'Valid sync passphrase required.',
          });
        }

        if (isStatus) {
          return sendJson(res, 200, getSupabaseStatusFromEnv(mergedEnv));
        }

        if (isPush) {
          const contentType = req.headers['content-type'] ?? '';
          if (!contentType.toLowerCase().includes('application/json')) {
            return sendJson(res, 415, {
              ok: false,
              code: 'INVALID_PAYLOAD',
              message: 'Content-Type must be application/json.',
            });
          }
          try {
            const parsed = (await readBoundedJsonBody(req)) as Record<string, unknown>;
            if (
              !parsed ||
              typeof parsed !== 'object' ||
              Array.isArray(parsed) ||
              !('payload' in parsed)
            ) {
              return sendJson(res, 400, {
                ok: false,
                code: 'INVALID_PAYLOAD',
                message: 'Request body must include a valid "payload" object.',
              });
            }
            const result = await pushSnapshotToSupabase(mergedEnv, parsed.payload);
            return sendJson(res, mapSyncResultStatus(result), result);
          } catch (err) {
            if (err instanceof PayloadTooLargeError) {
              return sendJson(res, 413, {
                ok: false,
                code: 'INVALID_PAYLOAD',
                message: err.message,
              });
            }
            return sendJson(res, 400, {
              ok: false,
              code: 'INVALID_PAYLOAD',
              message: 'Invalid JSON request body.',
            });
          }
        }

        if (isPull) {
          const result = await pullSnapshotFromSupabase(mergedEnv);
          return sendJson(res, mapSyncResultStatus(result), result);
        }
      });
    },
  };
}
