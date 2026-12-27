// @vitest-environment jsdom
// jsdom reports no CSS 3D support, so Leaflet's Browser.any3d is false and it
// rounds zoom to whole integers, ignoring zoomSnap: 0. Stub WebKitCSSMatrix
// before Leaflet loads so the CRS.Simple fractional-zoom path is exercised.
vi.hoisted(() => {
  class FakeWebKitCSSMatrix {
    m11 = 1;
  }
  (globalThis as { WebKitCSSMatrix?: unknown }).WebKitCSSMatrix = FakeWebKitCSSMatrix;
});

/**
 * Leaflet surface bridge (pp-00044 pan/zoom plumbing: pp-00045).
 *
 * The surface owns the one Leaflet instance and exactly one raster layer at a time.
 * It owns layers only: the caller keeps the `LoadedRaster` handle and releases it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { imageOverlay } from 'leaflet';
import {
  KEY_PAN_DELTA_PX,
  KEY_ZOOM_STEP,
  MAX_ZOOM,
  MIN_ZOOM,
  clampZoom,
  createCoordMapper,
} from '../../src/viewport/coordMapper.js';
import { createLeafletMapSurface } from '../../src/viewport/leafletMapSurface.js';
import type { LoadedRaster, RasterMapRef } from '../../src/viewport/RasterSource.js';

const MAP: RasterMapRef = {
  id: '22222222-2222-4222-8222-222222222222',
  imagePath: 'maps/overview.png',
  imageWidth: 800,
  imageHeight: 600,
  initialView: { x: 400, y: 300, zoom: 0.5 },
};

function raster(url: string, width = 800, height = 600): LoadedRaster {
  return {
    width,
    height,
    toTileLayer: () => imageOverlay(url, [[0, 0], [height, width]]),
    release: vi.fn(),
  };
}

/** The viewport key model is reached through `handleKey` (the proxy forwards to it). */
function keydown(surface: { handleKey(event: KeyboardEvent): boolean }, key: string, shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
  surface.handleKey(event);
  return event;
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

    surface.show(raster('blob:one'), MAP);

    expect(element.querySelectorAll('img')).toHaveLength(1);
    expect(element.querySelector('img')?.getAttribute('src')).toBe('blob:one');
    surface.destroy();
  });

  it('MS2 replaces the previous layer instead of stacking a second one', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);

    surface.show(raster('blob:first'), MAP);
    surface.show(raster('blob:second'), MAP);

    expect(element.querySelectorAll('img')).toHaveLength(1);
    expect(element.querySelector('img')?.getAttribute('src')).toBe('blob:second');
    surface.destroy();
  });

  it('MS3 clears the layer and treats a repeated clear as inert', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);

    surface.show(raster('blob:only'), MAP);
    surface.clear();
    surface.clear();

    expect(element.querySelectorAll('img')).toHaveLength(0);
    surface.destroy();
  });

  it('MS4 destroys the map and leaves the container empty', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);

    surface.show(raster('blob:doomed'), MAP);
    surface.destroy();

    expect(element.querySelectorAll('img')).toHaveLength(0);
    expect(element.children).toHaveLength(0);
  });
});

