import 'fake-indexeddb/auto';
import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PayloadTooLargeError,
  readBoundedJsonBody,
  verifySameOrigin,
  verifySyncAuth,
} from '../../../server/apiSecurity';
import {
  getSupabaseStatusFromEnv,
  pushSnapshotToSupabase,
  resolveSupabaseConfig,
} from '../../../server/supabaseSync';
import { db, ensureSeeded } from '../../db/database';
import {
  clearSyncAuthToken,
  exportDatabasePayload,
  getSupabaseServerStatus,
  importDatabasePayload,
  setSyncAuthToken,
  shareOrDownloadBackupFile,
  syncWithSupabaseServer,
} from '../backupService';

describe('Backup, Restore & Server Security', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    clearSyncAuthToken();
    await db.delete();
    await db.open();
    await ensureSeeded();
  });

  it('exports full IndexedDB state to JSON and restores it cleanly into an empty database', async () => {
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

    // Session missing startedAt / status and block missing sets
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

    // Prototype pollution key in exercise ID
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

  it('sends Bearer auth token on Supabase requests and surfaces 401 unauthorized cleanly', async () => {
    setSyncAuthToken('my-strong-passphrase');

    const payload = await exportDatabasePayload();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({
          ok: false,
          code: 'UNAUTHORIZED',
          message: 'Valid sync passphrase required.',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ configured: true, message: 'Cloud sync is configured on the server.' }),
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

    const unauthorized = await getSupabaseServerStatus();
    expect(unauthorized.configured).toBe(false);
    expect(unauthorized.reason).toBe('unauthorized');

    const status = await getSupabaseServerStatus();
    expect(status.configured).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/supabase/status',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer my-strong-passphrase' }),
      })
    );

    const pushRes = await syncWithSupabaseServer('push');
    expect(pushRes.ok).toBe(true);

    await db.exercises.clear();
    const pullRes = await syncWithSupabaseServer('pull');
    expect(pullRes.ok).toBe(true);
    expect(await db.exercises.count()).toBe(payload.exercises.length);
  });

  it('enforces fail-closed auth in production, same-origin checks, and bounded request bodies', async () => {
    const fakeReq = (headers: Record<string, string>) => ({ headers } as IncomingMessage);

    // Fail closed in production when SYNC_AUTH_TOKEN is missing
    expect(verifySyncAuth(fakeReq({}), { NODE_ENV: 'production' })).toEqual({
      ok: false,
      reason: 'UNCONFIGURED_AUTH',
    });

    // Reject missing/wrong token when configured
    expect(
      verifySyncAuth(fakeReq({ authorization: 'Bearer wrong' }), {
        SYNC_AUTH_TOKEN: 'correct-token',
      })
    ).toEqual({ ok: false, reason: 'UNAUTHORIZED' });

    // Accept matching token
    expect(
      verifySyncAuth(fakeReq({ authorization: 'Bearer correct-token' }), {
        SYNC_AUTH_TOKEN: 'correct-token',
      })
    ).toEqual({ ok: true });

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

  it('validates Supabase URL/snapshotId and rejects invalid payloads without leaking secrets', async () => {
    expect(
      resolveSupabaseConfig({
        SUPABASE_URL: 'http://169.254.169.254',
        SUPABASE_API_KEY: 'key',
      })
    ).toBeNull();

    expect(
      resolveSupabaseConfig({
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_API_KEY: 'key',
        SUPABASE_SNAPSHOT_ID: 'bad/id?foo=1',
      })
    ).toBeNull();

    const statusActive = getSupabaseStatusFromEnv({
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_API_KEY: 'sb_secret_super_private',
    });
    expect(statusActive.configured).toBe(true);
    expect(statusActive.message).not.toContain('sb_secret_super_private');

    const badPush = await pushSnapshotToSupabase(
      { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_API_KEY: 'sb_secret_test' },
      { bad: true }
    );
    expect(badPush.ok).toBe(false);
    expect(badPush.code).toBe('INVALID_PAYLOAD');
  });
});
