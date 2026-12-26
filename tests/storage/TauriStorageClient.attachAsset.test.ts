/**
 * Asset-copy cases TA23–TA26 for the IPC adapter (pp-00021, Architecture Doc §5.3).
 *
 * The core proves the media type, sanitizes the name and commits the file; the
 * adapter forwards the request and only accepts a receipt carrying a usable
 * Campaign-relative `assets/` path. Anything malformed is a Transport failure.
 */
import { describe, expect, it } from 'vitest';
import { createTauriStorageClient } from '../../src/storage/TauriStorageClient.js';
import {
  clientRejecting,
  clientReturning,
  failureOf,
} from '../support/tauriStorageClientDoubles.js';

function attachFailureOf(client: ReturnType<typeof createTauriStorageClient>) {
  return failureOf(client.attachAsset('/campaigns/barovia', 'map.png', 'iVBORw0KGgo='));
}

describe('TauriStorageClient.attachAsset', () => {
  it('TA23 invokes attach_asset with dir, fileName and dataBase64', async () => {
    const { invoke, client } = clientReturning({ path: 'assets/map-abc123.png' });

    await client.attachAsset('/campaigns/barovia', 'map.png', 'iVBORw0KGgo=');

    expect(invoke).toHaveBeenCalledWith('attach_asset', {
      dir: '/campaigns/barovia',
      fileName: 'map.png',
      dataBase64: 'iVBORw0KGgo=',
    });
  });

  it('TA24 returns the Campaign-relative path from the receipt', async () => {
    const { client } = clientReturning({ path: 'assets/map-abc123.png' });

    await expect(
      client.attachAsset('/campaigns/barovia', 'map.png', 'iVBORw0KGgo='),
    ).resolves.toEqual({ path: 'assets/map-abc123.png' });
  });

  it('TA25 rejects a receipt without a usable assets/ path as Transport', async () => {
    const payloads = [
      {},
      { path: '' },
      { path: 42 },
      { path: '../escape.png' },
      { path: '/abs/assets/map.png' },
      { path: 'maps/image.png' },
      null,
      [],
    ];
    for (const payload of payloads) {
      const failure = await attachFailureOf(clientReturning(payload).client);
      expect(failure.kind, JSON.stringify(payload)).toBe('Transport');
    }
  });

  it('TA26 translates a typed core rejection into a StorageError', async () => {
    const failure = await attachFailureOf(
      clientRejecting({ kind: 'InvalidPath', detail: 'asset escapes' }).client,
    );
    expect(failure).toEqual({ kind: 'InvalidPath', detail: 'asset escapes' });
  });
});
