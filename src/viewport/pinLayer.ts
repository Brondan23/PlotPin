import type { Map as LeafletMap, Point as ContainerPoint } from 'leaflet';
import RBush from 'rbush';
import type { Marker, Point, Uuid } from '../domain/campaign.js';
import {
  containerPointToMapPixel,
  mapPixelToContainerPoint,
  zoomToScale,
} from './coordMapper.js';
import type { RasterMapRef } from './RasterSource.js';

/** Extra screen pixels around the viewport included in each draw query. */
const VIEW_PADDING = 64;
const PIN_RADIUS = 5;
const PIN_STROKE_WIDTH = 2;
const QUERY_PADDING = VIEW_PADDING + PIN_RADIUS + PIN_STROKE_WIDTH / 2;

/** Radius of the focus ring drawn around the cursor or selected Pin. */
export const FOCUS_RING_RADIUS = 10;
const FOCUS_RING_WIDTH = 3;
/** Dark casing first, high-contrast ring on top: visible on any raster tone. */
export const FOCUS_RING_CASING = '#191c23';
export const FOCUS_RING_COLOR = '#f4f1e8';
/** Screen pixels kept clear around a focused Pin when it is panned into view. */
export const FOCUS_MARGIN_PX = 48;
/** Slack beyond the Pin glyph radius within which a click still picks the Pin. */
const PICK_TOLERANCE_PX = 4;

/** One step of the virtual Pin cursor. */
export type PinCursorDirection = 'up' | 'down' | 'left' | 'right';

type PinPickListener = (pin: Marker | null) => void;

/** A Pin as the spatial index stores it: its point as a box, plus reading order. */
type IndexedPin = Marker & {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly order: number;
};

function indexEntry(pin: Marker, order: number): IndexedPin {
  const { x, y } = pin.geometry;
  return { ...pin, minX: x, minY: y, maxX: x, maxY: y, order };
}

function distanceSquared(from: Point, to: Point): number {
  return (from.x - to.x) ** 2 + (from.y - to.y) ** 2;
}

/** How much a sideways offset counts against a candidate, per pixel. */
const LATERAL_OFFSET_WEIGHT = 3;

/**
 * Cost of moving from `from` to `candidate` in `direction`: distance ahead plus
 * weighted lateral offset, so the Pin straight ahead wins over a nearer one far
 * off-axis. null when the candidate does not lie that way.
 */
function directionalCost(
  from: Point,
  candidate: Point,
  direction: PinCursorDirection,
): number | null {
  const dx = candidate.x - from.x;
  const dy = candidate.y - from.y;
  switch (direction) {
    case 'right': return dx <= 0 ? null : dx + LATERAL_OFFSET_WEIGHT * Math.abs(dy);
    case 'left': return dx >= 0 ? null : -dx + LATERAL_OFFSET_WEIGHT * Math.abs(dy);
    case 'down': return dy <= 0 ? null : dy + LATERAL_OFFSET_WEIGHT * Math.abs(dx);
    case 'up': return dy >= 0 ? null : -dy + LATERAL_OFFSET_WEIGHT * Math.abs(dx);
  }
}

