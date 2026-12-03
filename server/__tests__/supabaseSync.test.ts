import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from '../apiSecurity';
import { resolveSessionFromRequest } from '../supabaseAuth';
import {
  NORMALIZED_PULL_RPC,
  NORMALIZED_PUSH_RPC,
  pullSnapshotFromSupabase,
  pushSnapshotToSupabase,
  resolveSupabaseConfig,
} from '../supabaseSync';
import { DEFAULT_TEMPLATES, INITIAL_EXERCISES } from '../../src/db/seedData';
import { SAMPLE_HISTORY_SESSIONS } from '../../src/db/__tests__/seedFixtures';

const TEST_ENV = {
  SUPABASE_URL: 'https://demo.supabase.co',
  SUPABASE_API_KEY: 'sb_publishable_test_key',
};

const TEST_AUTH = {
  userId: '0e974d55-f36d-4145-9814-b6ad68548000',
  accessToken: 'header.payload.signature',
};

describe('Normalized Relational SQL Sync RPCs', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('pushes validated workout state to the atomic normalized RPC with user Bearer JWT', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => '2026-12-03T10:00:00.000Z',
    }));
    vi.stubGlobal('fetch', fetchMock);

    const payload = {
      version: 1,
      exportedAt: '2026-12-03T09:55:00.000Z',
      exercises: INITIAL_EXERCISES,
      templates: DEFAULT_TEMPLATES,
      sessions: SAMPLE_HISTORY_SESSIONS,
    };

    const res = await pushSnapshotToSupabase(TEST_ENV, payload, TEST_AUTH);
    expect(res.ok).toBe(true);
    expect(res.syncedAt).toBe('2026-12-03T10:00:00.000Z');
    expect(fetchMock).toHaveBeenCalledWith(
      `https://demo.supabase.co/rest/v1/rpc/${NORMALIZED_PUSH_RPC}`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          apikey: TEST_ENV.SUPABASE_API_KEY,
          Authorization: `Bearer ${TEST_AUTH.accessToken}`,
        }),
        body: JSON.stringify({ p_payload: payload }),
      })
    );
  });

  it('pulls reconstructed BackupPayload from the normalized RPC and validates schema', async () => {
    const reconstructedPayload = {
      version: 1,
      exportedAt: '2026-12-03T10:05:00.000Z',
      exercises: INITIAL_EXERCISES,
      templates: DEFAULT_TEMPLATES,
      sessions: SAMPLE_HISTORY_SESSIONS,
    };

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        syncedAt: '2026-12-03T10:05:00.000Z',
        payload: reconstructedPayload,
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await pullSnapshotFromSupabase(TEST_ENV, TEST_AUTH);
    expect(res.ok).toBe(true);
    expect(res.syncedAt).toBe('2026-12-03T10:05:00.000Z');
    expect(res.payload).toEqual(reconstructedPayload);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://demo.supabase.co/rest/v1/rpc/${NORMALIZED_PULL_RPC}`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({}),
      })
    );
  });

  it('returns EMPTY when the normalized pull RPC returns null for a brand-new user', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => null,
      }))
    );

    const res = await pullSnapshotFromSupabase(TEST_ENV, TEST_AUTH);
    expect(res.ok).toBe(false);
    expect(res.code).toBe('EMPTY');
  });

  it('maps PGRST202 missing RPC to TABLE_MISSING and 42501/403 to RLS_BLOCKED', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 404,
        text: async () => '{"code":"PGRST202","message":"Could not find the function"}',
      }))
    );

    const missing = await pullSnapshotFromSupabase(TEST_ENV, TEST_AUTH);
    expect(missing.ok).toBe(false);
    expect(missing.code).toBe('TABLE_MISSING');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 403,
        text: async () => '{"code":"42501","message":"permission denied"}',
      }))
    );

    const rls = await pushSnapshotToSupabase(
      TEST_ENV,
      { version: 1, exercises: [], templates: [], sessions: [] },
      TEST_AUTH
    );
    expect(rls.ok).toBe(false);
    expect(rls.code).toBe('RLS_BLOCKED');
  });

  it('rejects malformed reconstructed payloads returned from the pull RPC', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          syncedAt: '2026-12-03T10:05:00.000Z',
          payload: { version: 99, bad: true },
        }),
      }))
    );

    const res = await pullSnapshotFromSupabase(TEST_ENV, TEST_AUTH);
    expect(res.ok).toBe(false);
    expect(res.code).toBe('INVALID_PAYLOAD');
  });

  it('keeps SQL analytics mart views aligned with frontend calculation formulas', () => {
    const sqlPath = resolve(
      process.cwd(),
      'supabase/migrations/20261203_02_analytics_mart_views.sql'
    );
    const sql = readFileSync(sqlPath, 'utf8');

    // per_side_only must double weight_kg like computeTotalWeightKg
    expect(sql).toMatch(/when\s+b\.load_mode\s*=\s*'per_side_only'\s+then\s+st\.weight_kg\s*\*\s*2/i);
    // dropsets must be excluded from hit_rep_target_all_sets like isReadyToProgress
    expect(sql).toMatch(/filter\s*\(\s*where\s+tag\s*<>\s*'dropset'\s*\)/i);
    // 1-rep sets must not inflate Epley 1RM by (1 + 1/30)
    expect(sql).toMatch(/=\s*1\s+then/i);
    // assisted_bw volume must incorporate user_profiles.bodyweight_kg (0 when null)
    expect(sql).toMatch(/left\s+join\s+public\.user_profiles/i);
  });

  it('rejects SUPABASE_SERVICE_ROLE_KEY and SUPABASE_SECRET_KEY fallbacks in resolveSupabaseConfig', () => {
    expect(
      resolveSupabaseConfig({
        SUPABASE_URL: 'https://demo.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'eyJ.service.role',
      })
    ).toBeNull();

    expect(
      resolveSupabaseConfig({
        SUPABASE_URL: 'https://demo.supabase.co',
        SUPABASE_SECRET_KEY: 'sb_secret_xyz',
      })
    ).toBeNull();

    expect(
      resolveSupabaseConfig({
        SUPABASE_URL: 'https://demo.supabase.co',
        SUPABASE_ANON_KEY: 'sb_anon_xyz',
      })
    ).toEqual({
      url: 'https://demo.supabase.co',
      apiKey: 'sb_anon_xyz',
    });
  });

  it('coalesces concurrent refresh-token requests and does not clear cookies on transient 5xx errors', async () => {
    const makeReq = () =>
      ({
        headers: {
          cookie: `${ACCESS_COOKIE_NAME}=expired.jwt.token; ${REFRESH_COOKIE_NAME}=rt-single-use-1`,
        },
      }) as unknown as IncomingMessage;

    const makeRes = () => {
      const setHeader = vi.fn();
      return { setHeader } as unknown as ServerResponse & { setHeader: ReturnType<typeof vi.fn> };
    };

    let refreshCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/v1/user')) {
          return { ok: false, status: 401, json: async () => ({}) };
        }
        if (url.includes('/auth/v1/token?grant_type=refresh_token')) {
          refreshCalls += 1;
          // Simulate slight network latency so concurrent callers overlap
          await new Promise((r) => setTimeout(r, 20));
          if (refreshCalls > 1) {
            return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              access_token: 'new.access.jwt',
              refresh_token: 'rt-rotated-2',
              user: { id: TEST_AUTH.userId, email: 'lifter@example.com' },
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      })
    );

    const resA = makeRes();
    const resB = makeRes();
    const [sessA, sessB] = await Promise.all([
      resolveSessionFromRequest(makeReq(), resA, TEST_ENV),
      resolveSessionFromRequest(makeReq(), resB, TEST_ENV),
    ]);

    expect(refreshCalls).toBe(1);
    expect(sessA?.accessToken).toBe('new.access.jwt');
    expect(sessB?.accessToken).toBe('new.access.jwt');

    // Transient 503 during refresh must NOT clear auth cookies
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/v1/user')) {
          return { ok: false, status: 401, json: async () => ({}) };
        }
        return { ok: false, status: 503, json: async () => ({}) };
      })
    );

    const resTransient = makeRes();
    const sessTransient = await resolveSessionFromRequest(makeReq(), resTransient, TEST_ENV);
    expect(sessTransient).toBeNull();
    expect(resTransient.setHeader).not.toHaveBeenCalled();
  });
});
