// @vitest-environment jsdom
vi.hoisted(() => {
  class FakeWebKitCSSMatrix { m11 = 1; }
  (globalThis as { WebKitCSSMatrix?: unknown }).WebKitCSSMatrix = FakeWebKitCSSMatrix;
});
import { imageOverlay, point } from 'leaflet';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Marker, MarkerCategory } from '../../src/domain/campaign.js';
import { createLeafletMapSurface } from '../../src/viewport/leafletMapSurface.js';
import {
  FOCUS_RING_CASING,
  FOCUS_RING_COLOR,
  FOCUS_RING_CORNER_RADIUS,
} from '../../src/viewport/pinLayer.js';
import {
  PIN_GM_ONLY_ICON_SIZE,
  PIN_ICON_CASING_WIDTH,
  PIN_ICON_FILL,
  PIN_ICON_HIDDEN_STROKE,
  PIN_ICON_INK,
  PIN_ICON_STROKE_WIDTH,
  PIN_SHADOW_BLUR_PX,
  pinIconBox,
  pinVisualFor,
} from '../../src/viewport/pinTokens.js';
import type { LoadedRaster, RasterMapRef } from '../../src/viewport/RasterSource.js';
import { generateF2 } from '../fixtures/generateF2.js';
import { createCanvasMock, type RecordedPaint } from '../support/canvasMock.js';
import { casingPaints, iconPathOrigin, pathOrigin } from '../support/pinPaint.js';
import { CONTRAST_SWATCHES, contrastRatio } from '../support/pinContrast.js';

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

function filledMarker(
  id: string,
  x: number,
  y: number,
  category: MarkerCategory,
  playerVisible: boolean,
): Marker {
  return { ...marker(id, x, y), category, playerVisible };
}

function setup(mapRef: RasterMapRef = MAP, width = 800, height = 600) {
  const canvas = createCanvasMock();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvas.context);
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
  canvas.paints.length = 0;
  return { ...canvas, container, surface };
}

/** The icon's own line, drawn after the casing. */
const iconStrokes = (paints: readonly RecordedPaint[]): RecordedPaint[] =>
  paints.filter((paint) => paint.kind === 'stroke' && paint.lineWidth === PIN_ICON_STROKE_WIDTH);

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('canvas Pin layer', () => {
  it('draws active Map Pins at their mapped screen positions on one canvas', () => {
    const { surface, container, paints } = setup();
    const pins = [marker('center', 400, 300), marker('corner', 0, 0)];
    surface.setMarkers(MAP.id, pins);

    expect(container.querySelectorAll('canvas')).toHaveLength(1);
    expect(container.querySelector('canvas')?.getAttribute('aria-hidden')).toBe('true');
    expect(casingPaints(paints).map(pathOrigin)).toEqual([
      iconPathOrigin(pins[0] as Marker, { x: 400, y: 300 }),
      iconPathOrigin(pins[1] as Marker, { x: 0, y: 0 }),
    ]);
    surface.destroy();
  });

  it('windows by padded viewport, including icons that cross the edge', () => {
    const { surface, paints } = setup();
    const pins = [
      marker('inside', 400, 300),
      marker('edge', -93, 300),
      marker('outside', -96, 300),
      marker('other-map', 400, 300, 'map-b'),
    ];
    surface.setMarkers(MAP.id, pins);

    expect(casingPaints(paints).map(pathOrigin)).toEqual([
      iconPathOrigin(pins[0] as Marker, { x: 400, y: 300 }),
      iconPathOrigin(pins[1] as Marker, { x: -93, y: 300 }),
    ]);
    surface.destroy();
  });

  it('draws all 550 F2 Pins when the entire Map is visible', () => {
    const fixture = generateF2();
    const f2Map = fixture.maps[0];
    if (f2Map === undefined) throw new Error('F2 Map missing');
    const map = { ...f2Map, initialView: { ...f2Map.initialView, zoom: 1 } };
    const { surface, paints, container } = setup(map, 8000, 6000);
    surface.setMarkers(map.id, fixture.markers);
    expect(casingPaints(paints)).toHaveLength(550);
    expect(container.querySelectorAll('canvas')).toHaveLength(1);
    surface.destroy();
  });

  it('redraws new visible Pins as the Map pans and clears on removal', () => {
    const { surface, paints, container } = setup();
    surface.setMarkers(MAP.id, [marker('first', 400, 300), marker('later', 1200, 300)]);
    expect(casingPaints(paints)).toHaveLength(1);

    paints.length = 0;
    surface.leaflet.panBy([800, 0], { animate: false });
    expect(casingPaints(paints).length).toBeGreaterThan(0);

    paints.length = 0;
    surface.setMarkers(MAP.id, []);
    expect(container.querySelector('canvas')?.style.display).toBe('none');
    surface.leaflet.fire('move');
    expect(paints).toHaveLength(0);
    surface.destroy();
    expect(container.querySelectorAll('canvas')).toHaveLength(0);
    surface.leaflet.fire('move');
    expect(paints).toHaveLength(0);
  });

  it('uses the current transform at fractional zoom and redraws after a Pin moves', () => {
    const { surface, paints } = setup();
    const pin = marker('pin', 500, 200);
    surface.setMarkers(MAP.id, [pin]);

    paints.length = 0;
    surface.leaflet.setZoom(-1, { animate: false });
    expect(pathOrigin(casingPaints(paints)[0] as RecordedPaint)).toEqual(
      iconPathOrigin(pin, { x: 450, y: 250 }),
    );

    paints.length = 0;
    const moved = marker('pin', 300, 400);
    surface.setMarkers(MAP.id, [moved]);
    expect(pathOrigin(casingPaints(paints)[0] as RecordedPaint)).toEqual(
      iconPathOrigin(moved, { x: 350, y: 350 }),
    );
    surface.destroy();
  });

  it('never paints a pending Map snapshot over the previous raster', () => {
    const { surface, paints, container } = setup();
    surface.setMarkers(MAP.id, [marker('a', 400, 300)]);

    paints.length = 0;
    surface.setMarkers('map-b', [marker('b', 400, 300, 'map-b')]);
    expect(container.querySelector('canvas')?.style.display).toBe('none');
    expect(paints).toHaveLength(0);

    const nextMap = { ...MAP, id: 'map-b' };
    surface.show({
      width: 800, height: 600,
      toTileLayer: () => imageOverlay('blob:next', [[0, 0], [600, 800]]),
      release: vi.fn(),
    }, nextMap);
    expect(container.querySelector('canvas')?.style.display).toBe('');
    expect(paints.length).toBeGreaterThan(0);
    surface.destroy();
  });

  it('uses a high-DPI backing store without scaling Pin coordinates twice', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const { surface, setTransform, container } = setup();
    const pin = marker('pin', 400, 300);
    surface.setMarkers(MAP.id, [pin]);

    const canvas = container.querySelector('canvas');
    expect(canvas?.width).toBe(1600);
    expect(canvas?.height).toBe(1200);
    expect(canvas?.style.width).toBe('800px');
    expect(setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
    surface.destroy();
    vi.unstubAllGlobals();
  });
});

