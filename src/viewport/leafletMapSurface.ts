/**
 * The one Leaflet bridge of the Viewport Seam (ADR-002).
 *
 * React never reconciles inside the frame path: this module owns the Leaflet
 * instance imperatively and exposes one call per verb — show one raster, clear
 * it, or tear the whole map down. The surface owns layers, not rasters; the
 * caller keeps the `LoadedRaster` handle and releases it when the layer is replaced.
 *
 * Pan/zoom is wired here, not in React (pp-00045). Drag, wheel/pinch, `+`/`-` and
 * Shift+Arrow all move the Leaflet view; the frame path does not touch the store,
 * the filesystem or React. Built-in Leaflet chrome that would fight the seam —
 * double-click zoom, box zoom, keyboard handling, zoom/fade animations and drag
 * inertia — is disabled; scale clamps to the FR-1 range (0.1x–4x) with fractional
 * zoom levels.
 *
 * Pin selection (pp-00048) also lives behind this seam: a click is hit-tested on
 * the canvas Pin layer, arrow keys step a virtual cursor over image pixels, and
 * the focus ring is painted on the same canvas. The surface never decides which
 * Pin is selected; the UI's "Browse pins" focus proxy tells it what to ring.
 *
 * Pin authoring (pp-00019) is reported the same way: a drag of a Pin (snapped
 * within 8 screen px of another), a double-click on empty Map, and a
 * right-click. The surface never changes the document; the UI dispatches.
 *
 * `moveend` refreshes the CoordMapper cache; per-frame events never do.
 */
import {
  CRS,
  map as createLeafletMap,
  type Layer,
  type LatLngExpression,
  type Map,
} from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Marker, Point, Uuid } from '../domain/campaign.js';
import type { LoadedRaster, RasterMapRef } from './RasterSource.js';
import {
  createPinLayer,
  type PinCursorDirection,
  type PinDragCommit,
  type PinHover,
} from './pinLayer.js';
import {
  KEY_PAN_DELTA_PX,
  KEY_ZOOM_STEP,
  MAX_ZOOM,
  MIN_ZOOM,
  createCoordMapper,
  pixelToLatLng,
  scaleToZoom,
  type CoordMapper,
} from './coordMapper.js';

/** Direction of one virtual-cursor step; part of the bridge's vocabulary. */
export type { PinCursorDirection } from './pinLayer.js';
/** The Pin under the pointer and its container position; null when none. */
export type { PinHover } from './pinLayer.js';

/** Imperative handle the React shell drives instead of re-rendering Leaflet. */
export interface MapSurface {
  /**
   * Mount one raster, replacing whatever was shown before, and settle the view
   * at the Map's declared initial view (`initialView`). `initialView.zoom` is a
   * scale multiplier (1 = 100%), converted to Leaflet's zoom level.
   */
  show(raster: LoadedRaster, map: RasterMapRef): void;
  /** Replace the active Map's Pin set without reloading the raster. */
  setMarkers(mapId: string | null, markers: readonly Marker[]): void;
  /** Remove the current layer, if any. Safe to repeat. */
  clear(): void;
  /** Remove the layer and the Leaflet instance. The container is left empty. */
  destroy(): void;
  /**
   * The seam's coordinate mapper. Refreshed on `show` and on `moveend` only —
   * never per frame — so overlays can read the settled view cheaply.
   */
  readonly mapper: CoordMapper;
  /**
   * Escape hatch to the Leaflet instance for the seam's own modules and tests
   * (e.g. the canvas Pin layer, pp-00047). `ui/` must not read this.
   */
  readonly leaflet: Map;
  /**
   * The viewport key model (pp-00045): `+`/`-` zoom and Shift+Arrow pan. Returns
   * true when the key was consumed. Plain arrows, Enter and Escape belong to the
   * "Browse pins" focus proxy, which forwards every other key here so one key
   * never means two things depending on where focus sits.
   */
  handleKey(event: KeyboardEvent): boolean;
  /**
   * Report Pin picks (pp-00048). A click on a Pin yields that Pin; a click on
   * empty map yields null. Returns the unsubscribe function.
   */
  onPinPick(listener: (pin: Marker | null) => void): () => void;
  /**
   * Start the virtual Pin cursor: the Pin of the active Map nearest the middle
   * of the view, or null when it has no Pins.
   */
  nearestPin(): Marker | null;
  /**
   * Step the virtual Pin cursor from an image-pixel position to the nearest Pin
   * in `direction`. Returns null when no Pin lies that way (the cursor stays put).
   */
  stepPinCursor(from: Point, direction: PinCursorDirection): Marker | null;
  /** Ring one Pin of the active Map and pan it into view; null removes the ring. */
  focusPin(pinId: Uuid | null): void;

