/**
 * Panel asset port cases AO1–AO5 (pp-00021).
 *
 * The UI never touches the filesystem: reading resolves a Campaign-relative
 * `assets/` path through the Storage Seam to a data URL, and attaching hands
 * the picked bytes to Rust, which owns the write and returns the safe path.
 */
import { describe, expect, it } from 'vitest';
import { StorageError } from '../../src/storage/errors.js';
import { createPanelAssetPort } from '../../src/store/panelAssets.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_BASE64 = 'iVBORw0KGgo=';

describe('PanelAssetPort', () => {
  it('AO1 reads an assets/ path through the storage seam and returns a data URL', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueAsset({ mediaType: 'image/png', bytes: PNG });
    const port = createPanelAssetPort({ storage, getDir: () => '/campaign' });

    await expect(port.readPanelAsset('assets/map.png')).resolves.toBe(
      `data:image/png;base64,${PNG_BASE64}`,
    );
    expect(storage.assetCalls).toEqual([{ dir: '/campaign', path: 'assets/map.png' }]);
  });

  it('AO2 refuses paths outside assets/ without touching storage', async () => {
    const storage = createInMemoryStorageClient();
    const port = createPanelAssetPort({ storage, getDir: () => '/campaign' });

    await expect(port.readPanelAsset('../secret.png')).resolves.toBeNull();
    await expect(port.readPanelAsset('maps/image.png')).resolves.toBeNull();
    expect(storage.assetCalls).toEqual([]);
  });

  it('AO3 returns null when the asset is missing or there is no Campaign folder', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueAsset({ kind: 'InvalidPath', detail: 'missing' });
    const port = createPanelAssetPort({ storage, getDir: () => '/campaign' });

    await expect(port.readPanelAsset('assets/missing.png')).resolves.toBeNull();

    const noDir = createPanelAssetPort({ storage, getDir: () => null });
    await expect(noDir.readPanelAsset('assets/map.png')).resolves.toBeNull();
    expect(storage.assetCalls).toHaveLength(1);
  });

  it('AO4 attaches picked bytes through storage and returns the core receipt path', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueAttach({ path: 'assets/map-abc123.png' });
    const port = createPanelAssetPort({ storage, getDir: () => '/campaign' });

    await expect(
      port.attachPanelAsset({ fileName: 'map.png', bytes: PNG }),
    ).resolves.toBe('assets/map-abc123.png');
    expect(storage.attachCalls).toEqual([
      { dir: '/campaign', fileName: 'map.png', dataBase64: PNG_BASE64 },
    ]);
  });

  it('AO5 attach fails loudly without a Campaign folder and propagates storage errors', async () => {
    const storage = createInMemoryStorageClient();
    const noDir = createPanelAssetPort({ storage, getDir: () => null });
    await expect(noDir.attachPanelAsset({ fileName: 'map.png', bytes: PNG })).rejects.toThrow();

    storage.queueAttach({ kind: 'InvalidPath', detail: 'unsupported asset type' });
    const port = createPanelAssetPort({ storage, getDir: () => '/campaign' });
    await expect(port.attachPanelAsset({ fileName: 'map.gif', bytes: PNG })).rejects.toBeInstanceOf(
      StorageError,
    );
  });
});
