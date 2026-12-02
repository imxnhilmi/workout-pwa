import type { IncomingMessage, ServerResponse } from 'node:http';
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
} from '../../server/apiSecurity.js';
import {
  getUserProfile,
  loginWithEmailPassword,
  logoutSupabaseSession,
  resolveSessionFromRequest,
  signupWithEmailPassword,
  upsertUserProfile,
  validateProfileInput,
} from '../../server/supabaseAuth.js';
import { resolveSupabaseConfig } from '../../server/supabaseSync.js';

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
  const secure = isSecureRequest(req, process.env);

  if (req.method === 'GET' && action === 'session') {
    const config = resolveSupabaseConfig(process.env);
    if (!config) {
      respond(res, 200, { configured: false, authenticated: false, user: null, profile: null });
      return;
    }
    const session = await resolveSessionFromRequest(req, res, process.env);
    if (!session) {
      respond(res, 200, { configured: true, authenticated: false, user: null, profile: null });
      return;
    }
    const profileRes = await getUserProfile(process.env, session.accessToken, session.user);
    respond(res, 200, {
      configured: true,
      authenticated: true,
      user: session.user,
      profile: profileRes.ok ? profileRes.profile : null,
      profileWarning: profileRes.ok ? undefined : profileRes.message,
    });
    return;
  }

  if (req.method === 'POST' && (action === 'signup' || action === 'login')) {
    const contentType = req.headers['content-type'] ?? '';
    if (!contentType.toLowerCase().includes('application/json')) {
      respond(res, 415, { ok: false, message: 'Content-Type must be application/json.' });
      return;
    }
    try {
      const body = (await readBoundedJsonBody(req, 32 * 1024)) as Record<string, unknown>;
      const result =
        action === 'signup'
          ? await signupWithEmailPassword(process.env, body)
          : await loginWithEmailPassword(process.env, body);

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
      respond(res, status, safeResult);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        respond(res, 413, { ok: false, message: err.message });
        return;
      }
      respond(res, 400, { ok: false, message: 'Invalid JSON request body.' });
    }
    return;
  }

  if (req.method === 'POST' && action === 'logout') {
    const cookies = parseCookies(req);
    const token = getBearerToken(req) ?? cookies[ACCESS_COOKIE_NAME] ?? null;
    await logoutSupabaseSession(process.env, token);
    clearAuthCookies(res, secure);
    respond(res, 200, { ok: true, message: 'Signed out.' });
    return;
  }

  if (action === 'profile' && (req.method === 'GET' || req.method === 'PUT')) {
    const session = await resolveSessionFromRequest(req, res, process.env);
    if (!session) {
      respond(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'Sign in required.' });
      return;
    }

    if (req.method === 'GET') {
      const profileRes = await getUserProfile(process.env, session.accessToken, session.user);
      respond(res, profileRes.ok ? 200 : 502, profileRes);
      return;
    }

    const contentType = req.headers['content-type'] ?? '';
    if (!contentType.toLowerCase().includes('application/json')) {
      respond(res, 415, { ok: false, message: 'Content-Type must be application/json.' });
      return;
    }

    try {
      const body = await readBoundedJsonBody(req, 32 * 1024);
      const validated = validateProfileInput(body);
      if (!validated.ok) {
        respond(res, 400, { ok: false, message: validated.message });
        return;
      }
      const saved = await upsertUserProfile(
        process.env,
        session.accessToken,
        session.user,
        validated.value
      );
      respond(res, saved.ok ? 200 : 502, saved);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        respond(res, 413, { ok: false, message: err.message });
        return;
      }
      respond(res, 400, { ok: false, message: 'Invalid JSON request body.' });
    }
    return;
  }

  respond(res, 404, { ok: false, message: 'Unknown auth API route.' });
}
