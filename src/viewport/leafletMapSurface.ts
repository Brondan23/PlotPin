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
import type { Marker } from '../domain/campaign.js';
import type { LoadedRaster, RasterMapRef } from './RasterSource.js';
import { createPinLayer } from './pinLayer.js';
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

  // The container is the interim focus target for keyboard navigation. #83
  // replaces this with the "Browse pins" focus proxy and a virtual cursor.
  container.tabIndex = 0;
  container.setAttribute('role', 'region');
  container.setAttribute('aria-label', 'Map view');

  let overlay: Layer | null = null;
  let currentMapId: string | null = null;
  const pinLayer = createPinLayer(leaflet);

  function settle(): void {
    if (currentMapId === null) return;
    const center = leaflet.getCenter();
    mapper.settle(currentMapId, [center.lat, center.lng], leaflet.getZoom());
  }

  // setView fires moveend synchronously, so the initial settle happens inside show().
  leaflet.on('moveend', settle);

  const focusContainer = (): void => {
    container.focus({ preventScroll: true });
  };

  const onKeydown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return; // browser/OS chords win
    const key = event.key;
    if (key === '+' || key === '=') {
      event.preventDefault();
      leaflet.zoomIn(KEY_ZOOM_STEP);
      return;
    }
    if (key === '-' || key === '_') {
      event.preventDefault();
      leaflet.zoomOut(KEY_ZOOM_STEP);
      return;
    }
    if (!event.shiftKey) return; // plain arrows are reserved for the Pin cursor (#83)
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
        return;
    }
    event.preventDefault();
    leaflet.panBy(offset, { animate: false });
  };

  container.addEventListener('pointerdown', focusContainer);
  container.addEventListener('keydown', onKeydown);

  function clear(): void {
    pinLayer.clear();
    if (currentMapId !== null) {
      // No settled view exists for a Map whose raster is gone; drop it so #82
      // never reads a phantom. (destroy() clears every map afterwards.)
      mapper.forget(currentMapId);
    }
    if (overlay === null) return;
    overlay.remove();
    overlay = null;
    currentMapId = null;
  }

  return {
    mapper,
    leaflet,

    show(raster, map) {
      clear();
      const layer = raster.toTileLayer();
      layer.addTo(leaflet);
      overlay = layer;
      currentMapId = map.id;

      const center: LatLngExpression = pixelToLatLng(
        map.initialView.x,
        map.initialView.y,
        raster.height,
      );
      const zoom = scaleToZoom(map.initialView.zoom);
      // animate: false keeps the settle synchronous: setView fires moveend,
      // which refreshes the CoordMapper cache (see `moveend` listener).
      leaflet.setView(center, zoom, { animate: false });
      pinLayer.show(map);
    },

    setMarkers(mapId, markers) {
      pinLayer.setMarkers(mapId, markers);
    },
    clear,

    destroy() {
      leaflet.off('moveend', settle);
      container.removeEventListener('pointerdown', focusContainer);
      container.removeEventListener('keydown', onKeydown);
      clear();
      pinLayer.destroy();
      // The Map is gone; cached views are meaningless, drop them.
      mapper.forget();
      leaflet.remove();
    },
  };
}
