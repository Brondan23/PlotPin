import { useEffect, useRef, useState } from 'react';
import type { MapSurface } from '../../viewport/leafletMapSurface.js';
import type { RasterSource, RasterMapRef, LoadedRaster } from '../../viewport/RasterSource.js';

export function useRasterLoading(
  surfaceRef: React.MutableRefObject<MapSurface | null>,
  rasterSource: RasterSource,
  map: RasterMapRef | null,
  basePath: string | null
) {
  const [failed, setFailed] = useState(false);
  const activeRef = useRef(true);
  const mountedRef = useRef<LoadedRaster | null>(null);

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
    activeRef.current = true;
    mountedRef.current = null;

    void rasterSource.load(mapRef, basePath).then(
      (raster) => {
        if (!activeRef.current) {
          raster.release();
          return;
        }
        mountedRef.current = raster;
        surface.show(raster, mapRef);
      },
      (error: unknown) => {
        if (!activeRef.current) return;
        console.error('PlotPin could not read the Map image', error);
        setFailed(true);
      },
    );

    return () => {
      activeRef.current = false;
      surface.clear();
      if (mountedRef.current !== null) {
        mountedRef.current.release();
        mountedRef.current = null;
      }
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
  ]);

  return { failed };
}