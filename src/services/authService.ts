import type { AuthSessionState, AuthUser, ProfileUpdateInput, UserProfile } from '../types/auth';
import { safeParseJson } from './backupService';

const LAST_USER_ID_KEY = 'gymlog_last_user_id_v1';

export function getLastSignedInUserId(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(LAST_USER_ID_KEY);
  } catch {
    return null;
  }
}

export function setLastSignedInUserId(userId: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (userId) {
      localStorage.setItem(LAST_USER_ID_KEY, userId);
    } else {
      localStorage.removeItem(LAST_USER_ID_KEY);
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export async function fetchAuthSession(): Promise<
  AuthSessionState & { profileWarning?: string }
> {
  try {
    const res = await fetch('/api/auth/session', {
      method: 'GET',
      credentials: 'same-origin',
    });
    const data = await safeParseJson<{
      configured?: boolean;
      authenticated?: boolean;
      user?: AuthUser | null;
      profile?: UserProfile | null;
      profileWarning?: string;
    }>(res);

    if (!res.ok || !data) {
      return {
        configured: false,
        authenticated: false,
        user: null,
        profile: null,
      };
    }

    return {
      configured: Boolean(data.configured),
      authenticated: Boolean(data.authenticated && data.user),
      user: data.user ?? null,
      profile: data.profile ?? null,
      profileWarning: data.profileWarning,
    };
  } catch {
    return {
      configured: false,
      authenticated: false,
      user: null,
      profile: null,
    };
  }
}

export interface AuthFormResponse {
  ok: boolean;
  authenticated?: boolean;
  needsEmailConfirmation?: boolean;
  message: string;
  user?: AuthUser;
  profile?: UserProfile;
}

export async function signUpWithEmail(input: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<AuthFormResponse> {
  try {
    const res = await fetch('/api/auth/signup', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await safeParseJson<AuthFormResponse>(res);
    if (!data) {
      return { ok: false, message: 'Unable to create account right now.' };
    }
    return data;
  } catch {
    return { ok: false, message: 'Network error while creating account.' };
  }
}

export async function loginWithEmail(input: {
  email: string;
  password: string;
}): Promise<AuthFormResponse> {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await safeParseJson<AuthFormResponse>(res);
    if (!data) {
      return { ok: false, message: 'Unable to sign in right now.' };
    }
    return data;
  } catch {
    return { ok: false, message: 'Network error while signing in.' };
  }
}

export async function logoutUser(): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
    const data = await safeParseJson<{ ok?: boolean; message?: string }>(res);
    return {
      ok: Boolean(data?.ok ?? res.ok),
      message: data?.message ?? 'Signed out.',
    };
  } catch {
    return { ok: true, message: 'Signed out locally.' };
  }
}

export async function saveUserProfile(
  input: ProfileUpdateInput
): Promise<{ ok: boolean; profile?: UserProfile; message: string }> {
  try {
    const res = await fetch('/api/auth/profile', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await safeParseJson<{
      ok?: boolean;
      profile?: UserProfile;
      message?: string;
    }>(res);

    if (!data || !data.ok || !data.profile) {
      return {
        ok: false,
        message: data?.message ?? 'Unable to save profile.',
      };
    }

    return {
      ok: true,
      profile: data.profile,
      message: 'Profile saved.',
    };
  } catch {
    return { ok: false, message: 'Network error while saving profile.' };
  }
}
