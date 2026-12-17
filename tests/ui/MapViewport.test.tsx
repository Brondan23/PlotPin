// @vitest-environment jsdom
/**
 * React bridge to the Viewport Seam (pp-00044).
 *
 * The component owns no raster logic: it creates one surface, hands the active
 * Map's raster to it, and guarantees that a raster arriving after unmount is
 * released instead of mounted.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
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
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';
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
  const setMarkers = vi.fn();
  const mapper = createCoordMapper();
  const leaflet = null as unknown as MapSurface['leaflet'];
  const createSurface = (): MapSurface => ({ show, clear, destroy, setMarkers, mapper, leaflet });
  return { createSurface, show, clear, destroy, setMarkers };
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

  it('updates the active Map Pins without reloading its raster', async () => {
    const { createSurface, setMarkers } = fakeSurface();
    const { source, load } = sourceReturning(loadedRaster().loaded);
    const marker = { ...must(generateF0().markers[0], 'Pin'), mapId: MAP.id };
    const markers = [marker];

    const view = render(
      <MapViewport rasterSource={source} map={MAP} basePath="/c" markers={markers} createSurface={createSurface} />,
    );
    await waitFor(() => {
      expect(setMarkers).toHaveBeenLastCalledWith(MAP.id, markers);
    });

    const updated = [{ ...marker, name: 'Updated Pin' }];
    view.rerender(
      <MapViewport rasterSource={source} map={MAP} basePath="/c" markers={updated} createSurface={createSurface} />,
    );

    expect(setMarkers).toHaveBeenLastCalledWith(MAP.id, updated);
    expect(load).toHaveBeenCalledOnce();
  });

  it('keeps the latest Map and Pins when raster loads resolve out of order', async () => {
    const secondMap = { ...MAP, id: 'second-map', imagePath: 'maps/second.png' };
    const pinA = { ...must(generateF0().markers[0], 'Pin'), mapId: MAP.id };
    const pinB = { ...pinA, id: 'second-pin', mapId: secondMap.id };
    const updatedPinB = { ...pinB, name: 'Updated while loading' };
    const { createSurface, show, setMarkers } = fakeSurface();
    const rasterA = loadedRaster();
    const rasterB = loadedRaster();
    let resolveA!: (raster: LoadedRaster) => void;
    let resolveB!: (raster: LoadedRaster) => void;
    const source: RasterSource = {
      kind: 'single-image',
      load: vi.fn()
        .mockImplementationOnce(() => new Promise<LoadedRaster>((resolve) => { resolveA = resolve; }))
        .mockImplementationOnce(() => new Promise<LoadedRaster>((resolve) => { resolveB = resolve; })),
    };
    const view = render(
      <MapViewport rasterSource={source} map={MAP} markers={[pinA]} basePath="/c" createSurface={createSurface} />,
    );
    view.rerender(
      <MapViewport rasterSource={source} map={secondMap} markers={[pinB]} basePath="/c" createSurface={createSurface} />,
    );
    expect(setMarkers).toHaveBeenLastCalledWith(null, []);
    view.rerender(
      <MapViewport rasterSource={source} map={secondMap} markers={[updatedPinB]} basePath="/c" createSurface={createSurface} />,
    );

    await act(() => { resolveB(rasterB.loaded); return Promise.resolve(); });
    expect(show).toHaveBeenCalledExactlyOnceWith(rasterB.loaded, secondMap);
    expect(setMarkers).toHaveBeenLastCalledWith(secondMap.id, [updatedPinB]);

    await act(() => { resolveA(rasterA.loaded); return Promise.resolve(); });
    expect(rasterA.release).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledOnce();
    expect(setMarkers).toHaveBeenLastCalledWith(secondMap.id, [updatedPinB]);

    view.rerender(
      <MapViewport rasterSource={source} map={null} basePath="/c" createSurface={createSurface} />,
    );
    expect(setMarkers).toHaveBeenLastCalledWith(null, []);
    expect(rasterB.release).toHaveBeenCalledOnce();
  });

  it('ignores a read failure from a Map that is no longer active', async () => {
    const secondMap = { ...MAP, id: 'second-map', imagePath: 'maps/second.png' };
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { createSurface, show } = fakeSurface();
    const { loaded } = loadedRaster();
    let rejectFirst!: (reason: Error) => void;
    const source: RasterSource = {
      kind: 'single-image',
      load: vi.fn()
        .mockImplementationOnce(() => new Promise<LoadedRaster>((_resolve, reject) => { rejectFirst = reject; }))
        .mockResolvedValueOnce(loaded),
    };
    const view = render(
      <MapViewport rasterSource={source} map={MAP} basePath="/c" createSurface={createSurface} />,
    );
    view.rerender(
      <MapViewport rasterSource={source} map={secondMap} basePath="/c" createSurface={createSurface} />,
    );
    await waitFor(() => {
      expect(show).toHaveBeenCalledWith(loaded, secondMap);
    });
    await act(() => { rejectFirst(new Error('stale failure')); return Promise.resolve(); });

    expect(screen.queryByRole('status')).toBeNull();
    expect(reported).not.toHaveBeenCalled();
    reported.mockRestore();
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
    const createSurfaceSpy = vi.fn(createSurface);

    const view = render(
      <MapViewport
        rasterSource={source}
        map={MAP}
        basePath="/c"
        createSurface={createSurfaceSpy}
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
        createSurface={createSurfaceSpy}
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
        createSurface={createSurfaceSpy}
      />,
    );
    await waitFor(() => {
      expect(load).toHaveBeenCalledTimes(3);
    });

    expect(createSurfaceSpy).toHaveBeenCalledTimes(1);
    expect(destroy).not.toHaveBeenCalled();
    expect(clear).toHaveBeenCalled();
  });

  it('rebinds the raster and Pins when the surface is replaced', async () => {
    const first = fakeSurface();
    const second = fakeSurface();
    first.clear.mockImplementation(() => {
      expect(first.destroy).not.toHaveBeenCalled();
    });
    first.setMarkers.mockImplementation(() => {
      expect(first.destroy).not.toHaveBeenCalled();
    });
    const { loaded: rasterA, release: releaseA } = loadedRaster();
    const { loaded: rasterB } = loadedRaster();
    const source: RasterSource = {
      kind: 'single-image',
      load: vi.fn().mockResolvedValueOnce(rasterA).mockResolvedValueOnce(rasterB),
    };
    const markers = [{ ...must(generateF0().markers[0], 'Pin'), mapId: MAP.id }];
    const view = render(
      <MapViewport rasterSource={source} map={MAP} markers={markers} basePath="/c" createSurface={first.createSurface} />,
    );
    await waitFor(() => {
      expect(first.setMarkers).toHaveBeenLastCalledWith(MAP.id, markers);
    });

    view.rerender(
      <MapViewport rasterSource={source} map={MAP} markers={markers} basePath="/c" createSurface={second.createSurface} />,
    );
    await waitFor(() => {
      expect(second.show).toHaveBeenCalledWith(rasterB, MAP);
      expect(second.setMarkers).toHaveBeenLastCalledWith(MAP.id, markers);
    });
    expect(first.destroy).toHaveBeenCalledOnce();
    expect(releaseA).toHaveBeenCalledOnce();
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
    const context = {
      setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(),
      arc: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    };
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(context as unknown as CanvasRenderingContext2D);
    const markers = [{
      ...must(generateF0().markers[0], 'Pin'), mapId: MAP.id,
      geometry: { type: 'point' as const, x: 4000, y: 3000 },
    }];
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
          markers={markers}
          basePath="/campaigns/barovia"
          createSurface={(element) => {
            Object.defineProperties(element, {
              clientWidth: { configurable: true, value: 800 },
              clientHeight: { configurable: true, value: 600 },
            });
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

    // Synthetic frames exercise the populated canvas without claiming a browser
    // input-to-frame measurement; that remains with #84.
    context.arc.mockClear();
    try {
      for (let i = 0; i < 500; i += 1) {
        activeSurface.leaflet.fire('move');
      }

      expect(context.arc).toHaveBeenCalledTimes(500);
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
      getContext.mockRestore();
      unsubscribe();
    }
  });
});
