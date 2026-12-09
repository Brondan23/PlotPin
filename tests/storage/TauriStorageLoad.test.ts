/**
 * IPC adapter load/recovery cases TA13–TA22 (docs/design/persistence-testing.md).
 *
 * The adapter is the only place where a broken bridge could be mistaken for a disk
 * failure, so every recovery payload shape is pinned here.
 */
import { describe, expect, it, vi } from 'vitest';
import { createTauriStorageClient } from '../../src/storage/TauriStorageClient.js';
import { StorageError } from '../../src/storage/errors.js';

const DIR = '/campaigns/barovia';
const LOCK_HOLDER = {
  host: 'gm-box',
  pid: 4242,
  startedAt: '2026-03-04T05:00:00Z',
  lastHeartbeat: '2026-03-04T05:01:00Z',
  token: 'lock-token',
} as const;
const LOCK = { state: 'live', ...LOCK_HOLDER } as const;

function clientReturning(value: unknown) {
  const invoke = vi.fn().mockResolvedValue(value);
  return { invoke, client: createTauriStorageClient({ invoke }) };
}

function clientRejecting(error: unknown) {
  const invoke = vi.fn().mockRejectedValue(error);
  return { invoke, client: createTauriStorageClient({ invoke }) };
}

async function loadFailureOf(client: ReturnType<typeof createTauriStorageClient>) {
  try {
    await client.load(DIR);
  } catch (error) {
    if (error instanceof StorageError) return error.failure;
    throw error;
  }
  throw new Error('expected the load to fail');
}

describe('TauriStorageClient load/recovery', () => {
  it('TA13 invokes load_campaign with exactly dir', async () => {
    const { invoke, client } = clientReturning({
      kind: 'loaded',
      json: '{}',
      warnings: [],
      lock: { state: 'none' },
    });
    await client.load(DIR);
    expect(invoke).toHaveBeenCalledWith('load_campaign', { dir: DIR });
  });

  it('TA14 maps a loaded outcome with its warnings and lock', async () => {
    const payload = {
      kind: 'loaded',
      json: '{"a":1}',
      warnings: ['quarantined'],
      lock: LOCK,
    };
    const { client } = clientReturning(payload);
    await expect(client.load(DIR)).resolves.toEqual(payload);
  });

  it('TA15 maps a recoverable outcome with and without a rotation time', async () => {
    const base = {
      kind: 'recoverable',
      liveError: 'truncated',
      bakJson: '{"ok":true}',
      warnings: [],
      lock: { state: 'none' },
    };
    const withTime = clientReturning({ ...base, bakRotatedAt: '2026-03-04T05:00:00Z' }).client;
    await expect(withTime.load(DIR)).resolves.toMatchObject({
      bakRotatedAt: '2026-03-04T05:00:00Z',
    });

    const withoutTime = clientReturning({ ...base, bakRotatedAt: null }).client;
    await expect(withoutTime.load(DIR)).resolves.toMatchObject({ bakRotatedAt: null });
  });

  it('TA16 maps a safeMode outcome with and without raw live text', async () => {
    const base = {
      kind: 'safeMode',
      liveError: 'truncated',
      bakError: 'also broken',
      lock: { state: 'stale', ...LOCK_HOLDER },
    };
    const withRaw = clientReturning({ ...base, rawLive: '{broken' }).client;
    await expect(withRaw.load(DIR)).resolves.toMatchObject({ rawLive: '{broken' });

    const withoutRaw = clientReturning({ ...base, rawLive: null }).client;
    await expect(withoutRaw.load(DIR)).resolves.toMatchObject({ rawLive: null });
  });

  it('TA17 rejects an unknown outcome kind as Transport', async () => {
    const failure = await loadFailureOf(clientReturning({ kind: 'futureOutcome' }).client);
    expect(failure.kind).toBe('Transport');
  });

  it('TA18 rejects an unknown lock state as Transport', async () => {
    const failure = await loadFailureOf(
      clientReturning({
        kind: 'loaded',
        json: '{}',
        warnings: [],
        lock: { state: 'personal' },
      }).client,
    );
    expect(failure.kind).toBe('Transport');
  });

  it('TA19 invokes restore_campaign_backup with exactly dir', async () => {
    const { invoke, client } = clientReturning({
      restoredAt: '2026-03-04T05:00:00Z',
      corruptFile: null,
    });
    await client.restoreBackup(DIR);
    expect(invoke).toHaveBeenCalledWith('restore_campaign_backup', { dir: DIR });
  });

  it('TA20 maps a restore receipt with a corrupt file', async () => {
    const { client } = clientReturning({
      restoredAt: '2026-03-04T05:00:00Z',
      corruptFile: 'campaign.json.corrupt-1770000000',
    });
    await expect(client.restoreBackup(DIR)).resolves.toEqual({
      restoredAt: '2026-03-04T05:00:00Z',
      corruptFile: 'campaign.json.corrupt-1770000000',
    });
  });

  it('TA21 preserves a typed restore failure', async () => {
    const { client } = clientRejecting({
      kind: 'SchemaRejected',
      detail: 'cannot restore: backup is invalid',
    });
    await expect(client.restoreBackup(DIR)).rejects.toMatchObject({
      failure: { kind: 'SchemaRejected' },
    });
  });

  it('TA22 preserves a typed load failure', async () => {
    const { client } = clientRejecting({ kind: 'InvalidPath', detail: 'not a folder' });
    await expect(loadFailureOf(client)).resolves.toEqual({
      kind: 'InvalidPath',
      detail: 'not a folder',
    });
  });
});
