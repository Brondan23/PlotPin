import { useEffect, useRef, useState } from 'react';
import type { Marker } from '../../store/index.js';
import type { MapSurface } from '../../viewport/leafletMapSurface.js';
import type { RasterSource, RasterMapRef, LoadedRaster } from '../../viewport/RasterSource.js';

export function useRasterLoading(
  surfaceRef: React.MutableRefObject<MapSurface | null>,
  createSurface: (container: HTMLElement) => MapSurface,
  rasterSource: RasterSource,
  map: RasterMapRef | null,
  basePath: string | null,
  markers: readonly Marker[],
) {
  const [failed, setFailed] = useState(false);
  const markersRef = useRef(markers);
  const mountedMapIdRef = useRef<string | null>(null);

  useEffect(() => {
    markersRef.current = markers;
    if (map !== null && mountedMapIdRef.current === map.id) {
      surfaceRef.current?.setMarkers(map.id, markers);
    }
  }, [map?.id, markers, surfaceRef]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (surface === null) return undefined;

    setFailed(false);
    if (!map || !basePath) return undefined;

    const mapRef: RasterMapRef = {
      id: map.id,
      imagePath: map.imagePath,
      imageWidth: map.imageWidth,
      imageHeight: map.imageHeight,
      initialView: { ...map.initialView },
    };
    let active = true;
    let mounted: LoadedRaster | null = null;

    void rasterSource.load(mapRef, basePath).then(
      (raster) => {
        if (!active) {
          raster.release();
          return;
        }
        mounted = raster;
        surface.show(raster, mapRef);
        mountedMapIdRef.current = mapRef.id;
        surface.setMarkers(mapRef.id, markersRef.current);
      },
      (error: unknown) => {
        if (!active) return;
        console.error('PlotPin could not read the Map image', error);
        setFailed(true);
      },
    );

    return () => {
      active = false;
      mountedMapIdRef.current = null;
      // The surface hook destroys a replaced or unmounted surface before this cleanup.
      if (surfaceRef.current === surface) {
        surface.setMarkers(null, []);
        surface.clear();
      }
      mounted?.release();
    };
  }, [
    map?.id,
    map?.imagePath,
    map?.imageWidth,
    map?.imageHeight,
    map?.initialView.x,
    map?.initialView.y,
    map?.initialView.zoom,
    basePath,
    rasterSource,
    surfaceRef,
    // A changed factory replaces the surface held by the stable ref.
    createSurface,
  ]);

  return { failed };
}