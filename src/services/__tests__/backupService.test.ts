import 'fake-indexeddb/auto';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACCESS_COOKIE_NAME,
  PayloadTooLargeError,
  REFRESH_COOKIE_NAME,
  clearAuthCookies,
  parseCookies,
  readBoundedJsonBody,
  setAuthCookies,
  verifySameOrigin,
} from '../../../server/apiSecurity';
import {
  validateEmailAndPassword,
  validateProfileInput,
} from '../../../server/supabaseAuth';
import {
  getSupabaseStatusFromEnv,
  pushSnapshotToSupabase,
  resolveSupabaseConfig,
} from '../../../server/supabaseSync';
import { db, ensureSeeded } from '../../db/database';
import { SAMPLE_HISTORY_SESSIONS } from '../../db/__tests__/seedFixtures';
import {
  exportDatabasePayload,
  getSupabaseServerStatus,
  importDatabasePayload,
  shareOrDownloadBackupFile,
  syncWithSupabaseServer,
} from '../backupService';

describe('Backup, Restore, Auth & Server Security', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await db.delete();
    await db.open();
    await ensureSeeded();
  });

  it('exports full IndexedDB state to JSON and restores it cleanly into an empty database', async () => {
    await db.sessions.bulkPut(SAMPLE_HISTORY_SESSIONS);
    const payload = await exportDatabasePayload();
    expect(payload.version).toBe(1);
    expect(payload.exercises.length).toBeGreaterThanOrEqual(24);
    expect(payload.templates.length).toBe(3);
    expect(payload.sessions.length).toBeGreaterThanOrEqual(3);

    await db.exercises.clear();
    await db.templates.clear();
    await db.sessions.clear();
    expect(await db.exercises.count()).toBe(0);

    const result = await importDatabasePayload(JSON.stringify(payload));
    expect(result.exercisesCount).toBe(payload.exercises.length);
    expect(result.sessionsCount).toBe(payload.sessions.length);
    expect(await db.exercises.count()).toBe(payload.exercises.length);
    expect(await db.templates.count()).toBe(payload.templates.length);
    expect(await db.sessions.count()).toBe(payload.sessions.length);
  });

  it('rejects malformed, incomplete, or prototype-polluting backup JSON without corrupting DB', async () => {
    const countBefore = await db.exercises.count();
    await expect(importDatabasePayload('{"invalid":true}')).rejects.toThrow(/Invalid backup format/);
    await expect(importDatabasePayload('not-json')).rejects.toThrow(/Invalid backup format/);

    const corruptedSessionPayload = JSON.stringify({
      version: 1,
      exercises: [
        {
          id: 'ex-1',
          name: 'Bench',
          category: 'upper',
          loadMode: 'standard',
          isUnilateral: false,
          defaultWorkingSets: 3,
          targetRepMax: 8,
          defaultIncrementKg: 2.5,
          suggestedSwapIds: [],
          createdAt: '2026-11-01T00:00:00.000Z',
        },
      ],
      sessions: [{ id: 's-1', blocks: [{ id: 'b-1' }] }],
    });
    await expect(importDatabasePayload(corruptedSessionPayload)).rejects.toThrow(
      /Invalid backup format/
    );

    const protoPayload = JSON.stringify({
      version: 1,
      exercises: [
        {
          id: '__proto__',
          name: 'Bad',
          category: 'upper',
          loadMode: 'standard',
          isUnilateral: false,
          defaultWorkingSets: 3,
          targetRepMax: 8,
          defaultIncrementKg: 2.5,
          suggestedSwapIds: [],
          createdAt: '2026-11-01T00:00:00.000Z',
        },
      ],
      sessions: [],
    });
    await expect(importDatabasePayload(protoPayload)).rejects.toThrow(/Invalid backup format/);

    expect(await db.exercises.count()).toBe(countBefore);
  });

  it('uses Web Share API and handles user AbortError cleanly', async () => {
    const shareMock = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new DOMException('User cancelled', 'AbortError'));
    const canShareMock = vi.fn().mockReturnValue(true);

    Object.defineProperty(navigator, 'canShare', {
      value: canShareMock,
      configurable: true,
    });
    Object.defineProperty(navigator, 'share', {
      value: shareMock,
      configurable: true,
    });

    const outcome = await shareOrDownloadBackupFile();
    expect(outcome).toBe('shared');
    expect(shareMock).toHaveBeenCalledTimes(1);

    const cancelled = await shareOrDownloadBackupFile();
    expect(cancelled).toBe('cancelled');
  });

  it('falls back to anchor file download and revokes object URL asynchronously', async () => {
    Object.defineProperty(navigator, 'canShare', {
      value: undefined,
      configurable: true,
    });
    Object.defineProperty(navigator, 'share', {
      value: undefined,
      configurable: true,
    });

    const createObjectURLMock = vi.fn().mockReturnValue('blob:workout-backup');
    const revokeObjectURLMock = vi.fn();
    URL.createObjectURL = createObjectURLMock;
    URL.revokeObjectURL = revokeObjectURLMock;

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const scheduledCallbacks: Array<() => void> = [];
    const realSetTimeout = globalThis.setTimeout;
    const setTimeoutSpy = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((fn: TimerHandler, delay?: number) => {
        if (delay === 1000 && typeof fn === 'function') {
          scheduledCallbacks.push(fn as () => void);
          return 0 as unknown as ReturnType<typeof setTimeout>;
        }
        return realSetTimeout(fn, delay);
      }) as typeof setTimeout);

    const outcome = await shareOrDownloadBackupFile();
    setTimeoutSpy.mockRestore();

    expect(outcome).toBe('downloaded');
    expect(createObjectURLMock).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLMock).not.toHaveBeenCalled();
    expect(scheduledCallbacks).toHaveLength(1);

    scheduledCallbacks[0]();
    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:workout-backup');
  });

  it('sends same-origin credentials on Supabase requests and surfaces guest/authenticated status cleanly', async () => {
    const payload = await exportDatabasePayload();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          configured: true,
          authenticated: false,
          message: 'Sign in on the Profile tab to enable automatic cloud sync.',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          configured: true,
          authenticated: true,
          userId: 'user-123',
          message: 'Cloud sync is active for your account.',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          message: 'Synced workout data to cloud.',
          syncedAt: '2026-12-01T10:00:00.000Z',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          message: 'Pulled latest workout data from cloud.',
          syncedAt: '2026-12-01T10:05:00.000Z',
          payload,
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const guestStatus = await getSupabaseServerStatus();
    expect(guestStatus.configured).toBe(true);
    expect(guestStatus.authenticated).toBe(false);

    const authedStatus = await getSupabaseServerStatus();
    expect(authedStatus.configured).toBe(true);
    expect(authedStatus.authenticated).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/supabase/status',
      expect.objectContaining({ credentials: 'same-origin' })
    );

    const pushRes = await syncWithSupabaseServer('push');
    expect(pushRes.ok).toBe(true);

    await db.exercises.clear();
    const pullRes = await syncWithSupabaseServer('pull');
    expect(pullRes.ok).toBe(true);
    expect(await db.exercises.count()).toBe(payload.exercises.length);
  });

  it('sets HttpOnly Secure auth cookies, parses cookies, checks same-origin, and bounds request bodies', async () => {
    const fakeReq = (headers: Record<string, string>) => ({ headers } as IncomingMessage);

    // Cookie round-trip and flags
    const setHeaderMock = vi.fn();
    const fakeRes = { setHeader: setHeaderMock } as unknown as ServerResponse;
    setAuthCookies(fakeRes, 'access.jwt.token', 'refresh-token-123', true);
    const cookieHeaders = setHeaderMock.mock.calls[0][1] as string[];
    expect(cookieHeaders).toHaveLength(2);
    expect(cookieHeaders[0]).toContain(`${ACCESS_COOKIE_NAME}=`);
    expect(cookieHeaders[0]).toContain('HttpOnly');
    expect(cookieHeaders[0]).toContain('SameSite=Lax');
    expect(cookieHeaders[0]).toContain('Secure');
    expect(cookieHeaders[1]).toContain(`${REFRESH_COOKIE_NAME}=`);

    const parsed = parseCookies(
      fakeReq({ cookie: `${ACCESS_COOKIE_NAME}=abc; ${REFRESH_COOKIE_NAME}=xyz` })
    );
    expect(parsed[ACCESS_COOKIE_NAME]).toBe('abc');
    expect(parsed[REFRESH_COOKIE_NAME]).toBe('xyz');

    clearAuthCookies(fakeRes, true);
    const clearedHeaders = setHeaderMock.mock.calls[1][1] as string[];
    expect(clearedHeaders[0]).toContain('Max-Age=0');

    // Same-origin verification
    expect(
      verifySameOrigin(fakeReq({ origin: 'https://evil.example', host: 'gymlog.vercel.app' }))
    ).toBe(false);
    expect(
      verifySameOrigin(fakeReq({ origin: 'https://gymlog.vercel.app', host: 'gymlog.vercel.app' }))
    ).toBe(true);

    // Bounded body parser rejects oversized stream
    const oversizedStream = Readable.from([Buffer.alloc(2048, 'a')]) as IncomingMessage;
    await expect(readBoundedJsonBody(oversizedStream, 1024)).rejects.toThrow(
      PayloadTooLargeError
    );
  });

  it('validates email/password, profile bounds, Supabase URL, and per-user auth context', async () => {
    expect(validateEmailAndPassword('not-an-email', 'password123').ok).toBe(false);
    expect(validateEmailAndPassword('user@example.com', 'short').ok).toBe(false);
    expect(validateEmailAndPassword('User@Example.com', 'validPass123')).toEqual({
      ok: true,
      email: 'user@example.com',
      password: 'validPass123',
    });

    expect(
      validateProfileInput({
        displayName: 'Alex',
        defaultRestSeconds: 15,
        bodyweightKg: 75,
        trainingGoal: 'Strength',
      }).ok
    ).toBe(false);
    expect(
      validateProfileInput({
        displayName: 'Alex',
        defaultRestSeconds: 120,
        bodyweightKg: 74.5,
        trainingGoal: 'Hypertrophy',
      })
    ).toEqual({
      ok: true,
      value: {
        displayName: 'Alex',
        defaultRestSeconds: 120,
        bodyweightKg: 74.5,
        trainingGoal: 'Hypertrophy',
      },
    });

    expect(
      resolveSupabaseConfig({
        SUPABASE_URL: 'http://169.254.169.254',
        SUPABASE_API_KEY: 'key',
      })
    ).toBeNull();

    const statusActive = getSupabaseStatusFromEnv(
      {
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_API_KEY: 'sb_publishable_test_value',
      },
      true,
      'user-123'
    );
    expect(statusActive.configured).toBe(true);
    expect(statusActive.authenticated).toBe(true);
    expect(statusActive.message).not.toContain('sb_publishable_test_value');

    const unauthPush = await pushSnapshotToSupabase(
      { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_API_KEY: 'sb_publishable_test' },
      { version: 1, exercises: [], sessions: [] },
      { userId: '', accessToken: '' }
    );
    expect(unauthPush.ok).toBe(false);
    expect(unauthPush.code).toBe('UNAUTHORIZED');

    const badPush = await pushSnapshotToSupabase(
      { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_API_KEY: 'sb_publishable_test' },
      { bad: true },
      { userId: 'user-123', accessToken: 'valid.jwt.token' }
    );
    expect(badPush.ok).toBe(false);
    expect(badPush.code).toBe('INVALID_PAYLOAD');
  });

  it('rejects non-integer smallint fields and setNumber < 1 in backup payload validation', async () => {
    const validPayload = await exportDatabasePayload();
    const baseSession = {
      id: 'sess-int-check',
      templateId: 'upper' as const,
      title: 'Upper Session',
      startedAt: '2026-11-10T09:00:00.000Z',
      status: 'completed' as const,
      blocks: [
        {
          id: 'blk-1',
          exerciseId: 'cable-chest-press',
          exerciseName: 'Cable Chest Press',
          loadMode: 'standard' as const,
          isUnilateral: false,
          targetRepMax: 8,
          restSeconds: 120,
          sets: [{ id: 's-1', setNumber: 1, tag: 'fail' as const, weightKg: 50, reps: 8, completed: true }],
        },
      ],
    };

    // setNumber: 0 violates SQL CHECK (set_number >= 1)
    const zeroSetNum = {
      ...validPayload,
      sessions: [
        {
          ...baseSession,
          blocks: [
            {
              ...baseSession.blocks[0],
              sets: [{ ...baseSession.blocks[0].sets[0], setNumber: 0 }],
            },
          ],
        },
      ],
    };
    await expect(importDatabasePayload(JSON.stringify(zeroSetNum))).rejects.toThrow(
      /Invalid backup format/
    );

    // Decimal reps violates Postgres smallint cast
    const decimalReps = {
      ...validPayload,
      sessions: [
        {
          ...baseSession,
          blocks: [
            {
              ...baseSession.blocks[0],
              sets: [{ ...baseSession.blocks[0].sets[0], reps: 8.5 }],
            },
          ],
        },
      ],
    };
    await expect(importDatabasePayload(JSON.stringify(decimalReps))).rejects.toThrow(
      /Invalid backup format/
    );

    // Decimal restSeconds violates Postgres smallint cast
    const decimalRest = {
      ...validPayload,
      sessions: [
        {
          ...baseSession,
          blocks: [{ ...baseSession.blocks[0], restSeconds: 90.5 }],
        },
      ],
    };
    await expect(importDatabasePayload(JSON.stringify(decimalRest))).rejects.toThrow(
      /Invalid backup format/
    );
  });
});