/** Canvas overlay owned by the Viewport Seam, independent of React and the store. */
export function createPinLayer(map: LeafletMap) {
  const index = new RBush<IndexedPin>();
  const pickListeners = new Set<PinPickListener>();
  let markerMapId: string | null = null;
  let activeMap: RasterMapRef | null = null;
  let markerCount = 0;
  let canvas: HTMLCanvasElement | null = null;
  /** Ring target. Painted only while it belongs to the active Map's Pin set. */
  let focusedId: Uuid | null = null;

  /** The Map whose Pins are mounted, or null while nothing is on screen. */
  function activePinMap(): RasterMapRef | null {
    return activeMap !== null && activeMap.id === markerMapId && markerCount > 0 ? activeMap : null;
  }

  /** Every Pin in reading order (document order), so ties resolve deterministically. */
  function orderedPins(): IndexedPin[] {
    return activePinMap() === null ? [] : index.all().sort((a, b) => a.order - b.order);
  }

  function redraw(): void {
    const pinMap = activePinMap();
    if (canvas === null) {
      if (pinMap === null) return;
      canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      Object.assign(canvas.style, {
        position: 'absolute', top: '0', left: '0', zIndex: '450', pointerEvents: 'none',
      });
      map.getContainer().appendChild(canvas);
    }
    if (pinMap === null) {
      canvas.style.display = 'none';
      return;
    }
    const { imageHeight } = pinMap;
    canvas.style.display = '';
    const context = canvas.getContext('2d');
    if (context === null) return;
    const size = map.getSize();
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(size.x * ratio);
    const height = Math.round(size.y * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${String(size.x)}px`;
      canvas.style.height = `${String(size.y)}px`;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size.x, size.y);

    const topLeft = containerPointToMapPixel(map, [-QUERY_PADDING, -QUERY_PADDING], imageHeight);
    const bottomRight = containerPointToMapPixel(
      map, [size.x + QUERY_PADDING, size.y + QUERY_PADDING], imageHeight,
    );
    const visible = index.search({
      minX: topLeft.x, minY: topLeft.y, maxX: bottomRight.x, maxY: bottomRight.y,
    });
    context.fillStyle = '#d7a64a';
    context.strokeStyle = '#191c23';
    context.lineWidth = PIN_STROKE_WIDTH;
    visible.sort((a, b) => a.order - b.order);
    let focused: ContainerPoint | null = null;
    for (const entry of visible) {
      const position = mapPixelToContainerPoint(map, entry.minX, entry.minY, imageHeight);
      if (entry.id === focusedId) focused = position;
      context.beginPath();
      context.arc(position.x, position.y, PIN_RADIUS, 0, 2 * Math.PI);
      context.fill();
      context.stroke();
    }
    if (focused === null) return;
    context.beginPath();
    context.arc(focused.x, focused.y, FOCUS_RING_RADIUS, 0, 2 * Math.PI);
    context.lineWidth = FOCUS_RING_WIDTH;
    context.strokeStyle = FOCUS_RING_CASING;
    context.stroke();
    context.strokeStyle = FOCUS_RING_COLOR;
    context.stroke();
  }

  /** Pan just enough that the Pin sits at least FOCUS_MARGIN_PX inside the viewport. */
  function reveal(position: ContainerPoint): void {
    const size = map.getSize();
    const dx = position.x < FOCUS_MARGIN_PX
      ? position.x - FOCUS_MARGIN_PX
      : position.x > size.x - FOCUS_MARGIN_PX ? position.x - (size.x - FOCUS_MARGIN_PX) : 0;
    const dy = position.y < FOCUS_MARGIN_PX
      ? position.y - FOCUS_MARGIN_PX
      : position.y > size.y - FOCUS_MARGIN_PX ? position.y - (size.y - FOCUS_MARGIN_PX) : 0;
    if (dx !== 0 || dy !== 0) map.panBy([dx, dy], { animate: false });
  }

  function pick(containerPoint: ContainerPoint): Marker | null {
    const pinMap = activePinMap();
    if (pinMap === null) return null;
    const clicked = containerPointToMapPixel(map, containerPoint, pinMap.imageHeight);
    // Reach is a screen distance; convert once so it survives every zoom level.
    const reach = (PIN_RADIUS + PICK_TOLERANCE_PX) / zoomToScale(map.getZoom());
    const candidates = index.search({
      minX: clicked.x - reach, minY: clicked.y - reach,
      maxX: clicked.x + reach, maxY: clicked.y + reach,
    });
    // Reading order first, then a strict comparison: an exact tie goes to the
    // earlier Pin in the document, the same rule `step` applies.
    candidates.sort((a, b) => a.order - b.order);
    const reachSquared = reach ** 2;
    let nearest: IndexedPin | null = null;
    for (const candidate of candidates) {
      const distance = distanceSquared(clicked, candidate.geometry);
      const withinReach = distance <= reachSquared;
      const closerThanBest = nearest === null || distance < distanceSquared(clicked, nearest.geometry);
      if (withinReach && closerThanBest) nearest = candidate;
    }
    return nearest;
  }

  /** Where browsing starts: the Pin nearest the middle of what the GM sees. */
  function nearestToViewCentre(): Marker | null {
    const imageHeight = activePinMap()?.imageHeight;
    if (imageHeight === undefined) return null;
    const pins = orderedPins();
    const first = pins[0];
    if (first === undefined) return null;
    const size = map.getSize();
    const centre = containerPointToMapPixel(map, [size.x / 2, size.y / 2], imageHeight);
    return pins.reduce((nearest, entry) =>
      distanceSquared(centre, entry.geometry) < distanceSquared(centre, nearest.geometry)
        ? entry : nearest, first);
  }

  function step(from: Point, direction: PinCursorDirection): Marker | null {
    let best: IndexedPin | null = null;
    let bestCost = Number.POSITIVE_INFINITY;
    for (const entry of orderedPins()) {
      const cost = directionalCost(from, entry.geometry, direction);
      if (cost !== null && cost < bestCost) {
        best = entry;
        bestCost = cost;
      }
    }
    return best;
  }

  function focus(pinId: Uuid | null): void {
    focusedId = pinId;
    const pinMap = activePinMap();
    const entry = pinId === null ? undefined : orderedPins().find((pin) => pin.id === pinId);
    if (entry !== undefined && pinMap !== null) {
      reveal(mapPixelToContainerPoint(map, entry.minX, entry.minY, pinMap.imageHeight));
    }
    redraw();
  }

  const onMapClick = (event: { containerPoint: ContainerPoint }): void => {
    const pin = pick(event.containerPoint);
    for (const listener of pickListeners) listener(pin);
  };
  map.on('click', onMapClick);
  map.on('move zoom resize', redraw);

  return {
    setMarkers(mapId: string | null, markers: readonly Marker[]): void {
      markerMapId = mapId;
      index.clear();
      const entries = markers.filter((marker) => marker.mapId === mapId).map(indexEntry);
      index.load(entries);
      markerCount = entries.length;
      redraw();
    },
    show(nextMap: RasterMapRef): void {
      activeMap = nextMap;
      redraw();
    },
    clear(): void {
      activeMap = null;
      redraw();
    },
    pick,
    step,
    nearestToViewCentre,
    focus,
    onPick(listener: PinPickListener): () => void {
      pickListeners.add(listener);
      return () => pickListeners.delete(listener);
    },
    destroy(): void {
      map.off('move zoom resize', redraw);
      map.off('click', onMapClick);
      canvas?.remove();
      canvas = null;
      index.clear();
      pickListeners.clear();
      activeMap = null;
      focusedId = null;
    },
  };
}