describe('Pin icon renderer', () => {
  it('PR5 paints an ink casing with shadow, then the icon itself', () => {
    const { surface, paints } = setup();
    surface.setMarkers(MAP.id, [filledMarker('pin', 400, 300, 'location', true)]);

    const [casing, fill, icon] = paints;
    expect(casing?.kind).toBe('stroke');
    expect(casing?.strokeStyle).toBe(PIN_ICON_INK);
    expect(casing?.lineWidth).toBe(PIN_ICON_CASING_WIDTH);
    expect(casing?.shadowBlur).toBe(PIN_SHADOW_BLUR_PX);
    expect(fill?.kind).toBe('fill');
    expect(fill?.fillStyle).toBe(PIN_ICON_FILL);
    expect(icon?.kind).toBe('stroke');
    expect(icon?.strokeStyle).toBe(PIN_ICON_INK);
    expect(icon?.lineWidth).toBe(PIN_ICON_STROKE_WIDTH);
    // Shadow state does not leak past the casing.
    expect(icon?.shadowBlur).toBe(0);
    surface.destroy();
  });

  it('PR6 fills visible Pins and outlines hidden or unset ones', () => {
    const { surface, paints } = setup();
    surface.setMarkers(MAP.id, [
      filledMarker('loc', 100, 300, 'location', true),
      filledMarker('hidden', 260, 300, 'quest', false),
      { ...marker('unset', 300, 300), category: 'note' },
    ]);

    expect(paints.filter((paint) => paint.kind === 'fill')).toHaveLength(1);
    expect(iconStrokes(paints).map((paint) => paint.strokeStyle)).toEqual([
      PIN_ICON_INK,
      PIN_ICON_HIDDEN_STROKE,
      PIN_ICON_HIDDEN_STROKE,
    ]);
    expect(casingPaints(paints)).toHaveLength(3);
    surface.destroy();
  });

  it('PR7 paints the same icon recipe and focus frame on every contrast swatch', () => {
    const recipes = CONTRAST_SWATCHES.map((swatch) => {
      const { surface, paints, arcs } = setup();
      surface.setMarkers(MAP.id, [filledMarker('pin', 400, 300, 'npc', true)]);
      const firstDraw = paints.map((paint) => ({
        kind: paint.kind,
        strokeStyle: paint.strokeStyle,
        fillStyle: paint.fillStyle,
        lineWidth: paint.lineWidth,
        shadowBlur: paint.shadowBlur,
      }));

      paints.length = 0;
      surface.focusPin('pin');
      const ring = paints.filter((paint) => paint.kind === 'stroke').slice(-2);
      expect(ring.map((paint) => paint.strokeStyle)).toEqual([FOCUS_RING_CASING, FOCUS_RING_COLOR]);
      expect((ring[0]?.lineWidth ?? 0) > (ring[1]?.lineWidth ?? 0)).toBe(true);
      expect(arcs.some(([, , radius]) => radius === FOCUS_RING_CORNER_RADIUS)).toBe(true);
      expect(
        Math.max(contrastRatio(PIN_ICON_INK, swatch), contrastRatio(PIN_ICON_FILL, swatch)),
        swatch,
      ).toBeGreaterThanOrEqual(4.5);
      surface.destroy();
      return firstDraw;
    });
    expect(recipes[1]).toEqual(recipes[0]);
    expect(recipes[2]).toEqual(recipes[0]);
  });

  it('PR8 reports the hovered Pin at its icon and suppresses hover during drag or map movement', () => {
    const { surface, container } = setup();
    const pin = marker('pin', 400, 300);
    surface.setMarkers(MAP.id, [pin, marker('other', 700, 500)]);
    const box = pinIconBox({ x: 400, y: 300 }, pinVisualFor(pin));
    const expectedAt = { x: box.left + box.width / 2, y: box.top };
    const events: Array<{ id: string; at: { x: number; y: number } } | null> = [];
    const unsubscribe = surface.onPinHover((hover) => {
      events.push(hover === null ? null : { id: hover.pin.id, at: hover.at });
    });
    const move = (x: number, y: number): void => {
      container.dispatchEvent(new MouseEvent('mousemove', {
        clientX: x, clientY: y, bubbles: true,
      }));
    };

    move(expectedAt.x, expectedAt.y + 4);
    expect(events).toEqual([{ id: 'pin', at: expectedAt }]);
    move(expectedAt.x + 1, expectedAt.y + 5); // same Pin: no duplicate notification
    expect(events).toHaveLength(1);
    move(10, 10);
    expect(events).toEqual([{ id: 'pin', at: expectedAt }, null]);

    move(expectedAt.x, expectedAt.y + 4);
    container.dispatchEvent(new MouseEvent('mousedown', {
      clientX: expectedAt.x, clientY: expectedAt.y + 4, buttons: 1, bubbles: true, cancelable: true,
    }));
    expect(events.at(-1)).toBeNull();
    const afterPress = events.length;
    move(expectedAt.x, expectedAt.y + 4);
    expect(events).toHaveLength(afterPress); // no hover while dragging
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: expectedAt.x, clientY: expectedAt.y + 4 }));
    move(expectedAt.x, expectedAt.y + 4);
    expect(events.at(-1)).toEqual({ id: 'pin', at: expectedAt });

    surface.leaflet.fire('movestart');
    expect(events.at(-1)).toBeNull();
    const afterMoveStart = events.length;
    move(expectedAt.x, expectedAt.y + 4);
    expect(events).toHaveLength(afterMoveStart); // no hover while the Map moves
    surface.leaflet.fire('moveend');
    move(expectedAt.x, expectedAt.y + 4);
    expect(events.at(-1)).toEqual({ id: 'pin', at: expectedAt });

    container.dispatchEvent(new MouseEvent('mouseleave'));
    expect(events.at(-1)).toBeNull();
    unsubscribe();
    surface.destroy();
  });

  it('PR11 draws GM-only Pins larger, outlined and pickable across their icon box', () => {
    const { surface, paints } = setup();
    const hidden = filledMarker('hidden-loc', 100, 300, 'location', false);
    surface.setMarkers(MAP.id, [hidden]);

    const box = pinIconBox({ x: 100, y: 300 }, pinVisualFor(hidden));
    expect(box.height).toBe(PIN_GM_ONLY_ICON_SIZE);
    expect(pathOrigin(casingPaints(paints)[0] as RecordedPaint)).toEqual(
      iconPathOrigin(hidden, { x: 100, y: 300 }),
    );
    expect(paints.some((paint) => paint.kind === 'fill')).toBe(false);

    const picks: Array<string | null> = [];
    surface.onPinPick((pin) => picks.push(pin?.id ?? null));
    surface.leaflet.fire('click', {
      containerPoint: point(box.left + box.width / 2, box.top + box.height / 2),
    });
    surface.leaflet.fire('click', { containerPoint: point(box.left + box.width / 2, box.top - 12) });
    expect(picks).toEqual(['hidden-loc', null]);
    surface.destroy();
  });
});
