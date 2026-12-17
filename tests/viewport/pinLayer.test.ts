// @vitest-environment jsdom
vi.hoisted(() => {
  class FakeWebKitCSSMatrix { m11 = 1; }
  (globalThis as { WebKitCSSMatrix?: unknown }).WebKitCSSMatrix = FakeWebKitCSSMatrix;
});
import { imageOverlay } from 'leaflet';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Marker } from '../../src/domain/campaign.js';
import { createLeafletMapSurface } from '../../src/viewport/leafletMapSurface.js';
import type { LoadedRaster, RasterMapRef } from '../../src/viewport/RasterSource.js';
import { generateF2 } from '../fixtures/generateF2.js';

const MAP: RasterMapRef = {
  id: 'map-a',
  imagePath: 'maps/a.png',
  imageWidth: 800,
  imageHeight: 600,
  initialView: { x: 400, y: 300, zoom: 1 },
};

function marker(id: string, x: number, y: number, mapId = MAP.id): Marker {
  return {
    id, mapId, name: id, category: 'location', geometry: { type: 'point', x, y },
    visitedAt: null, panelIds: [], journalEntryIds: [], createdAt: '', updatedAt: '',
  };
}

function setup(mapRef: RasterMapRef = MAP, width = 800, height = 600) {
  const context = {
    clearRect: vi.fn(), setTransform: vi.fn(), beginPath: vi.fn(),
    arc: vi.fn<(x: number, y: number, radius: number, start: number, end: number) => void>(),
    fill: vi.fn(), stroke: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  const container = document.createElement('div');
  Object.defineProperties(container, {
    clientWidth: { configurable: true, value: width },
    clientHeight: { configurable: true, value: height },
  });
  document.body.append(container);
  const surface = createLeafletMapSurface(container);
  const raster: LoadedRaster = {
    width: mapRef.imageWidth, height: mapRef.imageHeight,
    toTileLayer: () => imageOverlay('blob:test', [[0, 0], [mapRef.imageHeight, mapRef.imageWidth]]),
    release: vi.fn(),
  };
  surface.show(raster, mapRef);
  return { context, container, surface };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('canvas Pin layer', () => {
  it('draws active Map Pins at their mapped screen positions on one canvas', () => {
    const { surface, container, context } = setup();
    surface.setMarkers(MAP.id, [marker('center', 400, 300), marker('corner', 0, 0)]);

    expect(container.querySelectorAll('canvas')).toHaveLength(1);
    expect(container.querySelector('canvas')?.getAttribute('aria-hidden')).toBe('true');
    expect(context.arc).toHaveBeenCalledTimes(2);
    expect(context.arc.mock.calls[0]?.slice(0, 2)).toEqual([400, 300]);
    expect(context.arc.mock.calls[1]?.slice(0, 2)).toEqual([0, 0]);
    surface.destroy();
  });

  it('windows by padded viewport, including glyphs that cross the edge', () => {
    const { surface, context } = setup();
    surface.setMarkers(MAP.id, [
      marker('inside', 400, 300),
      marker('edge', -69, 300),
      marker('outside', -71, 300),
      marker('other-map', 400, 300, 'map-b'),
    ]);
    expect(context.arc.mock.calls.map((call) => call[0])).toEqual([400, -69]);
    surface.destroy();
  });

  it('draws all 550 F2 Pins when the entire Map is visible', () => {
    const fixture = generateF2();
    const f2Map = fixture.maps[0];
    if (f2Map === undefined) throw new Error('F2 Map missing');
    const map = { ...f2Map, initialView: { ...f2Map.initialView, zoom: 1 } };
    const { surface, context, container } = setup(map, 8000, 6000);
    surface.setMarkers(map.id, fixture.markers);
    expect(context.arc).toHaveBeenCalledTimes(550);
    expect(container.querySelectorAll('canvas')).toHaveLength(1);
    surface.destroy();
  });

  it('redraws new visible Pins as the Map pans and clears on removal', () => {
    const { surface, context, container } = setup();
    surface.setMarkers(MAP.id, [marker('first', 400, 300), marker('later', 1200, 300)]);
    expect(context.arc).toHaveBeenCalledTimes(1);
    context.arc.mockClear();
    surface.leaflet.panBy([800, 0], { animate: false });
    expect(context.arc.mock.calls.some((call) => call[0] === 400 && call[1] === 300)).toBe(true);
    context.arc.mockClear();
    surface.setMarkers(MAP.id, []);
    expect(container.querySelector('canvas')?.style.display).toBe('none');
    surface.leaflet.fire('move');
    expect(context.arc).not.toHaveBeenCalled();
    surface.destroy();
    expect(container.querySelectorAll('canvas')).toHaveLength(0);
    surface.leaflet.fire('move');
    expect(context.arc).not.toHaveBeenCalled();
  });

  it('uses the current transform at fractional zoom and redraws after a Pin moves', () => {
    const { surface, context } = setup();
    surface.setMarkers(MAP.id, [marker('pin', 500, 200)]);
    context.arc.mockClear();
    surface.leaflet.setZoom(-1, { animate: false });
    expect(context.arc.mock.lastCall?.slice(0, 2)).toEqual([450, 250]);
    context.arc.mockClear();
    surface.setMarkers(MAP.id, [marker('pin', 300, 400)]);
    expect(context.arc.mock.lastCall?.slice(0, 2)).toEqual([350, 350]);
    surface.destroy();
  });

  it('never paints a pending Map snapshot over the previous raster', () => {
    const { surface, context, container } = setup();
    surface.setMarkers(MAP.id, [marker('a', 400, 300)]);
    context.arc.mockClear();
    surface.setMarkers('map-b', [marker('b', 400, 300, 'map-b')]);
    expect(container.querySelector('canvas')?.style.display).toBe('none');
    expect(context.arc).not.toHaveBeenCalled();
    const nextMap = { ...MAP, id: 'map-b' };
    surface.show({
      width: 800, height: 600,
      toTileLayer: () => imageOverlay('blob:next', [[0, 0], [600, 800]]),
      release: vi.fn(),
    }, nextMap);
    expect(container.querySelector('canvas')?.style.display).toBe('');
    expect(context.arc).toHaveBeenCalledTimes(1);
    surface.destroy();
  });

  it('uses a high-DPI backing store without scaling Pin coordinates twice', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const { surface, context, container } = setup();
    surface.setMarkers(MAP.id, [marker('pin', 400, 300)]);
    const canvas = container.querySelector('canvas');
    expect(canvas?.width).toBe(1600);
    expect(canvas?.height).toBe(1200);
    expect(canvas?.style.width).toBe('800px');
    expect(context.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
    expect(context.arc.mock.lastCall?.slice(0, 2)).toEqual([400, 300]);
    surface.destroy();
    vi.unstubAllGlobals();
  });
});
