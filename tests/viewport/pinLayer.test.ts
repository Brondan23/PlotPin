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
  FOCUS_RING_RADIUS,
} from '../../src/viewport/pinLayer.js';
import {
  PIN_CATEGORY_FILL,
  PIN_CORE_RADIUS,
  PIN_GM_ONLY_CORE_RADIUS,
  PIN_GM_ONLY_GLYPH_RADIUS,
  PIN_GM_ONLY_HALO_RADIUS,
  PIN_GM_ONLY_OUTER_RADIUS,
  PIN_GM_ONLY_RING_HALO,
  PIN_GM_ONLY_RING_OUTER,
  PIN_HALO_RADIUS,
  PIN_HOLLOW_FILL,
  PIN_OUTER_RADIUS,
  PIN_RING_HALO,
  PIN_RING_OUTER,
  PIN_SHADOW_BLUR_PX,
  PIN_SHADOW_COLOR,
  PIN_SHADOW_OFFSET_Y_PX,
} from '../../src/viewport/pinTokens.js';
import type { LoadedRaster, RasterMapRef } from '../../src/viewport/RasterSource.js';
import { generateF2 } from '../fixtures/generateF2.js';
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

interface DrawnOp {
  readonly kind: 'fill' | 'stroke';
  readonly sequence: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly fillStyle: string;
  readonly strokeStyle: string;
  readonly lineWidth: number;
  readonly shadowColor: string;
  readonly shadowBlur: number;
  readonly shadowOffsetX: number;
  readonly shadowOffsetY: number;
}

