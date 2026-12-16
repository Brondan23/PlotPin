/**
 * Asset-read cases for the IPC adapter (pp-00044, Architecture Doc §5.3).
 *
 * The Viewport Seam trusts the adapter to hand it bytes and a media type the Rust
 * core already proved; a malformed payload must therefore surface as a typed
 * Transport failure instead of a half-read raster.
 */
import { describe, expect, it, vi } from 'vitest';
import { createTauriStorageClient } from '../../src/storage/TauriStorageClient.js';
import { StorageError } from '../../src/storage/errors.js';

/** PNG signature — the smallest payload the core would accept as an image/png. */
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_BASE64 = 'iVBORw0KGgo=';

function clientReturning(value: unknown) {
  const invoke = vi.fn().mockResolvedValue(value);
  return { invoke, client: createTauriStorageClient({ invoke }) };
}

function clientRejecting(error: unknown) {
  const invoke = vi.fn().mockRejectedValue(error);
  return { invoke, client: createTauriStorageClient({ invoke }) };
}

async function readFailureOf(client: ReturnType<typeof createTauriStorageClient>) {
  try {
    await client.readAsset('/campaigns/barovia', 'maps/overview.png');
  } catch (error) {
    if (error instanceof StorageError) return error.failure;
    throw error;
  }
  throw new Error('expected the asset read to fail');
}

describe('TauriStorageClient.readAsset', () => {
  it('RA1 invokes read_asset with exactly dir and path', async () => {
    const { invoke, client } = clientReturning({
      mediaType: 'image/png',
      dataBase64: PNG_BASE64,
    });

    await client.readAsset('/campaigns/barovia', 'maps/overview.png');

    expect(invoke).toHaveBeenCalledWith('read_asset', {
      dir: '/campaigns/barovia',
      path: 'maps/overview.png',
    });
  });

  it('RA2 decodes the base64 payload and keeps the media type', async () => {
    const { client } = clientReturning({ mediaType: 'image/jpeg', dataBase64: PNG_BASE64 });

    const asset = await client.readAsset('/c', 'maps/overview.jpg');

    expect(asset.mediaType).toBe('image/jpeg');
    expect(asset.bytes).toEqual(PNG_SIGNATURE);
  });

  it('RA3 rejects an unsupported media type as Transport', async () => {
    const failure = await readFailureOf(
      clientReturning({ mediaType: 'image/gif', dataBase64: PNG_BASE64 }).client,
    );
    expect(failure.kind).toBe('Transport');
  });

  it('RA4 rejects undecodable base64 as Transport', async () => {
    const failure = await readFailureOf(
      clientReturning({ mediaType: 'image/png', dataBase64: 'not base64!!' }).client,
    );
    expect(failure.kind).toBe('Transport');
  });

  it('RA5 rejects a payload with missing fields as Transport', async () => {
    const payloads = [
      { dataBase64: PNG_BASE64 },
      { mediaType: 'image/png' },
      { mediaType: 'image/png', dataBase64: 42 },
      null,
      [],
    ];
    for (const payload of payloads) {
      const failure = await readFailureOf(clientReturning(payload).client);
      expect(failure.kind).toBe('Transport');
    }
  });

  it('RA6 preserves a core containment rejection', async () => {
    const { client } = clientRejecting({
      kind: 'InvalidPath',
      detail: 'asset path escapes the campaign folder: ../secret.png',
    });
    await expect(readFailureOf(client)).resolves.toEqual({
      kind: 'InvalidPath',
      detail: 'asset path escapes the campaign folder: ../secret.png',
    });
  });
});
