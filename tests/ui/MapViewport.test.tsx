// @vitest-environment jsdom
/**
 * React bridge to the Viewport Seam (pp-00044).
 *
 * The component owns no raster logic: it creates one surface, hands the active
 * Map's raster to it, and guarantees that a raster arriving after unmount is
 * released instead of mounted.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { imageOverlay } from 'leaflet';
import { MapViewport } from '../../src/ui/MapViewport.js';
import { createCoordMapper } from '../../src/viewport/coordMapper.js';
import {
  createLeafletMapSurface,
  type MapSurface,
} from '../../src/viewport/leafletMapSurface.js';
import { useAppStore } from '../../src/store/index.js';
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
  initialView: { x: 4000, y: 3000, zoom: 0.5 },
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
  const mapper = createCoordMapper();
  const leaflet = null as unknown as MapSurface['leaflet'];
  const createSurface = (): MapSurface => ({ show, clear, destroy, mapper, leaflet });
  return { createSurface, show, clear, destroy };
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
      expect(show).toHaveBeenCalledExactlyOnceWith(loaded, MAP);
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

  it('MV6 rebinds through the seam when the active Map changes, without recreating the surface', async () => {
    const SECOND_MAP: RasterMapRef = {
      ...MAP,
      id: '33333333-3333-4333-8333-333333333333',
      imagePath: 'maps/second.png',
      initialView: { x: 100, y: 200, zoom: 0.5 },
    };
    const { createSurface, show, clear, destroy } = fakeSurface();
    const { loaded: rasterA } = loadedRaster();
    const { loaded: rasterB } = loadedRaster();
    const load = vi
      .fn()
      .mockResolvedValueOnce(rasterA)
      .mockResolvedValueOnce(rasterB)
      .mockResolvedValueOnce(loadedRaster().loaded);
    const source: RasterSource = { kind: 'single-image', load };
    const trackCreateSurface = (): MapSurface => {
      trackCreateSurface.calls += 1;
      return createSurface();
    };
    trackCreateSurface.calls = 0;

    const view = render(
      <MapViewport
        rasterSource={source}
        map={MAP}
        basePath="/c"
        createSurface={trackCreateSurface}
      />,
    );
    await waitFor(() => {
      expect(show).toHaveBeenCalledWith(rasterA, MAP);
    });

    view.rerender(
      <MapViewport
        rasterSource={source}
        map={SECOND_MAP}
        basePath="/c"
        createSurface={trackCreateSurface}
      />,
    );
    await waitFor(() => {
      expect(show).toHaveBeenCalledWith(rasterB, SECOND_MAP);
    });

    view.rerender(
      <MapViewport
        rasterSource={source}
        map={MAP}
        basePath="/c"
        createSurface={trackCreateSurface}
      />,
    );
    await waitFor(() => {
      expect(load).toHaveBeenCalledTimes(3);
    });

    expect(trackCreateSurface.calls).toBe(1);
    expect(destroy).not.toHaveBeenCalled();
    expect(clear).toHaveBeenCalled();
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


describe('MapViewport frame path (pp-00045)', () => {
  it('FP1 does zero store, JSON or React work per frame; settles only on moveend', async () => {
    const mapper = createCoordMapper();
    const settle = vi.spyOn(mapper, 'settle');
    const { loaded } = loadedRaster();
    // The real surface mounts whatever toTileLayer returns; give it a real layer.
    loaded.toTileLayer = () => imageOverlay('blob:frame', [[0, 0], [6000, 8000]]);
    const { source } = sourceReturning(loaded);
    const commits: string[] = [];
    const recordCommit = (): void => {
      commits.push('commit');
    };
    let surface: MapSurface | null = null;

    render(
      <Profiler id="map" onRender={recordCommit}>
        <MapViewport
          rasterSource={source}
          map={MAP}
          basePath="/campaigns/barovia"
          createSurface={(element) => {
            surface = createLeafletMapSurface(element, { createMapper: () => mapper });
            return surface;
          }}
        />
      </Profiler>,
    );

    await waitFor(() => {
      expect(settle).toHaveBeenCalled();
    });
    const settleCallsAfterShow = settle.mock.calls.length;
    commits.length = 0;

    const jsonParse = vi.spyOn(JSON, 'parse');
    const storeListener = vi.fn();
    const unsubscribe = useAppStore.subscribe(storeListener);

    const requireSurface = (): MapSurface => {
      if (surface === null) throw new Error('surface was not created');
      return surface;
    };
    const activeSurface = requireSurface();

    // Synthetic frames, not real pointer input: this proves the render path has
    // no move handler at all. Real wheel/drag behaviour is covered manually and
    // by the pp-00049 harness.
    try {
      for (let i = 0; i < 500; i += 1) {
        activeSurface.leaflet.fire('move');
      }

      expect(settle.mock.calls.length).toBe(settleCallsAfterShow);
      expect(commits).toHaveLength(0);
      expect(storeListener).not.toHaveBeenCalled();
      expect(jsonParse).not.toHaveBeenCalled();
      expect(useAppStore.getState().status.dirty).toBe(false);

      // ...and the very next settled view refresh is counted exactly once.
      activeSurface.leaflet.fire('moveend');
      expect(settle.mock.calls.length).toBe(settleCallsAfterShow + 1);
    } finally {
      jsonParse.mockRestore();
      unsubscribe();
    }
  });
});
