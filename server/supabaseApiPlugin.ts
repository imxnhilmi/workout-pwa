import type { ServerResponse } from 'node:http';
import { loadEnv, type Plugin } from 'vite';
import {
  ACCESS_COOKIE_NAME,
  PayloadTooLargeError,
  clearAuthCookies,
  getBearerToken,
  isSecureRequest,
  parseCookies,
  readBoundedJsonBody,
  setApiSecurityHeaders,
  setAuthCookies,
  verifySameOrigin,
} from './apiSecurity.js';
import {
  getUserProfile,
  loginWithEmailPassword,
  logoutSupabaseSession,
  resolveSessionFromRequest,
  signupWithEmailPassword,
  upsertUserProfile,
  validateProfileInput,
} from './supabaseAuth.js';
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
  if (result.code === 'UNAUTHORIZED') return 401;
  if (result.code === 'NOT_CONFIGURED') return 503;
  if (result.code === 'INVALID_PAYLOAD') return 400;
  return 502;
}

export function supabaseApiVitePlugin(): Plugin {
  let serverEnv: Record<string, string> = {};

  return {
    name: 'supabase-api-plugin',
    configResolved(config) {
      serverEnv = loadEnv(config.mode, config.root, '');
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlPath = (req.url ?? '').split('?')[0];
        const isAuthPath = urlPath.startsWith('/api/auth/');
        const isSupabasePath = urlPath.startsWith('/api/supabase/');

        if (!isAuthPath && !isSupabasePath) {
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
        const secure = isSecureRequest(req, mergedEnv);

        if (isAuthPath) {
          const action = urlPath.slice('/api/auth/'.length);

          if (req.method === 'GET' && action === 'session') {
            if (!resolveSupabaseConfig(mergedEnv)) {
              return sendJson(res, 200, {
                configured: false,
                authenticated: false,
                user: null,
                profile: null,
              });
            }
            const session = await resolveSessionFromRequest(req, res, mergedEnv);
            if (!session) {
              return sendJson(res, 200, {
                configured: true,
                authenticated: false,
                user: null,
                profile: null,
              });
            }
            const profileRes = await getUserProfile(mergedEnv, session.accessToken, session.user);
            return sendJson(res, 200, {
              configured: true,
              authenticated: true,
              user: session.user,
              profile: profileRes.ok ? profileRes.profile : null,
              profileWarning: profileRes.ok ? undefined : profileRes.message,
            });
          }

          if (req.method === 'POST' && (action === 'signup' || action === 'login')) {
            const contentType = req.headers['content-type'] ?? '';
            if (!contentType.toLowerCase().includes('application/json')) {
              return sendJson(res, 415, {
                ok: false,
                message: 'Content-Type must be application/json.',
              });
            }
            try {
              const body = (await readBoundedJsonBody(req, 32 * 1024)) as Record<string, unknown>;
              const result =
                action === 'signup'
                  ? await signupWithEmailPassword(mergedEnv, body)
                  : await loginWithEmailPassword(mergedEnv, body);

              if (result.ok && result.accessToken && result.refreshToken) {
                setAuthCookies(res, result.accessToken, result.refreshToken, secure);
              }
              const { accessToken: _at, refreshToken: _rt, ...safeResult } = result;
              const status = result.ok
                ? 200
                : result.code === 'NOT_CONFIGURED'
                  ? 503
                  : result.code === 'INVALID_CREDENTIALS'
                    ? 401
                    : result.code === 'EMAIL_EXISTS'
                      ? 409
                      : 400;
              return sendJson(res, status, safeResult);
            } catch (err) {
              if (err instanceof PayloadTooLargeError) {
                return sendJson(res, 413, { ok: false, message: err.message });
              }
              return sendJson(res, 400, { ok: false, message: 'Invalid JSON request body.' });
            }
          }

          if (req.method === 'POST' && action === 'logout') {
            const cookies = parseCookies(req);
            const token = getBearerToken(req) ?? cookies[ACCESS_COOKIE_NAME] ?? null;
            await logoutSupabaseSession(mergedEnv, token);
            clearAuthCookies(res, secure);
            return sendJson(res, 200, { ok: true, message: 'Signed out.' });
          }

          if (action === 'profile' && (req.method === 'GET' || req.method === 'PUT')) {
            const session = await resolveSessionFromRequest(req, res, mergedEnv);
            if (!session) {
              return sendJson(res, 401, {
                ok: false,
                code: 'UNAUTHORIZED',
                message: 'Sign in required.',
              });
            }
            if (req.method === 'GET') {
              const profileRes = await getUserProfile(mergedEnv, session.accessToken, session.user);
              return sendJson(res, profileRes.ok ? 200 : 502, profileRes);
            }
            const contentType = req.headers['content-type'] ?? '';
            if (!contentType.toLowerCase().includes('application/json')) {
              return sendJson(res, 415, {
                ok: false,
                message: 'Content-Type must be application/json.',
              });
            }
            try {
              const body = await readBoundedJsonBody(req, 32 * 1024);
              const validated = validateProfileInput(body);
              if (!validated.ok) {
                return sendJson(res, 400, { ok: false, message: validated.message });
              }
              const saved = await upsertUserProfile(
                mergedEnv,
                session.accessToken,
                session.user,
                validated.value
              );
              return sendJson(res, saved.ok ? 200 : 502, saved);
            } catch (err) {
              if (err instanceof PayloadTooLargeError) {
                return sendJson(res, 413, { ok: false, message: err.message });
              }
              return sendJson(res, 400, { ok: false, message: 'Invalid JSON request body.' });
            }
          }

          return sendJson(res, 404, { ok: false, message: 'Unknown auth API route.' });
        }

        const isStatus = req.method === 'GET' && urlPath === '/api/supabase/status';
        const isPush = req.method === 'POST' && urlPath === '/api/supabase/push';
        const isPull = req.method === 'POST' && urlPath === '/api/supabase/pull';

        if (!isStatus && !isPush && !isPull) {
          return sendJson(res, 404, { ok: false, message: 'Unknown Supabase API route.' });
        }

        if (!resolveSupabaseConfig(mergedEnv)) {
          if (isStatus) {
            return sendJson(res, 200, getSupabaseStatusFromEnv(mergedEnv, false));
          }
          return sendJson(res, 503, {
            ok: false,
            code: 'NOT_CONFIGURED',
            message: 'Cloud sync is not configured on the server.',
          });
        }

        const session = await resolveSessionFromRequest(req, res, mergedEnv);

        if (isStatus) {
          return sendJson(
            res,
            200,
            getSupabaseStatusFromEnv(mergedEnv, Boolean(session), session?.user.id)
          );
        }

        if (!session) {
          return sendJson(res, 401, {
            ok: false,
            code: 'UNAUTHORIZED',
            message: 'Sign in required to sync workouts.',
          });
        }

        const authCtx = { userId: session.user.id, accessToken: session.accessToken };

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
            const result = await pushSnapshotToSupabase(mergedEnv, parsed.payload, authCtx);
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
          const result = await pullSnapshotFromSupabase(mergedEnv, authCtx);
          return sendJson(res, mapSyncResultStatus(result), result);
        }
      });
    },
  };
}
