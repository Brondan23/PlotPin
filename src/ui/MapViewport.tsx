/**
 * React bridge to the Viewport Seam (pp-00044).
 *
 * The component owns no raster or coordinate logic: it creates one Leaflet surface,
 * asks the seam for the active Map's raster, and mounts it. Leaflet stays outside
 * React's render path — this component never re-renders per pan or zoom.
 *
 * The raster effect is keyed on the Map's declared fields rather than the Map object's
 * identity, so editing unrelated Campaign state never reloads the image (FR-1: mode
 * switches re-project, never re-load).
 */
import { useRef, type ReactElement } from 'react';
import type { Marker } from '../store/index.js';
import { createLeafletMapSurface, type MapSurface } from '../viewport/leafletMapSurface.js';
import type { RasterMapRef, RasterSource } from '../viewport/RasterSource.js';
import { useLeafletSurface } from './hooks/useLeafletSurface.js';
import { useRasterLoading } from './hooks/useRasterLoading.js';

/** Shown instead of a mounted raster; the detail stays in the console for diagnosis. */
const READ_FAILURE = "This Map's image could not be read from the Campaign folder.";
const NO_MARKERS: readonly Marker[] = [];

export interface MapViewportProps {
  /** Raster seam supplied by the composition root. */
  readonly rasterSource: RasterSource;
  /** The active Map, or null while none is chosen. */
  readonly map: RasterMapRef | null;
  /** Pins belonging to the active Map. */
  readonly markers?: readonly Marker[];
  /** Hydrated Campaign folder; the only source of raster bytes. */
  readonly basePath: string | null;
  /** Guidance for the empty state (e.g. "Choose a Map to begin."). */
  readonly placeholder?: string;
  /** Test port; production uses the Leaflet surface. */
  readonly createSurface?: (container: HTMLElement) => MapSurface;
}

export function MapViewport({
  rasterSource,
  map,
  markers = NO_MARKERS,
  basePath,
  placeholder = 'Choose a Map to begin.',
  createSurface = createLeafletMapSurface,
}: MapViewportProps): ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useLeafletSurface(createSurface, containerRef);

  // Raster loading: mounted once, cleared on unmount, cleared when map changes
  const { failed } = useRasterLoading(surfaceRef, createSurface, rasterSource, map, basePath, markers);

  return (
    <section className="map-surface" aria-label="Map">
      <div ref={containerRef} className="map-surface-canvas" />
      {map === null || failed ? (
        <p className="map-surface-hint" role={failed ? 'status' : undefined}>
          {failed ? READ_FAILURE : placeholder}
        </p>
      ) : null}
    </section>
  );
}