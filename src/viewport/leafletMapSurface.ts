/**
 * The one Leaflet bridge of the Viewport Seam (ADR-002).
 *
 * React never reconciles inside the frame path: this module owns the Leaflet
 * instance imperatively and exposes three calls — show one raster, clear it, or
 * tear the whole map down. The surface owns layers, not rasters; the caller keeps
 * the `LoadedRaster` handle and releases it when the layer is replaced.
 */
import {
  CRS,
  latLngBounds,
  map as createLeafletMap,
  type Layer,
  type Map,
} from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { LoadedRaster } from './RasterSource.js';

/** Imperative handle the React shell drives instead of re-rendering Leaflet. */
export interface MapSurface {
  /** Mount one raster, replacing whatever was shown before. */
  show(raster: LoadedRaster): void;
  /** Remove the current layer, if any. Safe to repeat. */
  clear(): void;
  /** Remove the layer and the Leaflet instance. The container is left empty. */
  destroy(): void;
}

export function createLeafletMapSurface(container: HTMLElement): MapSurface {
  const leaflet: Map = createLeafletMap(container, {
    crs: CRS.Simple,
    zoomControl: false,
    attributionControl: false,
    minZoom: 0,
    maxZoom: 20,
  });
  let overlay: Layer | null = null;

  function clear(): void {
    if (overlay === null) return;
    overlay.remove();
    overlay = null;
  }

  return {
    show(raster) {
      clear();
      const layer = raster.toTileLayer();
      layer.addTo(leaflet);
      overlay = layer;

      // A hidden or zero-sized container has no meaningful fit; center the raster at
      // zoom 0 instead of computing an infinite zoom. Either call establishes the
      // map's initial view, which is what makes Leaflet mount pending layers.
      const bounds = latLngBounds([[0, 0], [raster.height, raster.width]]);
      const size = leaflet.getSize();
      if (size.x > 0 && size.y > 0) {
        leaflet.fitBounds(bounds, { animate: false });
      } else {
        leaflet.setView(bounds.getCenter(), 0, { animate: false });
      }
    },

    clear,

    destroy() {
      clear();
      leaflet.remove();
    },
  };
}
