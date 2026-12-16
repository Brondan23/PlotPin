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
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { createLeafletMapSurface, type MapSurface } from '../viewport/leafletMapSurface.js';
import type { LoadedRaster, RasterMapRef, RasterSource } from '../viewport/RasterSource.js';

/** Shown instead of a mounted raster; the detail stays in the console for diagnosis. */
const READ_FAILURE = "This Map's image could not be read from the Campaign folder.";

export interface MapViewportProps {
  /** Raster seam supplied by the composition root. */
  readonly rasterSource: RasterSource;
  /** The active Map, or null while none is chosen. */
  readonly map: RasterMapRef | null;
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
  basePath,
  placeholder = 'Choose a Map to begin.',
  createSurface = createLeafletMapSurface,
}: MapViewportProps): ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<MapSurface | null>(null);
  const [failed, setFailed] = useState(false);

  const mapId = map?.id ?? null;
  const imagePath = map?.imagePath ?? null;
  const imageWidth = map?.imageWidth ?? 0;
  const imageHeight = map?.imageHeight ?? 0;

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return undefined;

    const surface = createSurface(container);
    surfaceRef.current = surface;
    return () => {
      surface.destroy();
      surfaceRef.current = null;
    };
  }, [createSurface]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (surface === null) return undefined;

    setFailed(false);
    if (mapId === null || imagePath === null || basePath === null) return undefined;

    const mapRef: RasterMapRef = { id: mapId, imagePath, imageWidth, imageHeight };
    let active = true;
    let mounted: LoadedRaster | null = null;

    void rasterSource.load(mapRef, basePath).then(
      (raster) => {
        if (!active) {
          raster.release();
          return;
        }
        mounted = raster;
        surface.show(raster);
      },
      (error: unknown) => {
        if (!active) return;
        console.error('PlotPin could not read the Map image', error);
        setFailed(true);
      },
    );

    return () => {
      active = false;
      surface.clear();
      if (mounted !== null) {
        mounted.release();
        mounted = null;
      }
    };
  }, [mapId, imagePath, imageWidth, imageHeight, basePath, rasterSource]);

  return (
    <section className="map-surface" aria-label="Map">
      <div ref={containerRef} className="map-surface-canvas" />
      {mapId === null || failed ? (
        <p className="map-surface-hint" role={failed ? 'status' : undefined}>
          {failed ? READ_FAILURE : placeholder}
        </p>
      ) : null}
    </section>
  );
}
