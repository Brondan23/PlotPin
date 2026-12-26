import type { Map as LeafletMap, Point as ContainerPoint } from 'leaflet';
import RBush from 'rbush';
import type { Marker, Point, Uuid } from '../domain/campaign.js';
import {
  containerPointToMapPixel,
  mapPixelToContainerPoint,
  zoomToScale,
} from './coordMapper.js';
import type { RasterMapRef } from './RasterSource.js';
import { PIN_ICON_BOX, tracePinIcon } from './pinIcons.js';
import {
  PIN_GM_ONLY_ICON_SIZE,
  PIN_ICON_FILL,
  PIN_ICON_HIDDEN_STROKE,
  PIN_ICON_INK,
  PIN_SHADOW_NONE,
  pinIconBox,
  pinVisualFor,
  type PinIconBox,
  type PinVisual,
} from './pinTokens.js';

/** Extra screen pixels around the viewport included in each draw query. */
const VIEW_PADDING = 64;
/** The GM-only variant is the largest icon, so bounds and picks clear it. */
const QUERY_PADDING = VIEW_PADDING + PIN_GM_ONLY_ICON_SIZE;

/** Gap between a focused Pin's icon and the rounded focus ring around it. */
export const FOCUS_RING_PADDING = 6;
/** Corner radius of the focus ring; small enough to read as a frame, not a Pin. */
export const FOCUS_RING_CORNER_RADIUS = 8;
const FOCUS_RING_WIDTH = 3;
/** Casing drawn under the ring; wider than any icon casing so tests can tell them apart. */
export const FOCUS_RING_CASING_WIDTH = FOCUS_RING_WIDTH + 3;
/** Dark casing first, parchment ring on top: visible on any raster tone. */
export const FOCUS_RING_CASING = PIN_ICON_INK;
export const FOCUS_RING_COLOR = PIN_ICON_FILL;
/** Screen pixels kept clear around a focused Pin when it is panned into view. */
export const FOCUS_MARGIN_PX = 48;
/** Slack beyond a Pin icon's box within which a click still picks it. */
const PICK_TOLERANCE_PX = 4;
/**
 * Screen distance at which a dragged Pin jumps onto another Pin (FR-2: 8 px).
 * A constant, not an option: the frozen interaction must not drift per caller.
 */
export const PIN_SNAP_SCREEN_PX = 8;
/** Screen movement before a press on a Pin counts as a drag rather than a click. */
const DRAG_THRESHOLD_PX = 3;

/** One step of the virtual Pin cursor. */
export type PinCursorDirection = 'up' | 'down' | 'left' | 'right';

/** A finished drag of one Pin, in image pixels; `snappedTo` names the Pin it landed on. */
export interface PinDragCommit {
  readonly pinId: Uuid;
  readonly to: Point;
  readonly snappedTo: Uuid | null;
}

/** A Pin under the pointer and where its glyph sits in container pixels. */
export interface PinHover {
  readonly pin: Marker;
  readonly at: Point;
}

type PinPickListener = (pin: Marker | null) => void;
type PinDragListener = (commit: PinDragCommit) => void;
type PointListener = (position: Point) => void;
type PinMenuListener = (pin: Marker | null, at: ContainerPoint) => void;
type PinHoverListener = (hover: PinHover | null) => void;

/** A press on a Pin that may turn into a drag. */
interface PinDrag {
  readonly pin: Marker;
  readonly pinId: Uuid;
  /** Where the press landed. */
  readonly origin: ContainerPoint;
  /** The pointer's latest position. */
  pointer: ContainerPoint;
  /** True once the pointer moved past `DRAG_THRESHOLD_PX`. */
  moved: boolean;
}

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

/** Keep a dropped Pin on the image: an off-raster release lands on the nearest edge. */
function clampToImage(position: Point, pinMap: RasterMapRef): Point {
  return {
    x: Math.min(Math.max(position.x, 0), pinMap.imageWidth),
    y: Math.min(Math.max(position.y, 0), pinMap.imageHeight),
  };
}

/**
 * One Pin icon at a screen position: an ink casing (with shadow) under the
 * icon, then the icon itself — filled for player-visible Pins, outlined for
 * GM-only ones.
 */
