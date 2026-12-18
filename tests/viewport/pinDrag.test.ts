// @vitest-environment jsdom
vi.hoisted(() => {
  class FakeWebKitCSSMatrix { m11 = 1; }
  (globalThis as { WebKitCSSMatrix?: unknown }).WebKitCSSMatrix = FakeWebKitCSSMatrix;
});
/**
 * Pin dragging, snapping and authoring gestures (pp-00019): cases DR1–DR9
 * (docs/design/viewport-testing.md).
 *
 * The seam owns the gesture: it hit-tests the press, suppresses the map's own
 * drag, previews the Pin on the canvas while it moves and snaps within a fixed
 * screen distance of another Pin. It never touches the document — the UI
 * receives one commit and dispatches it.
 */
import { imageOverlay, point } from 'leaflet';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Marker } from '../../src/domain/campaign.js';
import { createLeafletMapSurface, type MapSurface } from '../../src/viewport/leafletMapSurface.js';
import { PIN_SNAP_SCREEN_PX } from '../../src/viewport/pinLayer.js';
import type { LoadedRaster, RasterMapRef } from '../../src/viewport/RasterSource.js';

const MAP: RasterMapRef = {
  id: 'map-a',
  imagePath: 'maps/a.png',
  imageWidth: 1600,
  imageHeight: 600,
  initialView: { x: 800, y: 300, zoom: 1 }, // 1x: one image pixel is one screen pixel
};

function marker(id: string, x: number, y: number): Marker {
  return {
    id, mapId: MAP.id, name: id, category: 'location', geometry: { type: 'point', x, y },
    visitedAt: null, panelIds: [], journalEntryIds: [], createdAt: '', updatedAt: '',
  };
}

/** Screen position of an image point at the 1x view, from the 400×300 screen centre. */
function screenX(imageX: number): number {
  return 400 + (imageX - 800);
}

const DRAGGED = marker('dragged', 800, 300);
const NEIGHBOUR = marker('neighbour', 834, 300);

