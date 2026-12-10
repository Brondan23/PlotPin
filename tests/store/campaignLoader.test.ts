/**
 * Campaign loader cases CL1–CL8 (docs/design/persistence-testing.md).
 *
 * The loader is the seam between the core's file-level decision and the store. It
 * must never hydrate a document it cannot trust, and it must never mistake a broken
 * bridge for a recoverable file.
 */
import { describe, expect, it } from 'vitest';
import { generateF0 } from '../fixtures/generateF0.js';
import { loadCampaign, restoreCampaignBackup } from '../../src/store/campaignLoader.js';
import type { LoadOutcome } from '../../src/storage/StorageClient.js';
import { StorageError } from '../../src/storage/errors.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';

const DIR = '/campaigns/barovia';
const F0 = generateF0();
const F0_JSON = JSON.stringify(F0, null, 2);

const NO_LOCK = { state: 'none' } as const;

function storageWith(outcome: LoadOutcome) {
  const storage = createInMemoryStorageClient();
  storage.queueLoad(outcome);
  return storage;
}

describe('campaign loader', () => {
  it('CL1 a loaded outcome hydrates the parsed document', async () => {
    const storage = storageWith({
      kind: 'loaded',
      json: F0_JSON,
      warnings: [],
      lock: NO_LOCK,
    });

    const result = await loadCampaign(DIR, storage);
    expect(result.kind).toBe('hydrated');
    if (result.kind !== 'hydrated') throw new Error('expected hydrated');
    expect(result.doc.markers).toHaveLength(F0.markers.length);
    expect(result.dir).toBe(DIR);
    expect(result.lock).toEqual(NO_LOCK);
    expect(storage.loadCalls).toEqual([DIR]);
  });

  it('CL2 a loaded document with residual integrity issues is refused', async () => {
    const broken = structuredClone(F0);
    const pin = broken.markers[0];
    if (pin === undefined) throw new Error('F0 shape');
    pin.panelIds = ['00000000-0000-4000-8000-000000000000'];

    const result = await loadCampaign(
      DIR,
      storageWith({
        kind: 'loaded',
        json: JSON.stringify(broken),
        warnings: ['core quarantine'],
        lock: NO_LOCK,
      }),
    );

    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') throw new Error('expected invalid');
    expect(result.dir).toBe(DIR);
    expect(result.issues[0]?.rule).toBe('integrity:orphan-marker-panel');
  });

  it('CL3 a loaded document the domain loader rejects is drift, not a hydrate', async () => {
    const result = await loadCampaign(
      DIR,
      storageWith({
        kind: 'loaded',
        json: JSON.stringify({ ...F0, schemaVersion: 2 }),
        warnings: [],
        lock: NO_LOCK,
      }),
    );

    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') throw new Error('expected invalid');
    expect(result.issues[0]?.rule).toBe('schema:const');
  });

  it('CL4 a recoverable outcome passes the summary through unchanged', async () => {
    const result = await loadCampaign(
      DIR,
      storageWith({
        kind: 'recoverable',
        liveError: 'campaign.json could not be parsed',
        bakJson: F0_JSON,
        bakRotatedAt: '2026-03-04T05:00:00Z',
        warnings: ['orphan removed'],
        lock: { state: 'stale', host: 'gm', pid: 1, startedAt: 'x', lastHeartbeat: 'y', token: 't' },
      }),
    );

    expect(result).toEqual({
      kind: 'recoverable',
      dir: DIR,
      liveError: 'campaign.json could not be parsed',
      bakRotatedAt: '2026-03-04T05:00:00Z',
      warnings: ['orphan removed'],
      lock: { state: 'stale', host: 'gm', pid: 1, startedAt: 'x', lastHeartbeat: 'y', token: 't' },
    });
  });

  it('CL5 a safe-mode outcome exposes the raw live text read-only', async () => {
    const result = await loadCampaign(
      DIR,
      storageWith({
        kind: 'safeMode',
        liveError: 'truncated',
        bakError: 'also broken',
        rawLive: '{truncated',
        lock: NO_LOCK,
      }),
    );

    expect(result).toMatchObject({
      kind: 'safeMode',
      dir: DIR,
      liveError: 'truncated',
      bakError: 'also broken',
      rawLive: '{truncated',
    });
  });

  it('CL6 a storage failure is reported as failed with the same error', async () => {
    const storage = createInMemoryStorageClient();
    const failure = { kind: 'InvalidPath', detail: 'not a campaign folder' } as const;
    storage.queueLoad(failure);

    const result = await loadCampaign(DIR, storage);
    expect(result.kind).toBe('failed');
    if (result.kind !== 'failed') throw new Error('expected failed');
    expect(result.dir).toBe(DIR);
    expect(result.error).toBeInstanceOf(StorageError);
    expect(result.error.failure).toEqual(failure);
  });

  it('CL7 a successful restore reloads the folder', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueRestore({
      restoredAt: '2026-03-04T05:06:07Z',
      corruptFile: 'campaign.json.corrupt-1770000000',
    });
    storage.queueLoad({ kind: 'loaded', json: F0_JSON, warnings: [], lock: NO_LOCK });

    const result = await restoreCampaignBackup(DIR, storage);
    expect(result.kind).toBe('restored');
    if (result.kind !== 'restored') throw new Error('expected restored');
    expect(result.receipt.corruptFile).toBe('campaign.json.corrupt-1770000000');
    expect(result.load.kind).toBe('hydrated');
    expect(storage.restoreCalls).toEqual([DIR]);
    expect(storage.loadCalls).toEqual([DIR]);
  });

  it('CL8 a failed restore does not reload or touch the offer', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueRestore({ kind: 'SchemaRejected', detail: 'backup is invalid' });

    const result = await restoreCampaignBackup(DIR, storage);
    expect(result.kind).toBe('failed');
    expect(storage.loadCalls).toEqual([]);
  });

  it('CL9 every load decision names the folder it belongs to', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLoad({ kind: 'loaded', json: F0_JSON, warnings: [], lock: NO_LOCK });
    storage.queueLoad({
      kind: 'recoverable',
      liveError: 'truncated',
      bakJson: F0_JSON,
      bakRotatedAt: null,
      warnings: [],
      lock: NO_LOCK,
    });
    storage.queueLoad({
      kind: 'safeMode',
      liveError: 'truncated',
      bakError: null,
      rawLive: null,
      lock: NO_LOCK,
    });
    storage.queueLoad({ kind: 'loaded', json: '{"schemaVersion":2}', warnings: [], lock: NO_LOCK });
    storage.queueLoad({ kind: 'Transport', detail: 'ipc closed' });

    for (let call = 0; call < 5; call += 1) {
      const result = await loadCampaign(DIR, storage);
      expect(result.dir).toBe(DIR);
    }
  });
});
