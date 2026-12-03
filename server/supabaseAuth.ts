import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthUser, ProfileUpdateInput, UserProfile } from '../src/types/auth';
import {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  clearAuthCookies,
  getBearerToken,
  isSecureRequest,
  parseCookies,
  setAuthCookies,
} from './apiSecurity.js';
import {
  UPSTREAM_TIMEOUT_MS,
  buildSupabaseHeaders,
  resolveSupabaseConfig,
} from './supabaseSync.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface VerifiedSession {
  user: AuthUser;
  accessToken: string;
}

export interface AuthActionResult {
  ok: boolean;
  authenticated?: boolean;
  needsEmailConfirmation?: boolean;
  code?:
    | 'NOT_CONFIGURED'
    | 'INVALID_INPUT'
    | 'INVALID_CREDENTIALS'
    | 'EMAIL_EXISTS'
    | 'TABLE_MISSING'
    | 'UNAUTHORIZED'
    | 'ERROR';
  message: string;
  user?: AuthUser;
  profile?: UserProfile;
  accessToken?: string;
  refreshToken?: string;
}

interface RawProfileRow {
  id: string;
  email: string;
  display_name?: string | null;
  default_rest_seconds?: number | null;
  bodyweight_kg?: number | string | null;
  training_goal?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

function mapProfileRow(row: RawProfileRow, fallbackUser: AuthUser): UserProfile {
  const bw =
    row.bodyweight_kg === null || row.bodyweight_kg === undefined || row.bodyweight_kg === ''
      ? null
      : Number(row.bodyweight_kg);

  return {
    id: row.id || fallbackUser.id,
    email: row.email || fallbackUser.email,
    displayName: typeof row.display_name === 'string' ? row.display_name : '',
    defaultRestSeconds:
      typeof row.default_rest_seconds === 'number' &&
      Number.isFinite(row.default_rest_seconds)
        ? row.default_rest_seconds
        : 120,
    bodyweightKg: bw !== null && Number.isFinite(bw) ? bw : null,
    trainingGoal: typeof row.training_goal === 'string' ? row.training_goal : '',
    createdAt: row.created_at ?? undefined,
    updatedAt: row.updated_at ?? undefined,
  };
}

function buildFallbackProfile(user: AuthUser, displayName = ''): UserProfile {
  return {
    id: user.id,
    email: user.email,
    displayName,
    defaultRestSeconds: 120,
    bodyweightKg: null,
    trainingGoal: '',
  };
}

export function validateEmailAndPassword(
  emailRaw: unknown,
  passwordRaw: unknown
): { ok: true; email: string; password: string } | { ok: false; message: string } {
  const email = typeof emailRaw === 'string' ? emailRaw.trim().toLowerCase() : '';
  const password = typeof passwordRaw === 'string' ? passwordRaw : '';

  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    return { ok: false, message: 'Enter a valid email address.' };
  }
  if (password.length < 8) {
    return { ok: false, message: 'Password must be at least 8 characters long.' };
  }
  if (password.length > 128) {
    return { ok: false, message: 'Password must be 128 characters or fewer.' };
  }
  return { ok: true, email, password };
}

export function validateProfileInput(
  raw: unknown
): { ok: true; value: ProfileUpdateInput } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'Invalid profile payload.' };
  }
  const obj = raw as Record<string, unknown>;

  const displayName =
    typeof obj.displayName === 'string' ? obj.displayName.trim() : '';
  if (displayName.length > 80) {
    return { ok: false, message: 'Display name must be 80 characters or fewer.' };
  }

  const defaultRestSeconds =
    typeof obj.defaultRestSeconds === 'number'
      ? Math.trunc(obj.defaultRestSeconds)
      : 120;
  if (
    !Number.isFinite(defaultRestSeconds) ||
    defaultRestSeconds < 30 ||
    defaultRestSeconds > 600
  ) {
    return { ok: false, message: 'Default rest timer must be between 30 and 600 seconds.' };
  }

  let bodyweightKg: number | null = null;
  if (obj.bodyweightKg !== null && obj.bodyweightKg !== undefined && obj.bodyweightKg !== '') {
    const parsedBw = Number(obj.bodyweightKg);
    if (!Number.isFinite(parsedBw) || parsedBw < 20 || parsedBw > 350) {
      return { ok: false, message: 'Bodyweight must be between 20 and 350 kg.' };
    }
    bodyweightKg = Math.round(parsedBw * 100) / 100;
  }

  const trainingGoal =
    typeof obj.trainingGoal === 'string' ? obj.trainingGoal.trim() : '';
  if (trainingGoal.length > 240) {
    return { ok: false, message: 'Training goal must be 240 characters or fewer.' };
  }

  return {
    ok: true,
    value: {
      displayName,
      defaultRestSeconds,
      bodyweightKg,
      trainingGoal,
    },
  };
}