function setup(markers: readonly Marker[] = [DRAGGED, NEIGHBOUR]) {
  const context = {
    clearRect: vi.fn(), setTransform: vi.fn(), beginPath: vi.fn(),
    arc: vi.fn<(x: number, y: number, radius: number, start: number, end: number) => void>(),
    fill: vi.fn(), stroke: vi.fn(), fillStyle: '', strokeStyle: '', lineWidth: 0,
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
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
  return { container, surface, context };
}

function press(container: Element, screenPx: number): void {
  container.dispatchEvent(
    new MouseEvent('mousedown', { clientX: screenPx, clientY: 300, buttons: 1, bubbles: true, cancelable: true }),
  );
}

function moveTo(screenPx: number): void {
  document.dispatchEvent(new MouseEvent('mousemove', { clientX: screenPx, clientY: 300, buttons: 1 }));
}

function release(screenPx: number): void {
  document.dispatchEvent(new MouseEvent('mouseup', { clientX: screenPx, clientY: 300 }));
}

function clickAt(surface: MapSurface, screenPx: number, screenY: number): void {
  surface.leaflet.fire('click', { containerPoint: point(screenPx, screenY) });
}

/** Press the dragged Pin, move the pointer and release it at `screenPx`. */
function dragTo(container: Element, screenPx: number): void {
  press(container, screenX(800));
  moveTo(screenX(800) + 20);
  moveTo(screenPx);
  release(screenPx);
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('Pin dragging', () => {
  it('DR1 a release within the snap distance moves the Pin onto the other Pin', () => {
    const { container, surface } = setup();
    const commits: unknown[] = [];
    surface.onPinDrag((commit) => commits.push(commit));

    // The neighbour sits at image 834. Released at 830 the pointer is 4 screen px
    // away: inside the 8 px threshold, so the Pin lands on it.
    dragTo(container, screenX(830));

    expect(commits).toEqual([
      { pinId: DRAGGED.id, to: { x: 834, y: 300 }, snappedTo: NEIGHBOUR.id },
    ]);
    expect(PIN_SNAP_SCREEN_PX).toBe(8);
  });

  it('DR2 the snap threshold is exactly 8 screen px; beyond it the Pin lands where it is released', () => {
    const { container, surface } = setup();
    const commits: unknown[] = [];
    surface.onPinDrag((commit) => commits.push(commit));

    // 826 is exactly 8 screen px from the neighbour (834): the edge still snaps.
    dragTo(container, screenX(826));
    expect(commits).toEqual([{ pinId: DRAGGED.id, to: { x: 834, y: 300 }, snappedTo: NEIGHBOUR.id }]);

    commits.length = 0;
    // 825.5 is 8.5 screen px away: just outside, so the Pin lands where it was released.
    dragTo(container, screenX(825.5));
    expect(commits).toEqual([{ pinId: DRAGGED.id, to: { x: 825.5, y: 300 }, snappedTo: null }]);
  });

  it('DR3 a press that stays put is a click, not a move', () => {
    const { container, surface } = setup();
    const commits: unknown[] = [];
    surface.onPinDrag((commit) => commits.push(commit));

    press(container, screenX(800));
    release(screenX(800));
    press(container, screenX(800));
    moveTo(screenX(802)); // 4 screen px: below the drag threshold
    release(screenX(802));

    expect(commits).toEqual([]);
  });

  it('DR4 the dragged Pin follows the pointer on the canvas and the map does not pan', () => {
    const { container, surface, context } = setup();
    const centreBefore = surface.leaflet.getCenter();
    context.arc.mockClear();

    press(container, screenX(800));
    moveTo(screenX(860));
    const drawn = context.arc.mock.calls.map(([x, y]) => [x, y]);
    expect(drawn).toContainEqual([screenX(860), 300]);
    expect(drawn).not.toContainEqual([screenX(800), 300]); // its original position is vacated
    release(screenX(860));

    expect(surface.leaflet.getCenter()).toEqual(centreBefore);
  });

  it('DR5 a double-click on empty Map reports the image position; on a Pin it reports nothing', () => {
    const { surface } = setup();
    const positions: unknown[] = [];
    surface.onDoubleClick((position) => positions.push(position));

    surface.leaflet.fire('dblclick', { containerPoint: point(screenX(900), 310) });
    surface.leaflet.fire('dblclick', { containerPoint: point(screenX(834), 300) });

    expect(positions).toEqual([{ x: 900, y: 310 }]);
  });

  it('DR6 a right-click reports the Pin under the pointer and where the pointer is', () => {
    const { surface } = setup();
    const menus: unknown[] = [];
    surface.onContextMenu((pin, at) => menus.push([pin?.id ?? null, at]));

    surface.leaflet.fire('contextmenu', { containerPoint: point(screenX(834), 300) });
    surface.leaflet.fire('contextmenu', { containerPoint: point(screenX(900), 300) });

    expect(menus).toEqual([
      [NEIGHBOUR.id, { x: screenX(834), y: 300 }],
      [null, { x: screenX(900), y: 300 }],
    ]);
  });

  it('DR8 the click that ends a drag does not pick or deselect', () => {
    const { container, surface } = setup();
    const picks: unknown[] = [];
    surface.onPinPick((pin) => picks.push(pin));

    dragTo(container, screenX(830));
    clickAt(surface, screenX(830), 300);
    clickAt(surface, screenX(830), 300);

    // The drop's own click is swallowed; the next real click picks again.
    expect(picks).toHaveLength(1);
    expect(picks[0]).toMatchObject({ id: NEIGHBOUR.id });
  });

  it('DR9 a release outside the image lands on the nearest image edge', () => {
    const { container, surface } = setup();
    const commits: { to: { x: number; y: number } }[] = [];
    surface.onPinDrag((commit) => commits.push(commit));

    // Past the right edge (image width 1600 is screen x 1200).
    press(container, screenX(800));
    moveTo(screenX(820));
    release(screenX(1700));
    // Past the bottom edge (image height 600 is screen y 600).
    press(container, screenX(800));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: screenX(820), clientY: 320, buttons: 1 }));
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: screenX(820), clientY: 700 }));
    // Past the top-left corner.
    press(container, screenX(800));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: screenX(770), clientY: 280, buttons: 1 }));
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: -500, clientY: -50 }));

    expect(commits.map((commit) => commit.to)).toEqual([
      { x: 1600, y: 300 },
      { x: 820, y: 600 },
      { x: 0, y: 0 },
    ]);
  });

  it('DR7 an image point maps to its current screen position while a raster is shown', () => {
    const { surface } = setup();

    const at = surface.imagePointToContainer({ x: 804, y: 298 });

    expect(at).toEqual({ x: 404, y: 298 });
  });
});
