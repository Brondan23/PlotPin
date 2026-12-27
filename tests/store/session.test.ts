/**
 * Session action cases SS1–SS17 (docs/design/persistence-testing.md).
 *
 * Store actions are the only place a load decision becomes hydrated state. Recovery,
 * Safe Mode and hard stops must leave `campaign` untouched: a partial or synthesized
 * Campaign over existing files is the failure this suite exists to prevent.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { generateF0 } from '../fixtures/generateF0.js';
import { useAppStore } from '../../src/store/index.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';

const DIR = '/campaigns/barovia';
const F0 = generateF0();
const F0_JSON = JSON.stringify(F0);
const NO_LOCK = { state: 'none' } as const;

function resetStore(): void {
  useAppStore.setState({
    campaign: null,
    ui: { activeMapId: null, selection: [], lookup: { open: false, query: '' } },
    status: {
      dirty: false,
      saving: 'idle',
      lastSavedAt: null,
      dir: null,
      lock: { state: 'none' },
      recovery: { kind: 'none' },
    },
    undo: { past: [], future: [] },
    deletionSession: null,
  });
}

beforeEach(resetStore);

function storageWith(json = F0_JSON) {
  const storage = createInMemoryStorageClient();
  storage.queueLoad({ kind: 'loaded', json, warnings: [], lock: NO_LOCK });
  return storage;
}

describe('session actions', () => {
  it('SS1 a loaded outcome hydrates the store and selects the first Map', async () => {
    const storage = storageWith();
    const kind = await useAppStore.getState().openCampaign(DIR, storage);

    expect(kind).toBe('hydrated');
    const state = useAppStore.getState();
    expect(state.campaign?.meta.id).toBe(F0.meta.id);
    expect(state.ui.activeMapId).toBe(F0.maps[0]?.id);
    expect(state.ui.selection).toEqual([]);
    expect(state.status.recovery.kind).toBe('none');
    expect(state.undo).toEqual({ past: [], future: [] });
  });

  it('SS2 a recoverable outcome leaves the Campaign unhydrated', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLoad({
      kind: 'recoverable',
      liveError: 'truncated',
      bakJson: F0_JSON,
      bakRotatedAt: '2026-03-04T05:00:00Z',
      warnings: [],
      lock: NO_LOCK,
    });

    const kind = await useAppStore.getState().openCampaign(DIR, storage);

    expect(kind).toBe('recoverable');
    const state = useAppStore.getState();
    expect(state.campaign).toBeNull();
    expect(state.status.recovery).toMatchObject({
      kind: 'recoverable',
      dir: DIR,
      liveError: 'truncated',
      bakRotatedAt: '2026-03-04T05:00:00Z',
      restoreError: null,
    });
  });

  it('SS3 a safe-mode outcome keeps the raw text and never synthesizes a Campaign', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLoad({
      kind: 'safeMode',
      liveError: 'truncated',
      bakError: 'also broken',
      rawLive: '{truncated',
      lock: NO_LOCK,
    });

    await useAppStore.getState().openCampaign(DIR, storage);

    const state = useAppStore.getState();
    expect(state.campaign).toBeNull();
    expect(state.status.recovery).toMatchObject({
      kind: 'safeMode',
      dir: DIR,
      rawLive: '{truncated',
    });
  });

  it('SS4 a restore reloads and hydrates the restored Campaign', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLoad({
      kind: 'recoverable',
      liveError: 'truncated',
      bakJson: F0_JSON,
      bakRotatedAt: null,
      warnings: [],
      lock: NO_LOCK,
    });
    await useAppStore.getState().openCampaign(DIR, storage);

    storage.queueRestore({ restoredAt: '2026-03-04T05:06:07Z', corruptFile: null });
    storage.queueLoad({ kind: 'loaded', json: F0_JSON, warnings: [], lock: NO_LOCK });

    const result = await useAppStore.getState().restoreBackup(storage);

    expect(result).toBe('restored');
    expect(useAppStore.getState().campaign?.meta.id).toBe(F0.meta.id);
    expect(useAppStore.getState().status.recovery.kind).toBe('none');
    expect(storage.restoreCalls).toEqual([DIR]);
  });

  it('SS5 a failed restore keeps the offer and records the error', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLoad({
      kind: 'recoverable',
      liveError: 'truncated',
      bakJson: F0_JSON,
      bakRotatedAt: null,
      warnings: [],
      lock: NO_LOCK,
    });
    await useAppStore.getState().openCampaign(DIR, storage);

    storage.queueRestore({ kind: 'SchemaRejected', detail: 'backup is invalid' });
    const result = await useAppStore.getState().restoreBackup(storage);

    expect(result).toBe('failed');
    const recovery = useAppStore.getState().status.recovery;
    expect(recovery.kind).toBe('recoverable');
    if (recovery.kind !== 'recoverable') throw new Error('expected recovery');
    expect(recovery.restoreError).toContain('backup is invalid');
  });

  it('SS6 retryLoad reloads the folder already on the recovery surface', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLoad({
      kind: 'safeMode',
      liveError: 'truncated',
      bakError: null,
      rawLive: null,
      lock: NO_LOCK,
    });
    await useAppStore.getState().openCampaign(DIR, storage);

    storage.queueLoad({ kind: 'loaded', json: F0_JSON, warnings: [], lock: NO_LOCK });
    const kind = await useAppStore.getState().retryLoad(storage);

    expect(kind).toBe('hydrated');
    expect(storage.loadCalls).toEqual([DIR, DIR]);
    expect(useAppStore.getState().campaign).not.toBeNull();
  });

  it('SS7 retryLoad and restoreBackup are no-ops without a recovery surface', async () => {
    const storage = createInMemoryStorageClient();
    await expect(useAppStore.getState().retryLoad(storage)).resolves.toBe('no-recovery');
    await expect(useAppStore.getState().restoreBackup(storage)).resolves.toBe('no-recovery');
    expect(storage.loadCalls).toEqual([]);
    expect(storage.restoreCalls).toEqual([]);
  });

  it('SS8 a bridge failure is surfaced as a failed load, not a hydrate', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLoad({ kind: 'Transport', detail: 'ipc closed' });

    const kind = await useAppStore.getState().openCampaign(DIR, storage);

    expect(kind).toBe('failed');
    const state = useAppStore.getState();
    expect(state.campaign).toBeNull();
    expect(state.status.recovery).toMatchObject({ kind: 'failed', dir: DIR });
  });

  it('SS9 a loaded outcome keeps the observed lock without enforcing it yet', async () => {
    const storage = createInMemoryStorageClient();
    const lock = {
      state: 'live',
      host: 'gm-desk',
      pid: 4242,
      startedAt: '2026-03-04T05:00:00Z',
      lastHeartbeat: '2026-03-04T05:05:00Z',
      token: 'lock-token',
    } as const;
    storage.queueLoad({ kind: 'loaded', json: F0_JSON, warnings: [], lock });

    await useAppStore.getState().openCampaign(DIR, storage);

    expect(useAppStore.getState().status.lock).toEqual(lock);
    // Enforcement (blocking / takeover) belongs to pp-00013; load only reports.
    expect(useAppStore.getState().campaign).not.toBeNull();
  });

  it('SS10 the save path restores unconfirmed deletions and hardens confirmed ones (INV-4)', async () => {
    const storage = storageWith();
    await useAppStore.getState().openCampaign(DIR, storage);

    const markerId = F0.markers[0]?.id;
    if (markerId === undefined) throw new Error('F0 needs at least one marker');
    useAppStore.getState().requestDelete({ entity: 'pin', id: markerId });
    expect(useAppStore.getState().campaign?.markers.some((m) => m.id === markerId)).toBe(false);
    expect(useAppStore.getState().deletionSession?.pending).toHaveLength(1);

    // Save without confirming: the written bytes must still carry the entity.
    const unconfirmed = await useAppStore.getState().saveNow(DIR, storage);
    expect(unconfirmed).toBe('saved');
    const firstSave = storage.calls[0];
    if (firstSave === undefined) throw new Error('expected a save call');
    expect(firstSave.json).toContain(markerId);
    expect(useAppStore.getState().deletionSession?.pending).toHaveLength(1);

    // Confirm, then save: the bytes drop the entity and the undo entry hardens away.
    useAppStore.getState().confirmPendingDeletions();
    const confirmed = await useAppStore.getState().saveNow(DIR, storage);
    expect(confirmed).toBe('saved');
    const secondSave = storage.calls[1];
    if (secondSave === undefined) throw new Error('expected a second save call');
    expect(secondSave.json).not.toContain(markerId);
    expect(useAppStore.getState().deletionSession?.undo).toEqual([]);
    expect(useAppStore.getState().deletionSession?.confirmedPending).toEqual([]);
  });

  it('SS11 saveNow refuses during a recovery surface and for a foreign folder', async () => {
    const storage = storageWith();
    await useAppStore.getState().openCampaign(DIR, storage);

    // Wrong folder: the hydrated campaign belongs to DIR, never to another path.
    expect(await useAppStore.getState().saveNow('/campaigns/other', storage)).toBe('skipped');
    expect(storage.calls).toEqual([]);
    expect(useAppStore.getState().status.saving).toBe('idle');

    // Recovery surface for another folder: still hydrated campaign DIR, but the
    // store is mid-recovery-decision, so saving is refused outright.
    storage.queueLoad({
      kind: 'recoverable',
      liveError: 'truncated',
      bakJson: F0_JSON,
      bakRotatedAt: null,
      warnings: [],
      lock: NO_LOCK,
    });
    await useAppStore.getState().openCampaign('/campaigns/other', storage);
    expect(useAppStore.getState().status.recovery.kind).toBe('recoverable');
    expect(await useAppStore.getState().saveNow(DIR, storage)).toBe('skipped');
    expect(storage.calls).toEqual([]);
  });

  it('SS12 a recovery decision keeps its observed lock in status.lock', async () => {
    const storage = createInMemoryStorageClient();
    const lock = {
      state: 'stale',
      host: 'gm-desk',
      pid: 4242,
      startedAt: '2026-03-01T00:00:00Z',
      lastHeartbeat: '2026-03-02T00:00:00Z',
      token: 'lock-token',
    } as const;
    storage.queueLoad({
      kind: 'recoverable',
      liveError: 'truncated',
      bakJson: F0_JSON,
      bakRotatedAt: null,
      warnings: [],
      lock,
    });

    await useAppStore.getState().openCampaign(DIR, storage);

    const state = useAppStore.getState();
    expect(state.status.lock).toEqual(lock);
    expect(state.status.recovery.kind).toBe('recoverable');
  });

  it('SS13 a safe-mode decision keeps its observed lock in status.lock', async () => {
    const storage = createInMemoryStorageClient();
    const lock = {
      state: 'stale',
      host: 'gm-desk',
      pid: 4242,
      startedAt: '2026-03-01T00:00:00Z',
      lastHeartbeat: '2026-03-02T00:00:00Z',
      token: 'lock-token',
    } as const;
    storage.queueLoad({
      kind: 'safeMode',
      liveError: 'truncated',
      bakError: 'also broken',
      rawLive: '{truncated',
      lock,
    });

    await useAppStore.getState().openCampaign(DIR, storage);

    const state = useAppStore.getState();
    expect(state.status.lock).toEqual(lock);
    expect(state.status.recovery.kind).toBe('safeMode');
  });

  it('SS14 an invalid decision keeps its observed lock in status.lock', async () => {
    const storage = createInMemoryStorageClient();
    const lock = {
      state: 'live',
      host: 'gm-desk',
      pid: 4242,
      startedAt: '2026-03-04T05:00:00Z',
      lastHeartbeat: '2026-03-04T05:05:00Z',
      token: 'lock-token',
    } as const;
    storage.queueLoad({
      kind: 'loaded',
      json: JSON.stringify({ ...F0, schemaVersion: 2 }),
      warnings: [],
      lock,
    });

    await useAppStore.getState().openCampaign(DIR, storage);

    const state = useAppStore.getState();
    expect(state.status.lock).toEqual(lock);
    expect(state.status.recovery.kind).toBe('invalid');
  });

  it('SS15 a selected Campaign folder is remembered unless the load itself fails', async () => {
    const hydratedStorage = storageWith();
    await useAppStore.getState().openCampaign(DIR, hydratedStorage);
    expect(hydratedStorage.rememberedDirs).toEqual([DIR]);

    const recoverableStorage = createInMemoryStorageClient();
    recoverableStorage.queueLoad({
      kind: 'recoverable',
      liveError: 'truncated',
      bakJson: F0_JSON,
      bakRotatedAt: null,
      warnings: [],
      lock: NO_LOCK,
    });
    await useAppStore.getState().openCampaign('/campaigns/next', recoverableStorage);
    expect(recoverableStorage.rememberedDirs).toEqual(['/campaigns/next']);

    const safeModeStorage = createInMemoryStorageClient();
    safeModeStorage.queueLoad({
      kind: 'safeMode',
      liveError: 'truncated',
      bakError: 'also broken',
      rawLive: '{truncated',
      lock: NO_LOCK,
    });
    await useAppStore.getState().openCampaign('/campaigns/safe', safeModeStorage);
    expect(safeModeStorage.rememberedDirs).toEqual(['/campaigns/safe']);

    const invalidStorage = createInMemoryStorageClient();
    invalidStorage.queueLoad({
      kind: 'loaded',
      json: JSON.stringify({ ...F0, schemaVersion: 2 }),
      warnings: [],
      lock: NO_LOCK,
    });
    await useAppStore.getState().openCampaign('/campaigns/invalid', invalidStorage);
    expect(invalidStorage.rememberedDirs).toEqual(['/campaigns/invalid']);

    const failedStorage = createInMemoryStorageClient();
    failedStorage.queueLoad({ kind: 'Transport', detail: 'folder missing' });
    await useAppStore.getState().openCampaign('/campaigns/missing', failedStorage);
    expect(failedStorage.rememberedDirs).toEqual([]);
  });

  it('SS16 a failed preference write does not fail opening the Campaign', async () => {
    const storage = storageWith();
    const failingStorage = {
      ...storage,
      rememberCampaignDir: () => Promise.reject(new Error('config folder is read-only')),
    };

    const kind = await useAppStore.getState().openCampaign(DIR, failingStorage);

    expect(kind).toBe('hydrated');
    expect(useAppStore.getState().campaign?.meta.id).toBe(F0.meta.id);
    expect(useAppStore.getState().status.recovery.kind).toBe('none');
  });

  it('SS17 dismissFailedLoad clears only a failed load surface', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLoad({ kind: 'Transport', detail: 'folder missing' });
    await useAppStore.getState().openCampaign('/campaigns/missing', storage);
    expect(useAppStore.getState().status.recovery.kind).toBe('failed');

    useAppStore.getState().dismissFailedLoad();
    expect(useAppStore.getState().status.recovery).toEqual({ kind: 'none' });

    const recoverable = createInMemoryStorageClient();
    recoverable.queueLoad({
      kind: 'recoverable',
      liveError: 'truncated',
      bakJson: F0_JSON,
      bakRotatedAt: null,
      warnings: [],
      lock: NO_LOCK,
    });
    await useAppStore.getState().openCampaign('/campaigns/recoverable', recoverable);
    const recovering = useAppStore.getState().status;
    useAppStore.getState().dismissFailedLoad();
    expect(useAppStore.getState().status).toBe(recovering);
    expect(useAppStore.getState().status.recovery.kind).toBe('recoverable');

    const hydrated = storageWith();
    await useAppStore.getState().openCampaign(DIR, hydrated);
    const before = useAppStore.getState().status;
    useAppStore.getState().dismissFailedLoad();
    expect(useAppStore.getState().status).toBe(before);
  });

  it('toggles lookup open state and updates query without dirtying or touching the Campaign', async () => {
    const storage = storageWith();
    await useAppStore.getState().openCampaign(DIR, storage);
    const before = useAppStore.getState();

    useAppStore.getState().setLookupOpen(true);
    useAppStore.getState().setLookupQuery('barovia');
    expect(useAppStore.getState().ui.lookup).toEqual({ open: true, query: 'barovia' });
    expect(useAppStore.getState().campaign).toBe(before.campaign);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(useAppStore.getState().undo).toBe(before.undo);

    useAppStore.getState().setLookupOpen(false);
    expect(useAppStore.getState().ui.lookup).toEqual({ open: false, query: '' });
    expect(storage.calls).toEqual([]);
  });
});
