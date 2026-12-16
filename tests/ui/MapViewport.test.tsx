// @vitest-environment jsdom
/**
 * React bridge to the Viewport Seam (pp-00044).
 *
 * The component owns no raster logic: it creates one surface, hands the active
 * Map's raster to it, and guarantees that a raster arriving after unmount is
 * released instead of mounted.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapViewport } from '../../src/ui/MapViewport.js';
import type {
  LoadedRaster,
  RasterMapRef,
  RasterSource,
} from '../../src/viewport/RasterSource.js';

const MAP: RasterMapRef = {
  id: '22222222-2222-4222-8222-222222222222',
  imagePath: 'maps/overview.png',
  imageWidth: 8000,
  imageHeight: 6000,
};

function loadedRaster() {
  const release = vi.fn();
  const loaded: LoadedRaster = {
    width: 8000,
    height: 6000,
    toTileLayer: vi.fn(),
    release,
  };
  return { loaded, release };
}

function fakeSurface() {
  const show = vi.fn();
  const clear = vi.fn();
  const destroy = vi.fn();
  return { createSurface: () => ({ show, clear, destroy }), show, clear, destroy };
}

function sourceReturning(loaded: LoadedRaster) {
  const load = vi.fn(() => Promise.resolve(loaded));
  const source: RasterSource = { kind: 'single-image', load };
  return { source, load };
}

afterEach(cleanup);

describe('MapViewport', () => {
  it('MV1 shows the placeholder and loads nothing without an active Map', () => {
    const { createSurface, show } = fakeSurface();
    const { source, load } = sourceReturning(loadedRaster().loaded);

    render(
      <MapViewport
        rasterSource={source}
        map={null}
        basePath={null}
        placeholder="Choose a Map to begin."
        createSurface={createSurface}
      />,
    );

    expect(screen.getByText('Choose a Map to begin.')).toBeTruthy();
    expect(screen.getByLabelText('Map')).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });

  it('MV2 loads the active Map raster and shows it on the surface', async () => {
    const { createSurface, show } = fakeSurface();
    const { loaded } = loadedRaster();
    const { source, load } = sourceReturning(loaded);

    render(
      <MapViewport
        rasterSource={source}
        map={MAP}
        basePath="/campaigns/barovia"
        createSurface={createSurface}
      />,
    );

    await waitFor(() => {
      expect(show).toHaveBeenCalledExactlyOnceWith(loaded);
    });
    expect(load).toHaveBeenCalledExactlyOnceWith(MAP, '/campaigns/barovia');
  });

  it('MV3 reports a read failure instead of mounting a broken raster', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { createSurface, show } = fakeSurface();
    const source: RasterSource = {
      kind: 'single-image',
      load: vi.fn().mockRejectedValue(new Error('asset path escapes the campaign folder')),
    };

    render(
      <MapViewport rasterSource={source} map={MAP} basePath="/c" createSurface={createSurface} />,
    );

    expect(await screen.findByRole('status')).toHaveProperty(
      'textContent',
      "This Map's image could not be read from the Campaign folder.",
    );
    expect(show).not.toHaveBeenCalled();
    expect(reported).toHaveBeenCalledOnce();
  });

  it('MV4 clears the surface when the active Map goes away', async () => {
    const { createSurface, show, clear } = fakeSurface();
    const { source } = sourceReturning(loadedRaster().loaded);

    const view = render(
      <MapViewport rasterSource={source} map={MAP} basePath="/c" createSurface={createSurface} />,
    );
    await waitFor(() => {
      expect(show).toHaveBeenCalledOnce();
    });

    view.rerender(
      <MapViewport
        rasterSource={source}
        map={null}
        basePath="/c"
        placeholder="Choose a Map to begin."
        createSurface={createSurface}
      />,
    );

    expect(clear).toHaveBeenCalledOnce();
  });

  it('MV5 releases a raster that resolves after unmount', async () => {
    const { createSurface, show } = fakeSurface();
    const { loaded, release } = loadedRaster();
    let resolveLoad: (raster: LoadedRaster) => void = () => undefined;
    const source: RasterSource = {
      kind: 'single-image',
      load: () =>
        new Promise<LoadedRaster>((resolve) => {
          resolveLoad = resolve;
        }),
    };

    const view = render(
      <MapViewport rasterSource={source} map={MAP} basePath="/c" createSurface={createSurface} />,
    );
    view.unmount();
    resolveLoad(loaded);

    await waitFor(() => {
      expect(release).toHaveBeenCalledOnce();
    });
    expect(show).not.toHaveBeenCalled();
  });
});