/** Canvas state spy: records every fill/stroke pass with the state in force. */
function createCanvasMock() {
  let fillStyle = '';
  let strokeStyle = '';
  let lineWidth = 1;
  let shadowColor = 'rgba(0, 0, 0, 0)';
  let shadowBlur = 0;
  let shadowOffsetX = 0;
  let shadowOffsetY = 0;
  let current: { x: number; y: number; radius: number } | null = null;
  let sequence = 0;
  const ops: DrawnOp[] = [];
  const record = (kind: DrawnOp['kind']): void => {
    const path = current ?? { x: Number.NaN, y: Number.NaN, radius: Number.NaN };
    ops.push({
      kind,
      sequence: sequence++,
      x: path.x,
      y: path.y,
      radius: path.radius,
      fillStyle,
      strokeStyle,
      lineWidth,
      shadowColor,
      shadowBlur,
      shadowOffsetX,
      shadowOffsetY,
    });
  };
  const context = {
    clearRect: vi.fn(),
    setTransform: vi.fn(),
    beginPath: vi.fn(() => {
      current = null;
    }),
    arc: vi.fn<(x: number, y: number, radius: number, start: number, end: number) => void>()
      .mockImplementation((x: number, y: number, radius: number) => {
        current = { x, y, radius };
      }),
    fill: vi.fn(() => {
      record('fill');
    }),
    stroke: vi.fn(() => {
      record('stroke');
    }),
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(value: string) {
      fillStyle = value;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(value: string) {
      strokeStyle = value;
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(value: number) {
      lineWidth = value;
    },
    get shadowColor() {
      return shadowColor;
    },
    set shadowColor(value: string) {
      shadowColor = value;
    },
    get shadowBlur() {
      return shadowBlur;
    },
    set shadowBlur(value: number) {
      shadowBlur = value;
    },
    get shadowOffsetX() {
      return shadowOffsetX;
    },
    set shadowOffsetX(value: number) {
      shadowOffsetX = value;
    },
    get shadowOffsetY() {
      return shadowOffsetY;
    },
    set shadowOffsetY(value: number) {
      shadowOffsetY = value;
    },
  };
  return { context, ops };
}

function setup(mapRef: RasterMapRef = MAP, width = 800, height = 600) {
  const { context, ops } = createCanvasMock();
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
  return { context, ops, container, surface };
}

const coreFills = (ops: readonly DrawnOp[]): DrawnOp[] =>
  ops.filter((op) => op.kind === 'fill');

const glyphStrokes = (ops: readonly DrawnOp[]): DrawnOp[] =>
  ops.filter((op) => op.kind === 'stroke' && op.radius !== FOCUS_RING_RADIUS);

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('canvas Pin layer', () => {
  it('draws active Map Pins at their mapped screen positions on one canvas', () => {
    const { surface, container, ops } = setup();
    surface.setMarkers(MAP.id, [marker('center', 400, 300), marker('corner', 0, 0)]);

    expect(container.querySelectorAll('canvas')).toHaveLength(1);
    expect(container.querySelector('canvas')?.getAttribute('aria-hidden')).toBe('true');
    expect(coreFills(ops).map((op) => [op.x, op.y])).toEqual([[400, 300], [0, 0]]);
    surface.destroy();
  });

  it('windows by padded viewport, including glyphs that cross the edge', () => {
    const { surface, ops } = setup();
    surface.setMarkers(MAP.id, [
      marker('inside', 400, 300),
      marker('edge', -78, 300),
      marker('outside', -80, 300),
      marker('other-map', 400, 300, 'map-b'),
    ]);
    expect(coreFills(ops).map((op) => op.x)).toEqual([400, -78]);
    surface.destroy();
  });

  it('draws all 550 F2 Pins when the entire Map is visible', () => {
    const fixture = generateF2();
    const f2Map = fixture.maps[0];
    if (f2Map === undefined) throw new Error('F2 Map missing');
    const map = { ...f2Map, initialView: { ...f2Map.initialView, zoom: 1 } };
    const { surface, ops, container } = setup(map, 8000, 6000);
    surface.setMarkers(map.id, fixture.markers);
    expect(coreFills(ops)).toHaveLength(550);
    expect(container.querySelectorAll('canvas')).toHaveLength(1);
    surface.destroy();
  });

  it('redraws new visible Pins as the Map pans and clears on removal', () => {
    const { surface, ops, context, container } = setup();
    surface.setMarkers(MAP.id, [marker('first', 400, 300), marker('later', 1200, 300)]);
    expect(coreFills(ops)).toHaveLength(1);
    context.arc.mockClear();
    surface.leaflet.panBy([800, 0], { animate: false });
    expect(context.arc.mock.calls.some((call) => call[0] === 400 && call[1] === 300)).toBe(true);
    context.arc.mockClear();
    ops.length = 0;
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
    const { surface, context, ops } = setup();
    surface.setMarkers(MAP.id, [marker('pin', 500, 200)]);
    context.arc.mockClear();
    surface.leaflet.setZoom(-1, { animate: false });
    expect(context.arc.mock.lastCall?.slice(0, 2)).toEqual([450, 250]);
    context.arc.mockClear();
    ops.length = 0;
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
    expect(context.arc).toHaveBeenCalledTimes(3);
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

describe('frozen Pin renderer (pp-00020)', () => {
  it('PR5 paints the frozen double ring: 2 px dark outer ring, 2 px light halo outside it, shadow on the halo', () => {
    const { surface, ops, context } = setup();
    surface.setMarkers(MAP.id, [filledMarker('pin', 400, 300, 'location', true)]);

    const [fill] = coreFills(ops);
    const [halo, outer] = glyphStrokes(ops);
    expect(halo).toMatchObject({
      x: 400, y: 300, radius: PIN_HALO_RADIUS, strokeStyle: PIN_RING_HALO, lineWidth: 2,
      shadowColor: PIN_SHADOW_COLOR, shadowBlur: PIN_SHADOW_BLUR_PX,
      shadowOffsetX: 0, shadowOffsetY: PIN_SHADOW_OFFSET_Y_PX,
    });
    // Shadow is painted with the halo only, underneath the outer ring and core.
    expect(outer).toMatchObject({
      x: 400, y: 300, radius: PIN_OUTER_RADIUS, strokeStyle: PIN_RING_OUTER, lineWidth: 2,
      shadowBlur: 0,
    });
    expect(fill).toMatchObject({
      x: 400, y: 300, radius: PIN_CORE_RADIUS, fillStyle: PIN_CATEGORY_FILL.location,
      shadowBlur: 0,
    });
    expect(halo?.sequence).toBeLessThan(outer?.sequence ?? -1);
    expect(outer?.sequence).toBeLessThan(fill?.sequence ?? -1);
    // Shadow state does not leak into the next Pin or the focus ring.
    expect(context.shadowBlur).toBe(0);
    surface.destroy();
  });

  it('PR6 fills visible Pins by category and tint-hollows hidden or unset Pins', () => {
    const { surface, ops } = setup();
    surface.setMarkers(MAP.id, [
      filledMarker('loc', 100, 300, 'location', true),
      filledMarker('npc', 140, 300, 'npc', true),
      filledMarker('quest', 180, 300, 'quest', true),
      filledMarker('note', 220, 300, 'note', true),
      filledMarker('hidden', 260, 300, 'quest', false),
      { ...marker('unset', 300, 300), category: 'note' },
    ]);

    expect(coreFills(ops).map((op) => [op.x, op.fillStyle])).toEqual([
      [100, PIN_CATEGORY_FILL.location],
      [140, PIN_CATEGORY_FILL.npc],
      [180, PIN_CATEGORY_FILL.quest],
      [220, PIN_CATEGORY_FILL.note],
      [260, PIN_HOLLOW_FILL.quest],
      [300, PIN_HOLLOW_FILL.note],
    ]);
    surface.destroy();
  });

  it('PR7 paints the same frozen ring recipe and focus ring on every contrast swatch, with a ring separating on each', () => {
    const recipes = CONTRAST_SWATCHES.map((swatch) => {
      const { surface, ops } = setup();
      surface.setMarkers(MAP.id, [filledMarker('pin', 400, 300, 'npc', true)]);
      const firstDraw = ops.map((op) => ({
        kind: op.kind, radius: op.radius, fillStyle: op.fillStyle, strokeStyle: op.strokeStyle,
        lineWidth: op.lineWidth,
      }));
      ops.length = 0;
      surface.focusPin('pin');
      const glyphFill = coreFills(ops).find((op) => op.radius === PIN_CORE_RADIUS);
      const glyphRings = glyphStrokes(ops);
      const focusRings = ops.filter(
        (op) => op.kind === 'stroke' && op.radius === FOCUS_RING_RADIUS,
      );
      expect(glyphFill?.fillStyle).toBe(PIN_CATEGORY_FILL.npc);
      expect(focusRings.map((op) => op.strokeStyle)).toEqual([FOCUS_RING_CASING, FOCUS_RING_COLOR]);
      // Focus is a separate two-tone ring, never a hollow core on a visible Pin.
      expect(coreFills(ops).some((op) => op.fillStyle === PIN_HOLLOW_FILL.npc)).toBe(false);
      // The frozen double ring separates from the swatch: one ring is always high-contrast.
      const [halo, outer] = glyphRings;
      expect(outer?.strokeStyle).toBe(PIN_RING_OUTER);
      expect(halo?.strokeStyle).toBe(PIN_RING_HALO);
      expect(
        Math.max(
          contrastRatio(PIN_RING_OUTER, swatch),
          contrastRatio(PIN_RING_HALO, swatch),
        ),
        swatch,
      ).toBeGreaterThanOrEqual(4.5);
      surface.destroy();
      return firstDraw;
    });
    expect(recipes[1]).toEqual(recipes[0]);
    expect(recipes[2]).toEqual(recipes[0]);
  });

  it('PR8 reports the hovered Pin at its mapped position and suppresses hover during drag or map movement', () => {
    const { surface, container } = setup();
    surface.setMarkers(MAP.id, [marker('pin', 400, 300), marker('other', 700, 500)]);
    const events: Array<{ id: string; at: { x: number; y: number } } | null> = [];
    const unsubscribe = surface.onPinHover((hover) => {
      events.push(hover === null ? null : { id: hover.pin.id, at: hover.at });
    });
    const move = (x: number, y: number): void => {
      container.dispatchEvent(new MouseEvent('mousemove', {
        clientX: x, clientY: y, bubbles: true,
      }));
    };

    move(402, 301);
    expect(events).toEqual([{ id: 'pin', at: { x: 400, y: 300 } }]);
    move(403, 302); // same Pin: no duplicate notification
    expect(events).toHaveLength(1);
    move(10, 10);
    expect(events).toEqual([{ id: 'pin', at: { x: 400, y: 300 } }, null]);

    move(400, 300);
    container.dispatchEvent(new MouseEvent('mousedown', {
      clientX: 400, clientY: 300, buttons: 1, bubbles: true, cancelable: true,
    }));
    expect(events.at(-1)).toBeNull();
    const afterPress = events.length;
    move(400, 300);
    expect(events).toHaveLength(afterPress); // no hover while dragging
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: 400, clientY: 300 }));
    move(400, 300);
    expect(events.at(-1)).toEqual({ id: 'pin', at: { x: 400, y: 300 } });

    surface.leaflet.fire('movestart');
    expect(events.at(-1)).toBeNull();
    const afterMoveStart = events.length;
    move(400, 300);
    expect(events).toHaveLength(afterMoveStart); // no hover while the Map moves
    surface.leaflet.fire('moveend');
    move(400, 300);
    expect(events.at(-1)).toEqual({ id: 'pin', at: { x: 400, y: 300 } });

    container.dispatchEvent(new MouseEvent('mouseleave'));
    expect(events.at(-1)).toBeNull();
    unsubscribe();
    surface.destroy();
  });

  it('PR11 renders GM-only Pins larger with brighter rings and category-tinted hollow cores', () => {
    const { surface, ops } = setup();
    surface.setMarkers(MAP.id, [
      filledMarker('hidden-loc', 100, 300, 'location', false),
      filledMarker('hidden-npc', 200, 300, 'npc', false),
      { ...marker('unset-quest', 300, 300), category: 'quest' },
    ]);

    expect(coreFills(ops).map((op) => [op.x, op.radius, op.fillStyle])).toEqual([
      [100, PIN_GM_ONLY_CORE_RADIUS, PIN_HOLLOW_FILL.location],
      [200, PIN_GM_ONLY_CORE_RADIUS, PIN_HOLLOW_FILL.npc],
      [300, PIN_GM_ONLY_CORE_RADIUS, PIN_HOLLOW_FILL.quest],
    ]);
    expect(glyphStrokes(ops).map((op) => [op.x, op.radius, op.strokeStyle, op.lineWidth])).toEqual([
      [100, PIN_GM_ONLY_HALO_RADIUS, PIN_GM_ONLY_RING_HALO, 2],
      [100, PIN_GM_ONLY_OUTER_RADIUS, PIN_GM_ONLY_RING_OUTER, 2],
      [200, PIN_GM_ONLY_HALO_RADIUS, PIN_GM_ONLY_RING_HALO, 2],
      [200, PIN_GM_ONLY_OUTER_RADIUS, PIN_GM_ONLY_RING_OUTER, 2],
      [300, PIN_GM_ONLY_HALO_RADIUS, PIN_GM_ONLY_RING_HALO, 2],
      [300, PIN_GM_ONLY_OUTER_RADIUS, PIN_GM_ONLY_RING_OUTER, 2],
    ]);
    // The focus ring clears the largest (GM-only) glyph, and picking reaches it.
    expect(PIN_GM_ONLY_GLYPH_RADIUS).toBeLessThan(FOCUS_RING_RADIUS);
    const picks: Array<string | null> = [];
    surface.onPinPick((pin) => picks.push(pin?.id ?? null));
    surface.leaflet.fire('click', { containerPoint: point(114, 300) });
    expect(picks).toEqual(['hidden-loc']);
    surface.destroy();
  });
});