async function fetchAuthUserByToken(
  url: string,
  apiKey: string,
  accessToken: string
): Promise<AuthUser | null> {
  try {
    const res = await fetch(`${url}/auth/v1/user`, {
      method: 'GET',
      headers: buildSupabaseHeaders(apiKey, accessToken),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { id?: string; email?: string };
    if (!data.id || !data.email) return null;
    return { id: data.id, email: data.email };
  } catch {
    return null;
  }
}

type RefreshSessionResult =
  | { ok: true; accessToken: string; refreshToken: string; user: AuthUser }
  | { ok: false; invalid: boolean };

const inFlightRefreshes = new Map<string, Promise<RefreshSessionResult>>();

async function executeRefreshSupabaseSession(
  url: string,
  apiKey: string,
  refreshToken: string
): Promise<RefreshSessionResult> {
  try {
    const res = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: buildSupabaseHeaders(apiKey),
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { ok: false, invalid: res.status === 400 || res.status === 401 };
    }
    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      user?: { id?: string; email?: string };
    };
    if (!data.access_token || !data.refresh_token || !data.user?.id || !data.user?.email) {
      return { ok: false, invalid: true };
    }
    return {
      ok: true,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      user: { id: data.user.id, email: data.user.email },
    };
  } catch {
    return { ok: false, invalid: false };
  }
}

function refreshSupabaseSession(
  url: string,
  apiKey: string,
  refreshToken: string
): Promise<RefreshSessionResult> {
  const existing = inFlightRefreshes.get(refreshToken);
  if (existing) {
    return existing;
  }
  const job = executeRefreshSupabaseSession(url, apiKey, refreshToken).finally(() => {
    inFlightRefreshes.delete(refreshToken);
  });
  inFlightRefreshes.set(refreshToken, job);
  return job;
}

export async function resolveSessionFromRequest(
  req: IncomingMessage,
  res: ServerResponse,
  env: Record<string, string | undefined>
): Promise<VerifiedSession | null> {
  const config = resolveSupabaseConfig(env);
  if (!config) return null;

  const secure = isSecureRequest(req, env);
  const cookies = parseCookies(req);
  const accessToken = getBearerToken(req) ?? cookies[ACCESS_COOKIE_NAME] ?? null;
  const refreshToken = cookies[REFRESH_COOKIE_NAME] ?? null;

  if (accessToken) {
    const user = await fetchAuthUserByToken(config.url, config.apiKey, accessToken);
    if (user) {
      return { user, accessToken };
    }
  }

  if (refreshToken) {
    const refreshed = await refreshSupabaseSession(config.url, config.apiKey, refreshToken);
    if (refreshed.ok) {
      setAuthCookies(res, refreshed.accessToken, refreshed.refreshToken, secure);
      return { user: refreshed.user, accessToken: refreshed.accessToken };
    }
    if (refreshed.invalid) {
      clearAuthCookies(res, secure);
    }
  }

  return null;
}

