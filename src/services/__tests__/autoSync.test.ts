import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, ensureSeeded } from '../../db/database';
import {
  clearAutoSyncMeta,
  hasPendingLocalChanges,
  markPendingLocalChanges,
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
      // 1. /api/supabase/status
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ configured: true, message: 'Configured' }),
      })
      // 2. /api/supabase/pull -> EMPTY
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ ok: false, code: 'EMPTY', message: 'No snapshot yet' }),
      })
      // 3. /api/supabase/push -> success
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          message: 'Synced workout data to Supabase.',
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
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('automatically pulls newer cloud data into IndexedDB on launch', async () => {
    const remotePayload = await exportDatabasePayload();
    // Simulate another device having an extra custom exercise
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
        json: async () => ({ configured: true, message: 'Configured' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          syncedAt: '2026-12-01T11:05:00.000Z',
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
        json: async () => ({ configured: true, message: 'Configured' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          message: 'Synced workout data to Supabase.',
          syncedAt: '2026-12-01T12:00:00.000Z',
        }),
      });

    vi.stubGlobal('fetch', fetchMock);

    const status = await runAutoSyncCycle();
    expect(status.state).toBe('synced');
    expect(hasPendingLocalChanges()).toBe(false);
    // Should call status + push (NOT pull)
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/supabase/push',
      expect.objectContaining({ method: 'POST' })
    );
  });
});
