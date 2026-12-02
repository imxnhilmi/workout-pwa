import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, ensureSeeded } from '../../db/database';
import {
  clearAutoSyncMeta,
  hasPendingLocalChanges,
  markPendingLocalChanges,
  pushAutoSyncNow,
  runAutoSyncCycle,
} from '../autoSync';
import { exportDatabasePayload } from '../backupService';

describe('Automatic Supabase Sync Engine', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    clearAutoSyncMeta();
    await db.delete();
    await db.open();
    await ensureSeeded();
  });

  it('automatically pushes local seeded data when Supabase snapshot table is empty', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ configured: true, authenticated: true, message: 'Active' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: false, code: 'EMPTY', message: 'No snapshot yet' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          message: 'Synced workout data to cloud.',
          syncedAt: '2026-12-01T10:00:00.000Z',
        }),
      });

    vi.stubGlobal('fetch', fetchMock);

    const status = await runAutoSyncCycle();
    expect(status.state).toBe('synced');
    expect(status.lastSyncedAt).toBe('2026-12-01T10:00:00.000Z');
    expect(hasPendingLocalChanges()).toBe(false);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/supabase/push',
      expect.objectContaining({ method: 'POST', credentials: 'same-origin' })
    );
  });

  it('automatically pulls newer cloud data into IndexedDB on launch (including +00:00 timestamp formats)', async () => {
    const remotePayload = await exportDatabasePayload();
    remotePayload.exercises.push({
      id: 'remote-custom-press',
      name: 'Remote Custom Press',
      category: 'upper',
      loadMode: 'standard',
      isUnilateral: false,
      defaultWorkingSets: 3,
      targetRepMax: 8,
      defaultIncrementKg: 2.5,
      suggestedSwapIds: [],
      createdAt: '2026-12-01T11:00:00.000Z',
    });

    const onPulled = vi.fn();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ configured: true, authenticated: true, message: 'Active' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          syncedAt: '2026-12-01T11:05:00+00:00',
          payload: remotePayload,
        }),
      });

    vi.stubGlobal('fetch', fetchMock);

    const status = await runAutoSyncCycle(onPulled);
    expect(status.state).toBe('synced');
    expect(onPulled).toHaveBeenCalledTimes(1);
    const pulled = await db.exercises.get('remote-custom-press');
    expect(pulled?.name).toBe('Remote Custom Press');
  });

  it('pushes pending offline changes first on reconnect without pulling over them', async () => {
    markPendingLocalChanges();
    expect(hasPendingLocalChanges()).toBe(true);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ configured: true, authenticated: true, message: 'Active' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          message: 'Synced workout data to cloud.',
          syncedAt: '2026-12-01T12:00:00.000Z',
        }),
      });

    vi.stubGlobal('fetch', fetchMock);

    const status = await runAutoSyncCycle();
    expect(status.state).toBe('synced');
    expect(hasPendingLocalChanges()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/supabase/push',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('does NOT overwrite local edits made while a cloud pull is in flight', async () => {
    const staleRemotePayload = await exportDatabasePayload();

    let resolvePull!: (value: unknown) => void;
    const pullPromise = new Promise((resolve) => {
      resolvePull = resolve;
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ configured: true, authenticated: true, message: 'Active' }),
      })
      .mockReturnValueOnce(pullPromise)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          syncedAt: '2026-12-01T13:00:00.000Z',
          message: 'Synced',
        }),
      });

    vi.stubGlobal('fetch', fetchMock);

    const onPulled = vi.fn();
    const cyclePromise = runAutoSyncCycle(onPulled);

    await Promise.resolve();
    await Promise.resolve();

    await db.exercises.put({
      id: 'in-flight-local-exercise',
      name: 'In-Flight Local Exercise',
      category: 'upper',
      loadMode: 'standard',
      isUnilateral: false,
      defaultWorkingSets: 3,
      targetRepMax: 8,
      defaultIncrementKg: 2.5,
      suggestedSwapIds: [],
      createdAt: '2026-12-01T12:59:00.000Z',
    });
    markPendingLocalChanges();

    resolvePull({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        syncedAt: '2026-12-01T12:58:00.000Z',
        payload: staleRemotePayload,
      }),
    });

    const status = await cyclePromise;
    expect(status.state).toBe('synced');
    expect(onPulled).not.toHaveBeenCalled();
    const preserved = await db.exercises.get('in-flight-local-exercise');
    expect(preserved?.name).toBe('In-Flight Local Exercise');
  });

  it('re-pushes if another local mutation occurs while a push is already in flight', async () => {
    let resolveFirstPush!: (value: unknown) => void;
    const firstPushPromise = new Promise((resolve) => {
      resolveFirstPush = resolve;
    });

    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(firstPushPromise)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          syncedAt: '2026-12-01T14:00:05.000Z',
          message: 'Second push synced',
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const pushJob = pushAutoSyncNow();
    await Promise.resolve();
    await Promise.resolve();

    markPendingLocalChanges();

    resolveFirstPush({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        syncedAt: '2026-12-01T14:00:00.000Z',
        message: 'First push synced',
      }),
    });

    const status = await pushJob;
    expect(status.state).toBe('synced');
    expect(status.lastSyncedAt).toBe('2026-12-01T14:00:05.000Z');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(hasPendingLocalChanges()).toBe(false);
  });

  it('stays cleanly in guest mode without pulling when user is not signed in', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        configured: true,
        authenticated: false,
        message: 'Sign in on the Profile tab to enable automatic cloud sync.',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const status = await runAutoSyncCycle();
    expect(status.state).toBe('guest');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
