// @vitest-environment jsdom
vi.hoisted(() => {
  class FakeWebKitCSSMatrix { m11 = 1; }
  (globalThis as { WebKitCSSMatrix?: unknown }).WebKitCSSMatrix = FakeWebKitCSSMatrix;
});
/**
 * Pin selection plumbing (pp-00048): click pick, virtual cursor, focus ring.
 *
 * The seam owns hit-testing, spatial stepping and the ring so click and keyboard
 * selection share one coordinate mapping. The surface is stateless about which
 * Pin is selected: the UI tells it which Pin to ring.
 */
import { imageOverlay, point } from 'leaflet';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Marker } from '../../src/domain/campaign.js';
import { createLeafletMapSurface, type MapSurface } from '../../src/viewport/leafletMapSurface.js';
import { mapPixelToContainerPoint } from '../../src/viewport/coordMapper.js';
import {
  FOCUS_MARGIN_PX,
  FOCUS_RING_CASING,
  FOCUS_RING_CASING_WIDTH,
  FOCUS_RING_COLOR,
  FOCUS_RING_CORNER_RADIUS,
  FOCUS_RING_PADDING,
} from '../../src/viewport/pinLayer.js';
import { pinIconBox, pinVisualFor } from '../../src/viewport/pinTokens.js';
import type { LoadedRaster, RasterMapRef } from '../../src/viewport/RasterSource.js';
import { createCanvasMock, type RecordedPaint } from '../support/canvasMock.js';

const MAP: RasterMapRef = {
  id: 'map-a',
  imagePath: 'maps/a.png',
  imageWidth: 1600,
  imageHeight: 600,
  initialView: { x: 800, y: 300, zoom: 1 },
};

function marker(id: string, x: number, y: number): Marker {
  return {
    id, mapId: MAP.id, name: id, category: 'location', geometry: { type: 'point', x, y },
    visitedAt: null, panelIds: [], journalEntryIds: [], createdAt: '', updatedAt: '',
  };
}

function setup(markers: readonly Marker[] = []) {
  const canvas = createCanvasMock();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvas.context);
  const container = document.createElement('div');
  Object.defineProperties(container, {
    clientWidth: { configurable: true, value: 800 },
    clientHeight: { configurable: true, value: 600 },
  });
  document.body.append(container);
  const surface = createLeafletMapSurface(container);
  const raster: LoadedRaster = {
    width: MAP.imageWidth, height: MAP.imageHeight,
    toTileLayer: () => imageOverlay('blob:test', [[0, 0], [MAP.imageHeight, MAP.imageWidth]]),
    release: vi.fn(),
  };
  surface.show(raster, MAP);
  surface.setMarkers(MAP.id, markers);
  canvas.paints.length = 0;
  canvas.strokeStyles.length = 0;
  return { ...canvas, container, surface };
}

/** The casing stroke of a focus ring, which no icon casing shares. */
const ringPaints = (paints: readonly RecordedPaint[]): RecordedPaint[] =>
  paints.filter(
    (paint) =>
      paint.kind === 'stroke'
      && paint.strokeStyle === FOCUS_RING_CASING
      && paint.lineWidth === FOCUS_RING_CASING_WIDTH,
  );

/** Where a ring around `pin` drawn at container `at` starts its rounded path. */
function ringOrigin(pin: Marker, at: { x: number; y: number }): [number, number] {
  const box = pinIconBox(at, pinVisualFor(pin));
  return [
    box.left - FOCUS_RING_PADDING + FOCUS_RING_CORNER_RADIUS,
    box.top - FOCUS_RING_PADDING,
  ];
}

function origin(paint: RecordedPaint): [number, number] {
  const first = paint.path[0];
  if (first === undefined || first.op !== 'move') throw new Error('expected a path origin');
  return [first.args[0] ?? Number.NaN, first.args[1] ?? Number.NaN];
}

function key(key: string, shiftKey = false): KeyboardEvent {
  return new KeyboardEvent('keydown', { key, shiftKey, cancelable: true });
}

