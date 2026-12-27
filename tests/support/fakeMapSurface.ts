/**
 * Test double for the Viewport Seam's `MapSurface` (pp-00048, pp-00019).
 *
 * Records every verb the UI bridge calls, so tests assert what the shell asked
 * the seam to do without standing up Leaflet. `nearestPin` and `stepPinCursor`
 * return the next Pin of the configured script in call order, then null.
 *
 * Image points map to screen points one-to-one, and the view centre is fixed at
 * (500, 400), so a test can name the Map point a gesture happened on. The
 * authoring verbs (pp-00019) are spies too: a test fires the listener the UI
 * registered (`spies.onPinDrag.mock.calls[0][0]`) to play the gesture.
 */
import { vi } from 'vitest';
import type { Marker, Point } from '../../src/domain/campaign.js';
import { createCoordMapper } from '../../src/viewport/coordMapper.js';
import type { MapSurface, PinHover } from '../../src/viewport/leafletMapSurface.js';
import type { PinDragCommit } from '../../src/viewport/pinLayer.js';

/** The view centre a fake surface reports, in image pixels. */
export const FAKE_VIEW_CENTRE: Point = { x: 500, y: 400 };

export function fakeMapSurface(cursorScript: readonly Marker[] = []) {
  let step = 0;
  const spies = {
    show: vi.fn(),
    clear: vi.fn(),
    destroy: vi.fn(),
    setMarkers: vi.fn(),
    handleKey: vi.fn<(event: KeyboardEvent) => boolean>(() => false),
    onPinPick: vi.fn<(listener: (pin: Marker | null) => void) => () => void>(() => () => undefined),
    focusPin: vi.fn(),
    nearestPin: vi.fn((): Marker | null => cursorScript[step++] ?? null),
    stepPinCursor: vi.fn((): Marker | null => cursorScript[step++] ?? null),
    onPinDrag: vi.fn<(listener: (commit: PinDragCommit) => void) => () => void>(() => () => undefined),
    onDoubleClick: vi.fn<(listener: (position: Point) => void) => () => void>(() => () => undefined),
    onContextMenu: vi.fn<(listener: (pin: Marker | null, at: Point) => void) => () => void>(() => () => undefined),
    onPinHover: vi.fn<(listener: (hover: PinHover | null) => void) => () => void>(() => () => undefined),
    imagePointToContainer: vi.fn((position: Point): Point => ({ x: position.x, y: position.y })),
    viewCentre: vi.fn((): Point => FAKE_VIEW_CENTRE),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    resetView: vi.fn(),
    onViewSettled: vi.fn<(listener: (scale: number | null) => void) => () => void>(() => () => undefined),
  };
  const surface: MapSurface = {
    ...spies,
    mapper: createCoordMapper(),
    leaflet: null as unknown as MapSurface['leaflet'],
  };
  return { surface, spies, createSurface: () => surface };
}
