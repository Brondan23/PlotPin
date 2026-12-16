// @vitest-environment jsdom
/**
 * Process-level viewport E2E (pp-00044).
 *
 * Path under test: hydrated Campaign folder on real disk → production
 * `TauriStorageClient` → real `plotpin-core` binary (containment + media proof) →
 * full-image raster seam → real Leaflet surface. Only the Tauri IPC transport is
 * absent (the probe supplies the same command envelope).
 */
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ImageOverlay } from 'leaflet';
import { describe, expect, it } from 'vitest';
import { parseCampaignJson } from '../../../src/domain/load.js';
import { serializeCampaignDoc } from '../../../src/domain/serialize.js';
import type { CampaignDoc, CampaignMap } from '../../../src/domain/campaign.js';
import { StorageError } from '../../../src/storage/errors.js';
import { createFullImageRasterSource } from '../../../src/viewport/fullImageRasterSource.js';
import { createLeafletMapSurface } from '../../../src/viewport/leafletMapSurface.js';
import type { RasterUrlFactory } from '../../../src/viewport/fullImageRasterSource.js';
import type { RasterAsset } from '../../../src/viewport/RasterSource.js';
import { generateF0 } from '../../fixtures/generateF0.js';
import {
  createProbeStorageClient,
  makeCampaignDir,
} from '../persistence/harness.js';

const PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const ASSET_URL = 'blob:plotpin-e2e';

function f0(): { doc: CampaignDoc; json: string } {
  const doc = generateF0();
  const serialized = serializeCampaignDoc(doc);
  if (serialized.kind !== 'serialized') throw new Error('F0 must serialize');
  return { doc, json: serialized.json };
}

/** Write binary fixture bytes; the harness helper only handles text. */
function seedBytes(dir: string, relativePath: string, bytes: Uint8Array): void {
  const target = join(dir, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
}

function recordUrlFactory(): { factory: RasterUrlFactory; assets: RasterAsset[] } {
  const assets: RasterAsset[] = [];
  return {
    assets,
    factory: {
      create(asset) {
        assets.push(asset);
        return ASSET_URL;
      },
      release() {
        // Blob URLs are a WebView concern; the process-level test only proves the
        // raster handed to the layer is the one read from the Campaign folder.
      },
    },
  };
}

function hydratedMap(json: string): CampaignMap {
  const parsed = parseCampaignJson(json);
  if (parsed.kind !== 'parsed') throw new Error('the fixture must parse');
  expect(parsed.doc.maps).toHaveLength(1);
  const map = parsed.doc.maps[0];
  if (map === undefined) throw new Error('the fixture must declare a Map');
  return map;
}

async function readFailureOf(run: () => Promise<unknown>): Promise<StorageError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof StorageError) return error;
    throw error;
  }
  throw new Error('expected the asset read to fail');
}

describe('viewport asset read E2E', () => {
  it('VE1 reads the active Map raster from the Campaign folder into the rendered Map', async () => {
    const dir = makeCampaignDir();
    const client = createProbeStorageClient();
    const { json } = f0();
    await client.save(dir, json);
    seedBytes(dir, 'maps/f0-smoke/image.png', PNG_BYTES);

    const outcome = await client.load(dir);
    if (outcome.kind !== 'loaded') throw new Error(`expected a hydrated load, got ${outcome.kind}`);
    const map = hydratedMap(outcome.json);

    const { factory, assets } = recordUrlFactory();
    const source = createFullImageRasterSource({
      readAsset: (basePath, relativePath) => client.readAsset(basePath, relativePath),
      urls: factory,
    });

    const raster = await source.load(map, dir);
    expect(raster.width).toBe(map.imageWidth);
    expect(raster.height).toBe(map.imageHeight);
    expect(assets).toHaveLength(1);
    expect(assets[0]?.mediaType).toBe('image/png');
    expect(assets[0]?.bytes).toEqual(PNG_BYTES);

    const container = document.createElement('div');
    document.body.append(container);
    const surface = createLeafletMapSurface(container);
    try {
      surface.show(raster, map);
      const image = container.querySelector('img');
      expect(image?.getAttribute('src')).toBe(ASSET_URL);
    } finally {
      surface.destroy();
      raster.release();
      container.remove();
    }
  });

  it('VE2 rejects a traversal path through the real core', async () => {
    const dir = makeCampaignDir();
    const failure = await readFailureOf(() =>
      createProbeStorageClient().readAsset(dir, '../outside.png'),
    );
    expect(failure.failure.kind).toBe('InvalidPath');
  });

  it('VE3 rejects an absolute path through the real core', async () => {
    const dir = makeCampaignDir();
    const failure = await readFailureOf(() =>
      createProbeStorageClient().readAsset(dir, '/etc/passwd.png'),
    );
    expect(failure.failure.kind).toBe('InvalidPath');
  });

  it('VE4 rejects bytes that contradict the declared raster type', async () => {
    const dir = makeCampaignDir();
    seedBytes(dir, 'maps/disguised.png', Buffer.from('not really a png'));

    const failure = await readFailureOf(() =>
      createProbeStorageClient().readAsset(dir, 'maps/disguised.png'),
    );
    expect(failure.failure.kind).toBe('InvalidPath');
  });

  it('VE5 rejects an unsupported raster type', async () => {
    const dir = makeCampaignDir();
    seedBytes(dir, 'maps/anim.gif', Buffer.from('GIF89a'));

    const failure = await readFailureOf(() =>
      createProbeStorageClient().readAsset(dir, 'maps/anim.gif'),
    );
    expect(failure.failure.kind).toBe('InvalidPath');
  });

  it('VE6 keeps the declared pixel bounds on the mounted layer', async () => {
    const dir = makeCampaignDir();
    const client = createProbeStorageClient();
    const { json } = f0();
    await client.save(dir, json);
    seedBytes(dir, 'maps/f0-smoke/image.png', PNG_BYTES);
    const outcome = await client.load(dir);
    if (outcome.kind !== 'loaded') throw new Error('expected a hydrated load');
    const map = hydratedMap(outcome.json);

    const { factory } = recordUrlFactory();
    const source = createFullImageRasterSource({
      readAsset: (basePath, relativePath) => client.readAsset(basePath, relativePath),
      urls: factory,
    });
    const raster = await source.load(map, dir);
    const layer = raster.toTileLayer();
    if (!(layer instanceof ImageOverlay)) {
      throw new Error('the v1 full-image source must mount an ImageOverlay');
    }
    const bounds = layer.getBounds();

    expect(bounds.getNorth()).toBe(map.imageHeight);
    expect(bounds.getEast()).toBe(map.imageWidth);
    raster.release();
  });

  it('VE7 rejects a symlink escape through the real core', () => {
    if (process.platform === 'win32') {
      return; // symlink escapes are a Unix concern
    }

    const dir = makeCampaignDir();
    const outside = makeCampaignDir();
    seedBytes(outside, 'secret.png', PNG_BYTES);

    // Create a symlink inside the campaign folder pointing outside it.
    symlinkSync(outside, join(dir, 'escape'));

    return readFailureOf(() =>
      createProbeStorageClient().readAsset(dir, 'escape/secret.png'),
    ).then((failure) => {
      expect(failure.failure.kind).toBe('InvalidPath');
    });
  });
});