function drawPin(context: CanvasRenderingContext2D, position: ContainerPoint, visual: PinVisual): void {
  const box = pinIconBox(position, visual);
  const scale = visual.size / PIN_ICON_BOX;
  context.lineJoin = 'round';
  context.lineCap = 'round';

  // Casing first so its drop shadow lies under the whole icon, never over it.
  context.shadowColor = visual.shadowColor;
  context.shadowBlur = visual.shadowBlurPx;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = visual.shadowOffsetYPx;
  // One trace: the path survives `stroke()`, so casing, fill and icon line all
  // paint the same outline without re-walking the geometry.
  tracePinIcon(context, visual.icon, scale, box.left, box.top);
  context.lineWidth = visual.casingWidth;
  context.strokeStyle = PIN_ICON_INK;
  context.stroke();
  context.shadowColor = PIN_SHADOW_NONE;
  context.shadowBlur = 0;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = 0;

  if (visual.filled) {
    context.fillStyle = PIN_ICON_FILL;
    context.fill();
  }
  context.lineWidth = visual.strokeWidth;
  context.strokeStyle = visual.filled ? PIN_ICON_INK : PIN_ICON_HIDDEN_STROKE;
  context.stroke();
}

/** Rounded rectangle path used by the focus ring; no round Pin form is implied. */
function traceRoundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  context.beginPath();
  context.moveTo(x + radius, y);
  context.lineTo(x + width - radius, y);
  context.arc(x + width - radius, y + radius, radius, -Math.PI / 2, 0);
  context.lineTo(x + width, y + height - radius);
  context.arc(x + width - radius, y + height - radius, radius, 0, Math.PI / 2);
  context.lineTo(x + radius, y + height);
  context.arc(x + radius, y + height - radius, radius, Math.PI / 2, Math.PI);
  context.lineTo(x, y + radius);
  context.arc(x + radius, y + radius, radius, Math.PI, 1.5 * Math.PI);
  context.closePath();
}

/** Two-tone rounded ring around one focused Pin's icon box. */
function drawFocusRing(context: CanvasRenderingContext2D, box: PinIconBox): void {
  const x = box.left - FOCUS_RING_PADDING;
  const y = box.top - FOCUS_RING_PADDING;
  const width = box.width + FOCUS_RING_PADDING * 2;
  const height = box.height + FOCUS_RING_PADDING * 2;
  const radius = Math.min(FOCUS_RING_CORNER_RADIUS, width / 2, height / 2);
  context.lineJoin = 'round';
  traceRoundedRect(context, x, y, width, height, radius);
  context.lineWidth = FOCUS_RING_CASING_WIDTH;
  context.strokeStyle = FOCUS_RING_CASING;
  context.stroke();
  context.lineWidth = FOCUS_RING_WIDTH;
  context.strokeStyle = FOCUS_RING_COLOR;
  context.stroke();
}