  /** Pin authoring gestures (pp-00019). The seam reports them; the UI decides. */
  /** Report a finished drag of a Pin, already snapped. Returns the unsubscribe function. */
  onPinDrag(listener: (commit: PinDragCommit) => void): () => void;
  /** Report a double-click on empty Map, in image pixels. Returns the unsubscribe function. */
  onDoubleClick(listener: (position: Point) => void): () => void;
  /**
   * Report a right-click: the Pin under the pointer (null on empty Map) and the
   * pointer's container position. Returns the unsubscribe function.
   */
  onContextMenu(listener: (pin: Marker | null, at: Point) => void): () => void;
  /**
   * Report the Pin under the pointer (null when it leaves the Map or a Pin, or
   * while the Map moves or a Pin drag is in progress). Returns the unsubscribe
   * function. Feeds the GM-only hover tooltip without touching React state.
   */
  onPinHover(listener: (hover: PinHover | null) => void): () => void;
  /** Where an image point sits on screen right now; null while no raster is shown. */
  imagePointToContainer(position: Point): Point | null;
  /** The image point at the centre of the view; null while no raster is shown. */
  viewCentre(): Point | null;
  /** Step zoom in by `KEY_ZOOM_STEP`, clamped to FR-1 bounds. */
  zoomIn(): void;
  /** Step zoom out by `KEY_ZOOM_STEP`, clamped to FR-1 bounds. */
  zoomOut(): void;
  /** Restore the shown Map's declared `initialView` (pan and zoom). */
  resetView(): void;
  /**
   * Report the settled scale multiplier (`1` = 100%) on `show` and `moveend`, or
   * `null` on `clear`. Never fires on per-frame `move`, so HUD chrome can update
   * a ref'd DOM readout without entering the frame path.
   */
  onViewSettled(listener: (scale: number | null) => void): () => void;
}

/** Test seam for replacing the CoordMapper with a spy. */
export interface LeafletMapSurfaceOptions {
  readonly createMapper?: () => CoordMapper;
}

