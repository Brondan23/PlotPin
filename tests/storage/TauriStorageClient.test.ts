/**
 * IPC adapter cases TA1–TA12 (docs/design/persistence-testing.md).
 *
 * The adapter is the only place where a broken bridge could be mistaken for a
 * disk failure, so every malformed payload shape is pinned here.
 */
import { describe, expect, it, vi } from 'vitest';
import { createTauriStorageClient } from '../../src/storage/TauriStorageClient.js';
import { StorageError } from '../../src/storage/errors.js';

const RECEIPT = {
  savedAt: '2026-03-04T05:06:07Z',
  bytes: 1234,
  previousBakAt: null,
};

function clientReturning(value: unknown) {
  const invoke = vi.fn().mockResolvedValue(value);
  return { invoke, client: createTauriStorageClient({ invoke }) };
}

function clientRejecting(error: unknown) {
  const invoke = vi.fn().mockRejectedValue(error);
  return { invoke, client: createTauriStorageClient({ invoke }) };
}

async function failureOf(client: ReturnType<typeof createTauriStorageClient>) {
  try {
    await client.save('/campaigns/barovia', '{}');
  } catch (error) {
    if (error instanceof StorageError) return error.failure;
    throw error;
  }
  throw new Error('expected the save to fail');
}

describe('TauriStorageClient', () => {
  it('TA1 invokes save_campaign with exactly dir and json', async () => {
    const { invoke, client } = clientReturning(RECEIPT);
    await client.save('/campaigns/barovia', '{"a":1}');
    expect(invoke).toHaveBeenCalledWith('save_campaign', {
      dir: '/campaigns/barovia',
      json: '{"a":1}',
    });
  });

  it('TA2 returns the receipt on success', async () => {
    const { client } = clientReturning(RECEIPT);
    await expect(client.save('/c', '{}')).resolves.toEqual(RECEIPT);
  });

  it('TA3 accepts a null and a string previousBakAt', async () => {
    const { client } = clientReturning(RECEIPT);
    await expect(client.save('/c', '{}')).resolves.toMatchObject({ previousBakAt: null });

    const rotated = clientReturning({ ...RECEIPT, previousBakAt: '2026-03-04T05:00:00Z' }).client;
    await expect(rotated.save('/c', '{}')).resolves.toMatchObject({
      previousBakAt: '2026-03-04T05:00:00Z',
    });
  });

  it('TA4 rejects malformed success payloads as Transport', async () => {
    const payloads = [
      { ...RECEIPT, savedAt: undefined },
      { ...RECEIPT, bytes: '1234' },
      null,
      [RECEIPT],
    ];
    for (const payload of payloads) {
      const failure = await failureOf(clientReturning(payload).client);
      expect(failure.kind).toBe('Transport');
    }
  });

  it('TA5 preserves an InvalidPath payload', async () => {
    const { client } = clientRejecting({ kind: 'InvalidPath', detail: 'escapes the folder' });
    const failure = await failureOf(client);
    expect(failure).toEqual({ kind: 'InvalidPath', detail: 'escapes the folder' });
  });

  it('TA6 preserves a SchemaRejected payload', async () => {
    const { client } = clientRejecting({ kind: 'SchemaRejected', detail: '/meta/name: too short' });
    const failure = await failureOf(client);
    expect(failure).toEqual({ kind: 'SchemaRejected', detail: '/meta/name: too short' });
  });

  it('TA7 preserves an IoFailure payload', async () => {
    const { client } = clientRejecting({ kind: 'IoFailure', op: 'sync-dir', errno: 'EIO' });
    const failure = await failureOf(client);
    expect(failure).toEqual({ kind: 'IoFailure', op: 'sync-dir', errno: 'EIO' });
  });

  it('TA8 reports an unknown failure kind as Transport naming the payload', async () => {
    const { client } = clientRejecting({ kind: 'LockHeld', pid: 42 });
    const failure = await failureOf(client);
    expect(failure.kind).toBe('Transport');
    if (failure.kind !== 'Transport') throw new Error('expected Transport');
    expect(failure.detail).toContain('LockHeld');
  });

  it('TA9 reports a non-object rejection as Transport', async () => {
    const failure = await failureOf(clientRejecting('boom').client);
    expect(failure).toEqual({ kind: 'Transport', detail: 'boom' });
  });

  it('TA10 reports a thrown Error as Transport with its message', async () => {
    const failure = await failureOf(clientRejecting(new Error('ipc closed')).client);
    expect(failure).toEqual({ kind: 'Transport', detail: 'ipc closed' });
  });

  it('TA11 reports a Tauri string rejection (unknown command) as Transport', async () => {
    const failure = await failureOf(
      clientRejecting('command save_campaign not found').client,
    );
    expect(failure).toEqual({ kind: 'Transport', detail: 'command save_campaign not found' });
  });

  it('TA12 ignores extra receipt fields', async () => {
    const { client } = clientReturning({ ...RECEIPT, futureField: 'ignored' });
    await expect(client.save('/c', '{}')).resolves.toEqual(RECEIPT);
  });
});