/** True when a container point lands on a Pin's icon box, plus pick tolerance. */
function withinIconBox(point: ContainerPoint, box: PinIconBox): boolean {
  return (
    point.x >= box.left - PICK_TOLERANCE_PX
    && point.x <= box.left + box.width + PICK_TOLERANCE_PX
    && point.y >= box.top - PICK_TOLERANCE_PX
    && point.y <= box.top + box.height + PICK_TOLERANCE_PX
  );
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
  const dragListeners = new Set<PinDragListener>();
  const doubleClickListeners = new Set<PointListener>();
  const menuListeners = new Set<PinMenuListener>();
  const hoverListeners = new Set<PinHoverListener>();
  let markerMapId: string | null = null;
  let activeMap: RasterMapRef | null = null;
  let markerCount = 0;
  let canvas: HTMLCanvasElement | null = null;
  /** Ring target. Painted only while it belongs to the active Map's Pin set. */
  let focusedId: Uuid | null = null;
  /** The press in progress, from mousedown on a Pin until the pointer is released. */
  let drag: PinDrag | null = null;
  /** A drop ends with a click on the Map; that click must not pick or deselect. */
  let swallowNextClick = false;
  /** The Pin under the pointer; reported only when it changes. */
  let hovered: PinHover | null = null;
  /** True between `movestart` and `moveend`, when hover must stay quiet. */
  let mapMoving = false;

  function reportHover(next: PinHover | null): void {
    if (next === null && hovered === null) return;
    if (next !== null && hovered?.pin.id === next.pin.id) return;
    hovered = next;
    for (const listener of hoverListeners) listener(next);
  }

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
    visible.sort((a, b) => a.order - b.order);
    const draggedId = drag?.moved === true ? drag.pinId : null;
    let focusedEntry: IndexedPin | null = null;
    for (const entry of visible) {
      const position = mapPixelToContainerPoint(map, entry.minX, entry.minY, imageHeight);
      if (entry.id === focusedId) focusedEntry = entry;
      // A Pin being dragged is drawn at the pointer, once, below.
      if (entry.id === draggedId) continue;
      drawPin(context, position, pinVisualFor(entry));
    }
    if (draggedId !== null && drag !== null) {
      const snapped = snapTarget(draggedId, drag.pointer);
      const position = snapped === null
        ? drag.pointer
        : mapPixelToContainerPoint(map, snapped.geometry.x, snapped.geometry.y, imageHeight);
      drawPin(context, position, pinVisualFor(drag.pin));
    }
    if (focusedEntry === null) return;
    const focusedPosition = mapPixelToContainerPoint(
      map, focusedEntry.minX, focusedEntry.minY, imageHeight,
    );
    drawFocusRing(context, pinIconBox(focusedPosition, pinVisualFor(focusedEntry)));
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
    const reach = (PIN_GM_ONLY_ICON_SIZE + PICK_TOLERANCE_PX) / zoomToScale(map.getZoom());
    const candidates = index.search({
      minX: clicked.x - reach, minY: clicked.y - reach,
      maxX: clicked.x + reach, maxY: clicked.y + reach,
    });
    // Reading order first, then a strict comparison: an exact tie goes to the
    // earlier Pin in the document, the same rule `step` applies.
    candidates.sort((a, b) => a.order - b.order);
    let nearest: IndexedPin | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      const position = mapPixelToContainerPoint(
        map, candidate.minX, candidate.minY, pinMap.imageHeight,
      );
      const box = pinIconBox(position, pinVisualFor(candidate));
      if (!withinIconBox(containerPoint, box)) continue;
      const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      const distance = distanceSquared(containerPoint, centre);
      if (distance < nearestDistance) {
        nearest = candidate;
        nearestDistance = distance;
      }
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

  /** The Pin a dragged Pin snaps to: the nearest one within `PIN_SNAP_SCREEN_PX`, if any. */
  function snapTarget(draggedId: Uuid, at: ContainerPoint): Marker | null {
    const pinMap = activePinMap();
    if (pinMap === null) return null;
    const { imageHeight } = pinMap;
    const scale = zoomToScale(map.getZoom());
    // Reach is a screen distance; convert once so it survives every zoom level.
    const reach = PIN_SNAP_SCREEN_PX / scale;
    const centre = containerPointToMapPixel(map, at, imageHeight);
    const candidates = index.search({
      minX: centre.x - reach, minY: centre.y - reach,
      maxX: centre.x + reach, maxY: centre.y + reach,
    });
    const reachSquared = PIN_SNAP_SCREEN_PX ** 2;
    let nearest: Marker | null = null;
    for (const candidate of candidates) {
      if (candidate.id === draggedId) continue;
      const position = mapPixelToContainerPoint(map, candidate.geometry.x, candidate.geometry.y, imageHeight);
      if (distanceSquared(position, at) > reachSquared) continue;
      if (nearest === null || distanceSquared(position, at) < distanceSquared(
        mapPixelToContainerPoint(map, nearest.geometry.x, nearest.geometry.y, imageHeight), at)) {
        nearest = candidate;
      }
    }
    return nearest;
  }

  const onMapClick = (event: { containerPoint: ContainerPoint }): void => {
    if (swallowNextClick) {
      swallowNextClick = false;
      return;
    }
    const pin = pick(event.containerPoint);
    for (const listener of pickListeners) listener(pin);
  };
  map.on('click', onMapClick);
  map.on('move zoom resize', redraw);

  const container = map.getContainer();
  const doc = container.ownerDocument;

  const onMoveStart = (): void => {
    mapMoving = true;
    reportHover(null);
  };
  const onMoveEnd = (): void => {
    mapMoving = false;
  };
  map.on('movestart', onMoveStart);
  map.on('moveend', onMoveEnd);

  const onMouseMove = (event: MouseEvent): void => {
    if (drag !== null || mapMoving) return;
    const pinMap = activePinMap();
    if (pinMap === null) {
      reportHover(null);
      return;
    }
    const pin = pick(map.mouseEventToContainerPoint(event));
    if (pin === null) {
      reportHover(null);
      return;
    }
    const position = mapPixelToContainerPoint(map, pin.geometry.x, pin.geometry.y, pinMap.imageHeight);
    const box = pinIconBox(position, pinVisualFor(pin));
    reportHover({ pin, at: { x: box.left + box.width / 2, y: box.top } });
  };
  const onMouseLeave = (): void => {
    reportHover(null);
  };
  container.addEventListener('mousemove', onMouseMove);
  container.addEventListener('mouseleave', onMouseLeave);

  /** A press on a Pin claims the gesture: Leaflet must not pan the Map instead. */
  const onPointerDown = (event: MouseEvent): void => {
    swallowNextClick = false;
    if (event.button !== 0) return;
    const at = map.mouseEventToContainerPoint(event);
    const pin = pick(at);
    if (pin === null) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    reportHover(null);
    drag = { pin, pinId: pin.id, origin: at, pointer: at, moved: false };
    doc.addEventListener('mousemove', onPointerMove);
    doc.addEventListener('mouseup', onPointerUp);
  };

  const onPointerMove = (event: MouseEvent): void => {
    if (drag === null) return;
    const pointer = map.mouseEventToContainerPoint(event);
    if (!drag.moved && distanceSquared(pointer, drag.origin) < DRAG_THRESHOLD_PX ** 2) return;
    drag.pointer = pointer;
    drag.moved = true;
    redraw();
  };

  const onPointerUp = (event: MouseEvent): void => {
    const finished = drag;
    if (finished === null) return;
    const pointer = map.mouseEventToContainerPoint(event);
    endDrag();
    redraw();
    // A press that never moved is a click; selection handles it.
    if (!finished.moved) return;
    swallowNextClick = true;
    const pinMap = activePinMap();
    if (pinMap === null) return;
    const snapped = snapTarget(finished.pinId, pointer);
    const to: Point = snapped === null
      ? clampToImage(containerPointToMapPixel(map, pointer, pinMap.imageHeight), pinMap)
      : { x: snapped.geometry.x, y: snapped.geometry.y };
    for (const listener of dragListeners) {
      listener({ pinId: finished.pinId, to, snappedTo: snapped?.id ?? null });
    }
  };

  /** Stop tracking the pointer; the drag, if any, is over. Callers redraw if needed. */
  function endDrag(): void {
    doc.removeEventListener('mousemove', onPointerMove);
    doc.removeEventListener('mouseup', onPointerUp);
    drag = null;
  }

  /** Create a Pin where the GM double-clicks on empty Map. */
  const onDoubleClick = (event: { containerPoint: ContainerPoint }): void => {
    const imageHeight = activeMap?.imageHeight;
    if (imageHeight === undefined || pick(event.containerPoint) !== null) return;
    const position = containerPointToMapPixel(map, event.containerPoint, imageHeight);
    for (const listener of doubleClickListeners) listener(position);
  };
  /** Open a Pin's menu where the GM right-clicks it; empty Map reports null. */
  const onContextMenu = (event: { containerPoint: ContainerPoint }): void => {
    for (const listener of menuListeners) listener(pick(event.containerPoint), event.containerPoint);
  };
  map.on('dblclick', onDoubleClick);
  map.on('contextmenu', onContextMenu);
  container.addEventListener('mousedown', onPointerDown, { capture: true });

  return {
    setMarkers(mapId: string | null, markers: readonly Marker[]): void {
      markerMapId = mapId;
      index.clear();
      const entries = markers.filter((marker) => marker.mapId === mapId).map(indexEntry);
      index.load(entries);
      markerCount = entries.length;
      reportHover(null);
      redraw();
    },
    show(nextMap: RasterMapRef): void {
      activeMap = nextMap;
      redraw();
    },
    clear(): void {
      activeMap = null;
      endDrag();
      reportHover(null);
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
    onHover(listener: PinHoverListener): () => void {
      hoverListeners.add(listener);
      return () => hoverListeners.delete(listener);
    },
    onDrag(listener: PinDragListener): () => void {
      dragListeners.add(listener);
      return () => dragListeners.delete(listener);
    },
    onDoubleClick(listener: PointListener): () => void {
      doubleClickListeners.add(listener);
      return () => doubleClickListeners.delete(listener);
    },
    onContextMenu(listener: PinMenuListener): () => void {
      menuListeners.add(listener);
      return () => menuListeners.delete(listener);
    },
    /** Where an image point sits on screen right now; null while no raster is shown. */
    imagePointToContainer(position: Point): ContainerPoint | null {
      const imageHeight = activeMap?.imageHeight;
      if (imageHeight === undefined) return null;
      return mapPixelToContainerPoint(map, position.x, position.y, imageHeight);
    },
    /** The image point at the centre of the view; null while no raster is shown. */
    viewCentre(): Point | null {
      const imageHeight = activeMap?.imageHeight;
      if (imageHeight === undefined) return null;
      const size = map.getSize();
      return containerPointToMapPixel(map, [size.x / 2, size.y / 2], imageHeight);
    },
    destroy(): void {
      endDrag();
      map.off('move zoom resize', redraw);
      map.off('movestart', onMoveStart);
      map.off('moveend', onMoveEnd);
      map.off('click', onMapClick);
      map.off('dblclick', onDoubleClick);
      map.off('contextmenu', onContextMenu);
      container.removeEventListener('mousedown', onPointerDown, { capture: true });
      container.removeEventListener('mousemove', onMouseMove);
      container.removeEventListener('mouseleave', onMouseLeave);
      dragListeners.clear();
      doubleClickListeners.clear();
      menuListeners.clear();
      hoverListeners.clear();
      hovered = null;
      canvas?.remove();
      canvas = null;
      index.clear();
      pickListeners.clear();
      activeMap = null;
      focusedId = null;
    },
  };
}
