// @vitest-environment jsdom
/**
 * Leaflet surface bridge (pp-00044).
 *
 * The surface owns the one Leaflet instance and exactly one raster layer at a time.
 * It owns layers only: the caller keeps the `LoadedRaster` handle and releases it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { imageOverlay } from 'leaflet';
import { createLeafletMapSurface } from '../../src/viewport/leafletMapSurface.js';
import type { LoadedRaster } from '../../src/viewport/RasterSource.js';

function raster(url: string, width = 800, height = 600): LoadedRaster {
  return {
    width,
    height,
    toTileLayer: () => imageOverlay(url, [[0, 0], [height, width]]),
    release: vi.fn(),
  };
}

function container(): HTMLElement {
  const element = document.createElement('div');
  element.style.width = '800px';
  element.style.height = '600px';
  document.body.append(element);
  return element;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('Leaflet map surface', () => {
  it('MS1 mounts one image layer for the shown raster', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);

    surface.show(raster('blob:one'));

    expect(element.querySelectorAll('img')).toHaveLength(1);
    expect(element.querySelector('img')?.getAttribute('src')).toBe('blob:one');
    surface.destroy();
  });

  it('MS2 replaces the previous layer instead of stacking a second one', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);

    surface.show(raster('blob:first'));
    surface.show(raster('blob:second'));

    expect(element.querySelectorAll('img')).toHaveLength(1);
    expect(element.querySelector('img')?.getAttribute('src')).toBe('blob:second');
    surface.destroy();
  });

  it('MS3 clears the layer and treats a repeated clear as inert', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);

    surface.show(raster('blob:only'));
    surface.clear();
    surface.clear();

    expect(element.querySelectorAll('img')).toHaveLength(0);
    surface.destroy();
  });

  it('MS4 destroys the map and leaves the container empty', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);

    surface.show(raster('blob:doomed'));
    surface.destroy();

    expect(element.querySelectorAll('img')).toHaveLength(0);
    expect(element.children).toHaveLength(0);
  });
});
