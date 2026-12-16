import { useEffect, useRef } from 'react';
import type { MapSurface } from '../../viewport/leafletMapSurface.js';

/** Creates one Leaflet surface and keeps it for the component lifetime.
 *  The caller (MapViewport) owns the container ref; we just bind the surface to it. */
export function useLeafletSurface(
  createSurface: (container: HTMLElement) => MapSurface,
  containerRef: React.RefObject<HTMLDivElement>
) {
  const surfaceRef = useRef<MapSurface | null>(null);

  useEffect(() => {
    if (containerRef.current === null) return undefined;

    const surface = createSurface(containerRef.current);
    surfaceRef.current = surface;
    return () => {
      surface.destroy();
      surfaceRef.current = null;
    };
  }, [createSurface, containerRef]);

  return surfaceRef;
}