export async function getUserProfile(
  env: Record<string, string | undefined>,
  accessToken: string,
  user: AuthUser
): Promise<{ ok: true; profile: UserProfile } | { ok: false; code: 'TABLE_MISSING' | 'ERROR'; message: string }> {
  const config = resolveSupabaseConfig(env);
  if (!config) {
    return { ok: false, code: 'ERROR', message: 'Cloud service is not configured.' };
  }

  const endpoint = `${config.url}/rest/v1/user_profiles?id=eq.${encodeURIComponent(
    user.id
  )}&select=id,email,display_name,default_rest_seconds,bodyweight_kg,training_goal,created_at,updated_at`;

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: buildSupabaseHeaders(config.apiKey, accessToken),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error('[supabaseAuth] profile fetch failed', {
        status: res.status,
        detail: errText.slice(0, 300),
      });
      if (res.status === 404 || errText.includes('PGRST205') || errText.includes('does not exist')) {
        return {
          ok: false,
          code: 'TABLE_MISSING',
          message: 'Run the SQL migration in Supabase SQL Editor to create the user_profiles table.',
        };
      }
      return { ok: false, code: 'ERROR', message: 'Unable to load profile.' };
    }

    const rows = (await res.json()) as RawProfileRow[];
    if (Array.isArray(rows) && rows.length > 0) {
      return { ok: true, profile: mapProfileRow(rows[0], user) };
    }

    // Create default profile row on first access if trigger hasn't created one
    const created = await upsertUserProfile(
      env,
      accessToken,
      user,
      buildFallbackProfile(user)
    );
    return created.ok
      ? { ok: true, profile: created.profile }
      : { ok: true, profile: buildFallbackProfile(user) };
  } catch (err) {
    console.error('[supabaseAuth] profile fetch error', err);
    return { ok: false, code: 'ERROR', message: 'Unable to reach profile service.' };
  }
}

export async function upsertUserProfile(
  env: Record<string, string | undefined>,
  accessToken: string,
  user: AuthUser,
  input: ProfileUpdateInput
): Promise<{ ok: true; profile: UserProfile } | { ok: false; code: 'TABLE_MISSING' | 'ERROR'; message: string }> {
  const config = resolveSupabaseConfig(env);
  if (!config) {
    return { ok: false, code: 'ERROR', message: 'Cloud service is not configured.' };
  }

  const now = new Date().toISOString();
  const endpoint = `${config.url}/rest/v1/user_profiles?on_conflict=id`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildSupabaseHeaders(config.apiKey, accessToken, {
        Prefer: 'resolution=merge-duplicates,return=representation',
      }),
      body: JSON.stringify({
        id: user.id,
        email: user.email,
        display_name: input.displayName,
        default_rest_seconds: input.defaultRestSeconds,
        bodyweight_kg: input.bodyweightKg,
        training_goal: input.trainingGoal,
        updated_at: now,
      }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error('[supabaseAuth] profile upsert failed', {
        status: res.status,
        detail: errText.slice(0, 300),
      });
      if (res.status === 404 || errText.includes('PGRST205') || errText.includes('does not exist')) {
        return {
          ok: false,
          code: 'TABLE_MISSING',
          message: 'Run the SQL migration in Supabase SQL Editor to create the user_profiles table.',
        };
      }
      return { ok: false, code: 'ERROR', message: 'Unable to save profile changes.' };
    }

    const rows = (await res.json()) as RawProfileRow[];
    if (Array.isArray(rows) && rows.length > 0) {
      return { ok: true, profile: mapProfileRow(rows[0], user) };
    }

    return {
      ok: true,
      profile: {
        id: user.id,
        email: user.email,
        displayName: input.displayName,
        defaultRestSeconds: input.defaultRestSeconds,
        bodyweightKg: input.bodyweightKg,
        trainingGoal: input.trainingGoal,
        updatedAt: now,
      },
    };
  } catch (err) {
    console.error('[supabaseAuth] profile upsert error', err);
    return { ok: false, code: 'ERROR', message: 'Unable to reach profile service.' };
  }
}