export function createLeafletMapSurface(
  container: HTMLElement,
  options: LeafletMapSurfaceOptions = {},
): MapSurface {
  const mapper = (options.createMapper ?? createCoordMapper)();
  const leaflet: Map = createLeafletMap(container, {
    crs: CRS.Simple,
    zoomControl: false,
    attributionControl: false,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    zoomSnap: 0, // fractional zoom; clamping still applies via minZoom/maxZoom
    zoomDelta: KEY_ZOOM_STEP,
    keyboard: false, // handled below; Shift+Arrow is not in Leaflet's table
    doubleClickZoom: false,
    boxZoom: false,
    zoomAnimation: false,
    fadeAnimation: false,
    markerZoomAnimation: false,
    inertia: false, // settle deterministically on release
  });

  // The Leaflet container is not a keyboard stop. The UI's "Browse pins" focus
  // proxy is the single entry to `handleKey`, and a click on the Map hands focus
  // to that proxy (usePinCursor), so keys never reach a bare container.
  let overlay: Layer | null = null;
  let currentMapId: string | null = null;
  let currentMapRef: { readonly map: RasterMapRef; readonly rasterHeight: number } | null = null;
  const settledListeners = new Set<(scale: number | null) => void>();
  const pinLayer = createPinLayer(leaflet);

  function notifySettled(scale: number | null): void {
    for (const listener of settledListeners) {
      listener(scale);
    }
  }

  function settle(): void {
    if (currentMapId === null) return;
    const center = leaflet.getCenter();
    const settled = mapper.settle(currentMapId, [center.lat, center.lng], leaflet.getZoom());
    notifySettled(settled.scale);
  }

  // setView fires moveend synchronously, so the initial settle happens inside show().
  leaflet.on('moveend', settle);

  // Guards `handleKey` after destroy(): the seam's caller may still hold the handle.
  let destroyed = false;
  const handleKey = (event: KeyboardEvent): boolean => {
    if (destroyed) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false; // browser/OS chords win
    const key = event.key;
    if (key === '+' || key === '=') {
      event.preventDefault();
      leaflet.zoomIn(KEY_ZOOM_STEP);
      return true;
    }
    if (key === '-' || key === '_') {
      event.preventDefault();
      leaflet.zoomOut(KEY_ZOOM_STEP);
      return true;
    }
    if (!event.shiftKey) return false; // plain arrows are reserved for the Pin cursor
    const delta = KEY_PAN_DELTA_PX;
    let offset: [number, number] | null = null;
    switch (key) {
      case 'ArrowUp':
        offset = [0, -delta];
        break;
      case 'ArrowDown':
        offset = [0, delta];
        break;
      case 'ArrowLeft':
        offset = [-delta, 0];
        break;
      case 'ArrowRight':
        offset = [delta, 0];
        break;
      default:
        return false;
    }
    event.preventDefault();
    leaflet.panBy(offset, { animate: false });
    return true;
  };

  function clear(): void {
    pinLayer.clear();
    const hadMap = currentMapId !== null;
    if (currentMapId !== null) {
      // No settled view exists for a Map whose raster is gone; drop it so #82
      // never reads a phantom. (destroy() clears every map afterwards.)
      mapper.forget(currentMapId);
    }
    currentMapRef = null;
    if (overlay === null) {
      if (hadMap) notifySettled(null);
      return;
    }
    overlay.remove();
    overlay = null;
    currentMapId = null;
    if (hadMap) notifySettled(null);
  }

  function applyInitialView(map: RasterMapRef, rasterHeight: number): void {
    const center: LatLngExpression = pixelToLatLng(
      map.initialView.x,
      map.initialView.y,
      rasterHeight,
    );
    const zoom = scaleToZoom(map.initialView.zoom);
    // animate: false keeps the settle synchronous: setView fires moveend,
    // which refreshes the CoordMapper cache (see `moveend` listener).
    leaflet.setView(center, zoom, { animate: false });
  }

  return {
    mapper,
    leaflet,
    handleKey,

    show(raster, map) {
      clear();
      const layer = raster.toTileLayer();
      layer.addTo(leaflet);
      overlay = layer;
      currentMapId = map.id;
      currentMapRef = { map, rasterHeight: raster.height };

      applyInitialView(map, raster.height);
      pinLayer.show(map);
    },

    setMarkers(mapId, markers) {
      pinLayer.setMarkers(mapId, markers);
    },
    clear,

    onPinPick(listener) {
      return pinLayer.onPick(listener);
    },

    nearestPin() {
      return pinLayer.nearestToViewCentre();
    },

    stepPinCursor(from, direction) {
      return pinLayer.step(from, direction);
    },

    focusPin(pinId) {
      pinLayer.focus(pinId);
    },

    onPinDrag(listener) {
      return pinLayer.onDrag(listener);
    },

    onDoubleClick(listener) {
      return pinLayer.onDoubleClick(listener);
    },

    onContextMenu(listener) {
      return pinLayer.onContextMenu(listener);
    },

    onPinHover(listener) {
      return pinLayer.onHover(listener);
    },

    imagePointToContainer(position) {
      return pinLayer.imagePointToContainer(position);
    },

    viewCentre() {
      return pinLayer.viewCentre();
    },

    zoomIn() {
      if (destroyed || currentMapId === null) return;
      leaflet.zoomIn(KEY_ZOOM_STEP, { animate: false });
    },

    zoomOut() {
      if (destroyed || currentMapId === null) return;
      leaflet.zoomOut(KEY_ZOOM_STEP, { animate: false });
    },

    resetView() {
      if (destroyed || currentMapRef === null) return;
      applyInitialView(currentMapRef.map, currentMapRef.rasterHeight);
    },

    onViewSettled(listener) {
      settledListeners.add(listener);
      return () => {
        settledListeners.delete(listener);
      };
    },

    destroy() {
      destroyed = true;
      leaflet.off('moveend', settle);
      clear();
      settledListeners.clear();
      pinLayer.destroy();
      // The Map is gone; cached views are meaningless, drop them.
      mapper.forget();
      leaflet.remove();
    },
  };
}
