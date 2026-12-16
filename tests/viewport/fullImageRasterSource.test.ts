// @vitest-environment jsdom
/**
 * Full-image raster adapter (pp-00044, ADR-002 v1 source).
 *
 * The adapter's job is narrow: read the Map's declared image through the injected
 * port, mount exactly that one image, and define pixel bounds from the Map's
 * declared dimensions — never by decoding the bytes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CRS, ImageOverlay, map as createLeafletMap } from 'leaflet';
import {
  createFullImageRasterSource,
  type RasterUrlFactory,
} from '../../src/viewport/fullImageRasterSource.js';
import type { RasterAsset, RasterMapRef } from '../../src/viewport/RasterSource.js';

const MAP: RasterMapRef = {
  id: '22222222-2222-4222-8222-222222222222',
  imagePath: 'maps/overview.png',
  imageWidth: 8000,
  imageHeight: 6000,
  initialView: { x: 4000, y: 3000, zoom: 0.5 },
};

const PNG: RasterAsset = {
  mediaType: 'image/png',
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
};

function recordingUrls(url = 'blob:plotpin-test') {
  const create = vi.fn<RasterUrlFactory['create']>(() => url);
  const release = vi.fn<RasterUrlFactory['release']>();
  return { factory: { create, release } satisfies RasterUrlFactory, create, release };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('full-image raster source', () => {
  it('RF1 reads the declared image path through the injected port', async () => {
    const readAsset = vi.fn().mockResolvedValue(PNG);
    const source = createFullImageRasterSource({ readAsset, urls: recordingUrls().factory });

    await source.load(MAP, '/campaigns/barovia');

    expect(readAsset).toHaveBeenCalledExactlyOnceWith('/campaigns/barovia', 'maps/overview.png');
    expect(source.kind).toBe('single-image');
  });

  it('RF2 defines bounds from the declared pixel dimensions, not from decoding', async () => {
    const source = createFullImageRasterSource({
      readAsset: vi.fn().mockResolvedValue(PNG),
      urls: recordingUrls().factory,
    });

    const raster = await source.load(MAP, '/c');

    expect(raster.width).toBe(8000);
    expect(raster.height).toBe(6000);
    const layer = raster.toTileLayer();
    if (!(layer instanceof ImageOverlay)) {
      throw new Error('the v1 full-image source must mount an ImageOverlay');
    }
    const bounds = layer.getBounds();
    expect([bounds.getSouth(), bounds.getWest()]).toEqual([0, 0]);
    expect([bounds.getNorth(), bounds.getEast()]).toEqual([6000, 8000]);
  });

  it('RF3 mounts the object URL created from the read bytes', async () => {
    const { factory, create } = recordingUrls('blob:unit-url');
    const source = createFullImageRasterSource({
      readAsset: vi.fn().mockResolvedValue(PNG),
      urls: factory,
    });

    const raster = await source.load(MAP, '/c');
    expect(create).toHaveBeenCalledExactlyOnceWith(PNG);

    const container = document.createElement('div');
    document.body.append(container);
    const map = createLeafletMap(container, { crs: CRS.Simple });
    map.setView([0, 0], 0);
    raster.toTileLayer().addTo(map);

    const image = container.querySelector('img');
    expect(image).not.toBeNull();
    expect(image?.getAttribute('src')).toBe('blob:unit-url');

    map.remove();
    container.remove();
  });

  it('RF4 releases the object URL exactly once when the raster is unmounted', async () => {
    const { factory, release } = recordingUrls('blob:unit-url');
    const source = createFullImageRasterSource({
      readAsset: vi.fn().mockResolvedValue(PNG),
      urls: factory,
    });

    const raster = await source.load(MAP, '/c');
    raster.release();
    raster.release();

    expect(release).toHaveBeenCalledExactlyOnceWith('blob:unit-url');
  });

  it('RF5 rejects with the read failure and never creates a URL', async () => {
    const { factory, create } = recordingUrls();
    const readAsset = vi.fn().mockRejectedValue(new Error('asset path escapes the campaign folder'));
    const source = createFullImageRasterSource({ readAsset, urls: factory });

    await expect(source.load(MAP, '/c')).rejects.toThrow('escapes the campaign folder');
    expect(create).not.toHaveBeenCalled();
  });
});