export async function signupWithEmailPassword(
  env: Record<string, string | undefined>,
  body: Record<string, unknown>
): Promise<AuthActionResult> {
  const config = resolveSupabaseConfig(env);
  if (!config) {
    return {
      ok: false,
      code: 'NOT_CONFIGURED',
      message: 'Cloud authentication is not configured on the server.',
    };
  }

  const creds = validateEmailAndPassword(body.email, body.password);
  if (!creds.ok) {
    return { ok: false, code: 'INVALID_INPUT', message: creds.message };
  }

  const displayName =
    typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 80) : '';

  try {
    const res = await fetch(`${config.url}/auth/v1/signup`, {
      method: 'POST',
      headers: buildSupabaseHeaders(config.apiKey),
      body: JSON.stringify({
        email: creds.email,
        password: creds.password,
        data: { display_name: displayName },
      }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      user?: { id?: string; email?: string };
      id?: string;
      email?: string;
      msg?: string;
      error_description?: string;
      message?: string;
    };

    if (!res.ok) {
      const upstreamMsg = data.msg || data.error_description || data.message || '';
      const lower = upstreamMsg.toLowerCase();
      if (lower.includes('already registered') || lower.includes('already exists')) {
        return {
          ok: false,
          code: 'EMAIL_EXISTS',
          message: 'An account with this email already exists. Try signing in instead.',
        };
      }
      return {
        ok: false,
        code: 'ERROR',
        message: 'Could not create account. Check your email and password and try again.',
      };
    }

    const userId = data.user?.id ?? data.id;
    const userEmail = data.user?.email ?? data.email ?? creds.email;

    if (!data.access_token || !data.refresh_token || !userId) {
      return {
        ok: true,
        authenticated: false,
        needsEmailConfirmation: true,
        message: 'Account created. Check your email to confirm your address, then sign in.',
      };
    }

    const user: AuthUser = { id: userId, email: userEmail };
    const profileRes = await upsertUserProfile(env, data.access_token, user, {
      displayName,
      defaultRestSeconds: 120,
      bodyweightKg: null,
      trainingGoal: '',
    });

    return {
      ok: true,
      authenticated: true,
      user,
      profile: profileRes.ok ? profileRes.profile : buildFallbackProfile(user, displayName),
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      message: 'Account created and signed in.',
    };
  } catch (err) {
    console.error('[supabaseAuth] signup network error', err);
    return {
      ok: false,
      code: 'ERROR',
      message: 'Unable to reach authentication service.',
    };
  }
}

export async function loginWithEmailPassword(
  env: Record<string, string | undefined>,
  body: Record<string, unknown>
): Promise<AuthActionResult> {
  const config = resolveSupabaseConfig(env);
  if (!config) {
    return {
      ok: false,
      code: 'NOT_CONFIGURED',
      message: 'Cloud authentication is not configured on the server.',
    };
  }

  const creds = validateEmailAndPassword(body.email, body.password);
  if (!creds.ok) {
    return { ok: false, code: 'INVALID_INPUT', message: creds.message };
  }

  try {
    const res = await fetch(`${config.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: buildSupabaseHeaders(config.apiKey),
      body: JSON.stringify({
        email: creds.email,
        password: creds.password,
      }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      user?: { id?: string; email?: string; user_metadata?: { display_name?: string } };
      error_description?: string;
      msg?: string;
    };

    if (!res.ok || !data.access_token || !data.refresh_token || !data.user?.id || !data.user?.email) {
      const msg = (data.error_description || data.msg || '').toLowerCase();
      if (msg.includes('email not confirmed')) {
        return {
          ok: false,
          code: 'INVALID_CREDENTIALS',
          message: 'Please confirm your email address before signing in.',
        };
      }
      return {
        ok: false,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      };
    }

    const user: AuthUser = { id: data.user.id, email: data.user.email };
    const profileRes = await getUserProfile(env, data.access_token, user);

    return {
      ok: true,
      authenticated: true,
      user,
      profile: profileRes.ok
        ? profileRes.profile
        : buildFallbackProfile(user, data.user.user_metadata?.display_name ?? ''),
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      message: 'Signed in.',
    };
  } catch (err) {
    console.error('[supabaseAuth] login network error', err);
    return {
      ok: false,
      code: 'ERROR',
      message: 'Unable to reach authentication service.',
    };
  }
}

export async function logoutSupabaseSession(
  env: Record<string, string | undefined>,
  accessToken: string | null
): Promise<void> {
  if (!accessToken) return;
  const config = resolveSupabaseConfig(env);
  if (!config) return;
  try {
    await fetch(`${config.url}/auth/v1/logout`, {
      method: 'POST',
      headers: buildSupabaseHeaders(config.apiKey, accessToken),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Best-effort revoke
  }
}