function clickAt(surface: MapSurface, x: number, y: number): void {
  surface.leaflet.fire('click', { containerPoint: point(x, y) });
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('focus ring', () => {
  // The Map is 1600×600 shown at 1x in an 800×600 viewport centred on image
  // (800, 300): image (600, 300) sits at container (200, 300).
  it('PK1 rings the focused Pin with a two-tone frame around its icon', () => {
    const pin = marker('pin', 600, 300);
    const { surface, paints, strokeStyles } = setup([pin, marker('other', 100, 100)]);

    surface.focusPin('pin');

    const rings = ringPaints(paints);
    expect(rings).toHaveLength(1);
    expect(origin(rings[0] as RecordedPaint)).toEqual(ringOrigin(pin, { x: 200, y: 300 }));
    expect(strokeStyles.slice(-2)).toEqual([FOCUS_RING_CASING, FOCUS_RING_COLOR]);
    surface.destroy();
  });

  it('PK2 follows the Pin through zoom using the live seam transform', () => {
    const pin = marker('pin', 600, 300);
    const { surface, paints } = setup([pin]);
    surface.leaflet.setZoom(-1, { animate: false }); // half size: image (600, 300) → (300, 300)
    paints.length = 0;

    surface.focusPin('pin');

    const rings = ringPaints(paints);
    expect(rings).toHaveLength(1);
    expect(origin(rings[0] as RecordedPaint)).toEqual(ringOrigin(pin, { x: 300, y: 300 }));
    surface.destroy();
  });

  it('PK3 draws no ring for no Pin, an unknown Pin, or another Map\'s Pin', () => {
    const pin = marker('pin', 600, 300);
    const { surface, paints } = setup([pin]);

    surface.focusPin('missing');
    expect(ringPaints(paints)).toEqual([]);

    paints.length = 0;
    surface.focusPin('pin');
    expect(ringPaints(paints)).toHaveLength(1);

    paints.length = 0;
    surface.focusPin(null);
    expect(ringPaints(paints)).toEqual([]);
    surface.destroy();
  });

  it('PK4 brings an off-screen focused Pin into view with a margin', () => {
    const pin = marker('far', 1500, 300);
    const { surface, paints } = setup([pin]);
    const before = surface.leaflet.getCenter().lng;

    surface.focusPin('far');

    const ring = mapPixelToContainerPoint(surface.leaflet, 1500, 300, MAP.imageHeight);
    expect(surface.leaflet.getCenter().lng).toBeGreaterThan(before);
    expect(ring.x).toBeGreaterThanOrEqual(FOCUS_MARGIN_PX);
    expect(ring.x).toBeLessThanOrEqual(800 - FOCUS_MARGIN_PX);
    // Panning redraws mid-gesture and again on settle; the ring ends in one place.
    const rings = ringPaints(paints);
    expect(rings.length).toBeGreaterThan(0);
    expect(origin(rings.at(-1) as RecordedPaint)).toEqual(ringOrigin(pin, ring));
    surface.destroy();
  });

  it('PK5 does not pan when the focused Pin is already visible', () => {
    const { surface } = setup([marker('near', 900, 300)]);
    const before = surface.leaflet.getCenter();

    surface.focusPin('near');

    expect(surface.leaflet.getCenter()).toEqual(before);
    surface.destroy();
  });
});

describe('virtual Pin cursor', () => {
  const PINS = [
    marker('origin', 800, 300),
    marker('right', 900, 300),
    marker('right-diagonal', 850, 350),
    marker('left', 700, 300),
    marker('up', 800, 200),
    marker('down', 800, 450),
  ];

  it('PK6 starts at the Pin nearest the view centre', () => {
    const { surface } = setup([marker('corner', 100, 100), marker('centre', 820, 290)]);

    expect(surface.nearestPin()?.id).toBe('centre');
    surface.destroy();
  });

  it('PK7 cannot start while the active Map has no Pins', () => {
    const { surface } = setup();

    expect(surface.nearestPin()).toBeNull();
    surface.destroy();
  });

  it('PK8 moves to the nearest Pin in the pressed direction, preferring the same row', () => {
    const { surface } = setup(PINS);
    const origin = { x: 800, y: 300 };

    expect(surface.stepPinCursor(origin, 'right')?.id).toBe('right');
    expect(surface.stepPinCursor(origin, 'left')?.id).toBe('left');
    expect(surface.stepPinCursor(origin, 'up')?.id).toBe('up');
    expect(surface.stepPinCursor(origin, 'down')?.id).toBe('down');
    surface.destroy();
  });

  it('PK9 does not step backwards when no Pin lies in that direction', () => {
    const { surface } = setup([marker('edge', 800, 300), marker('behind', 700, 300)]);

    expect(surface.stepPinCursor({ x: 800, y: 300 }, 'right')).toBeNull();
    expect(surface.stepPinCursor({ x: 800, y: 300 }, 'up')).toBeNull();
    surface.destroy();
  });

  it('PK10 has no Pin to move to while the active Map has none', () => {
    const { surface } = setup();

    expect(surface.stepPinCursor({ x: 800, y: 300 }, 'down')).toBeNull();
    surface.destroy();
  });
});

describe('click pick', () => {
  it('PK11 picks the Pin whose icon box is under the click using the live seam transform', () => {
    const { surface } = setup([marker('pin', 600, 300), marker('other', 100, 100)]);
    surface.leaflet.setZoom(-1, { animate: false }); // Pin at image (600, 300) → container (300, 300)
    const picked: Array<string | null> = [];
    surface.onPinPick((pin) => picked.push(pin?.id ?? null));

    clickAt(surface, 304, 303); // inside the icon box and its 4 px tolerance
    clickAt(surface, 340, 300); // right of the icon: empty map
    clickAt(surface, 10, 10);

    expect(picked).toEqual(['pin', null, null]);
    surface.destroy();
  });

  it('PK16 breaks an exact tie in document order', () => {
    const left = marker('left', 600, 300);
    const right = marker('right', 600, 300);
    // Both icons sit on the same point, so only document order can decide.
    const forward = setup([left, right]);
    const pickedForward: Array<string | null> = [];
    forward.surface.onPinPick((pin) => pickedForward.push(pin?.id ?? null));
    clickAt(forward.surface, 200, 300);
    forward.surface.destroy();

    const reversed = setup([right, left]);
    const pickedReversed: Array<string | null> = [];
    reversed.surface.onPinPick((pin) => pickedReversed.push(pin?.id ?? null));
    clickAt(reversed.surface, 200, 300);
    reversed.surface.destroy();

    expect(pickedForward).toEqual(['left']);
    expect(pickedReversed).toEqual(['right']);
  });

  it('PK12 stops reporting picks once unsubscribed or destroyed', () => {
    const { surface } = setup([marker('pin', 600, 300)]);
    const listener = vi.fn();

    clickAt(surface, 200, 300);
    const unsubscribe = surface.onPinPick(listener);
    clickAt(surface, 200, 300);
    unsubscribe();
    clickAt(surface, 200, 300);
    surface.onPinPick(listener);
    surface.destroy();
    clickAt(surface, 200, 300);

    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('viewport key model', () => {
  it('PK13 consumes zoom and pan keys and leaves Pin cursor keys to the focus proxy', () => {
    const { surface } = setup();
    const zoom = surface.leaflet.getZoom();

    expect(surface.handleKey(key('+'))).toBe(true);
    expect(surface.leaflet.getZoom()).toBeGreaterThan(zoom);
    expect(surface.handleKey(key('ArrowLeft', true))).toBe(true);
    expect(surface.handleKey(key('-'))).toBe(true);

    expect(surface.handleKey(key('ArrowLeft'))).toBe(false);
    expect(surface.handleKey(key('Enter'))).toBe(false);
    expect(surface.handleKey(key('Escape'))).toBe(false);
    surface.destroy();
  });

  it('PK14 makes the focus proxy the only keyboard entry, not the map container', () => {
    const { container } = setup();

    expect(container.getAttribute('tabindex')).toBeNull();
    expect(container.getAttribute('role')).toBeNull();
  });
});