describe('Pan and zoom plumbing (pp-00045)', () => {
  it('PZ1 applies the declared initial view: converted zoom and pixel-flipped center', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);

    surface.show(raster('blob:init'), MAP);

    // zoom 0.5x → log2(0.5) = -1; y-flipped: lat = imageHeight - initialView.y
    expect(surface.leaflet.getZoom()).toBe(-1);
    expect(surface.leaflet.getCenter().lat).toBeCloseTo(MAP.imageHeight - MAP.initialView.y, 6);
    expect(surface.leaflet.getCenter().lng).toBeCloseTo(MAP.initialView.x, 6);
    // show() settles the shared cache synchronously (via the setView moveend).
    expect(surface.mapper.get(MAP.id)?.zoom).toBe(-1);
    expect(surface.mapper.get(MAP.id)?.transformVersion).toBe(1);
    surface.destroy();
  });

  it('PZ2 clamps to 0.1x–4x and never beyond', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);
    surface.show(raster('blob:clamp'), MAP);

    surface.leaflet.setZoom(-100, { animate: false });
    expect(surface.leaflet.getZoom()).toBeCloseTo(MIN_ZOOM, 6);

    surface.leaflet.setZoom(100, { animate: false });
    expect(surface.leaflet.getZoom()).toBe(MAX_ZOOM);

    // zoomOut below the floor is a no-op at the clamp.
    for (let i = 0; i < 20; i += 1) surface.leaflet.zoomOut(KEY_ZOOM_STEP);
    expect(surface.leaflet.getZoom()).toBeCloseTo(MIN_ZOOM, 6);
    for (let i = 0; i < 40; i += 1) surface.leaflet.zoomIn(KEY_ZOOM_STEP);
    expect(surface.leaflet.getZoom()).toBe(MAX_ZOOM);
    surface.destroy();
  });

  it('PZ3 keeps fractional zoom levels instead of snapping', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);
    surface.show(raster('blob:fractional'), MAP);

    surface.leaflet.setZoom(clampZoom(-0.75), { animate: false });
    expect(surface.leaflet.getZoom()).toBeCloseTo(-0.75, 9);
    surface.destroy();
  });

  it('PZ4 disables Leaflet built-ins the seam replaces', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);
    const options = surface.leaflet.options;

    expect(options.zoomSnap).toBe(0);
    expect(options.keyboard).toBe(false);
    expect(options.doubleClickZoom).toBe(false);
    expect(options.boxZoom).toBe(false);
    expect(options.zoomAnimation).toBe(false);
    expect(options.fadeAnimation).toBe(false);
    expect(options.markerZoomAnimation).toBe(false);
    expect(options.inertia).toBe(false);
    expect(options.scrollWheelZoom).not.toBe(false);
    expect(surface.leaflet.dragging).toBeDefined();
    surface.destroy();
  });

  it('PZ5 +/- zoom by one step and clamp at the bounds', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);
    surface.show(raster('blob:keys'), MAP);
    expect(surface.leaflet.getZoom()).toBe(-1);

    keydown(surface, '=');
    expect(surface.leaflet.getZoom()).toBeCloseTo(-1 + KEY_ZOOM_STEP, 9);
    keydown(surface, '+');
    expect(surface.leaflet.getZoom()).toBeCloseTo(-1 + 2 * KEY_ZOOM_STEP, 9);
    keydown(surface, '-');
    expect(surface.leaflet.getZoom()).toBeCloseTo(-1 + KEY_ZOOM_STEP, 9);

    for (let i = 0; i < 100; i += 1) keydown(surface, '+');
    expect(surface.leaflet.getZoom()).toBe(MAX_ZOOM);
    for (let i = 0; i < 100; i += 1) keydown(surface, '-');
    expect(surface.leaflet.getZoom()).toBeCloseTo(MIN_ZOOM, 9);
    surface.destroy();
  });

  it('PZ6 Shift+Arrow pans by the seam delta and plain arrows do nothing', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);
    surface.show(raster('blob:pan'), MAP);
    const before = surface.leaflet.getCenter();

    keydown(surface, 'ArrowUp', true);
    const afterShiftUp = surface.leaflet.getCenter();
    expect(afterShiftUp.lat).toBeGreaterThan(before.lat);
    expect(afterShiftUp.lng).toBeCloseTo(before.lng, 9);

    keydown(surface, 'ArrowLeft', true);
    const afterShiftLeft = surface.leaflet.getCenter();
    expect(afterShiftLeft.lng).toBeLessThan(afterShiftUp.lng);
    expect(afterShiftLeft.lat).toBeCloseTo(afterShiftUp.lat, 9);

    const zoomBefore = surface.leaflet.getZoom();
    const event = keydown(surface, 'ArrowUp');
    expect(surface.leaflet.getCenter().lat).toBe(afterShiftLeft.lat);
    expect(surface.leaflet.getZoom()).toBe(zoomBefore);
    expect(event.defaultPrevented).toBe(false);

    const panEvent = keydown(surface, 'ArrowDown', true);
    expect(panEvent.defaultPrevented).toBe(true);
    surface.destroy();
  });

  it('PZ7 pans by exactly the keyboard delta through the key handler', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);
    surface.show(raster('blob:syncpan'), MAP);
    const before = surface.leaflet.getCenter();
    const zoom = surface.leaflet.getZoom();

    keydown(surface, 'ArrowRight', true);

    const after = surface.leaflet.getCenter();
    // At zoom z one screen pixel is 2^-z CRS units; the viewport moved right by
    // KEY_PAN_DELTA_PX screen pixels, so the centre moves the same amount.
    const expectedDelta = KEY_PAN_DELTA_PX / 2 ** zoom;
    expect(after.lng - before.lng).toBeCloseTo(expectedDelta, 6);
    expect(after.lat).toBeCloseTo(before.lat, 6);
    surface.destroy();
  });

  it('PZ10 clamps a declared initialView above the maximum scale', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);
    const hugeView: RasterMapRef = { ...MAP, initialView: { x: 400, y: 300, zoom: 16 } };

    surface.show(raster('blob:huge'), hugeView);

    expect(surface.leaflet.getZoom()).toBe(MAX_ZOOM);
    surface.destroy();
  });

  it('PZ8 ignores keys after destroy', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);
    surface.show(raster('blob:destroy'), MAP);
    const zoom = surface.leaflet.getZoom();

    surface.destroy();
    keydown(surface, '+');
    expect(surface.leaflet.getZoom()).toBe(zoom);
  });

  it('PZ9 refreshes the mapper on moveend, never per move frame', () => {
    const element = container();
    const mapper = createCoordMapper();
    const settle = vi.spyOn(mapper, 'settle');
    const surface = createLeafletMapSurface(element, { createMapper: () => mapper });
    surface.show(raster('blob:settle'), MAP);

    const afterShow = settle.mock.calls.length;
    for (let i = 0; i < 25; i += 1) {
      surface.leaflet.fire('move');
    }
    expect(settle.mock.calls.length).toBe(afterShow);
    surface.leaflet.fire('moveend');
    expect(settle.mock.calls.length).toBe(afterShow + 1);
    surface.destroy();
  });

  it('steps zoom in and out, resets to initialView, and notifies settled-view listeners', () => {
    const element = container();
    const surface = createLeafletMapSurface(element);
    const scales: (number | null)[] = [];
    const unsubscribe = surface.onViewSettled((scale) => {
      scales.push(scale);
    });

    surface.show(raster('blob:controls'), MAP);
    expect(scales).toEqual([0.5]);

    surface.zoomIn();
    expect(surface.leaflet.getZoom()).toBeCloseTo(-1 + KEY_ZOOM_STEP, 9);

    surface.zoomOut();
    expect(surface.leaflet.getZoom()).toBeCloseTo(-1, 9);

    keydown(surface, 'ArrowRight', true);
    surface.zoomIn();
    expect(surface.leaflet.getCenter().lng).not.toBeCloseTo(MAP.initialView.x, 3);

    surface.resetView();
    expect(surface.leaflet.getZoom()).toBe(-1);
    expect(surface.leaflet.getCenter().lng).toBeCloseTo(MAP.initialView.x, 6);
    expect(surface.leaflet.getCenter().lat).toBeCloseTo(MAP.imageHeight - MAP.initialView.y, 6);

    surface.clear();
    expect(scales[scales.length - 1]).toBeNull();

    unsubscribe();
    const countAfterUnsubscribe = scales.length;
    surface.show(raster('blob:controls-2'), MAP);
    expect(scales).toHaveLength(countAfterUnsubscribe);

    surface.destroy();
  });
});
