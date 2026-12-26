import { useEffect, useRef, useState } from 'react';
import type { MapSurface } from '../../viewport/leafletMapSurface.js';

/**
 * Creates one Leaflet surface and keeps it for the component lifetime.
 * The caller (MapViewport) owns the container ref; we just bind the surface to it.
 *
 * `surface` mirrors the current ref into React state once on mount (and when a
 * different factory replaces the surface) so children that must subscribe to
 * seam events on mount — like the Map HUD's settled-view readout — can do so
 * after the surface exists. Pan/zoom frames never update this state.
 */
export function useLeafletSurface(
  createSurface: (container: HTMLElement) => MapSurface,
  containerRef: React.RefObject<HTMLDivElement>,
): {
  readonly surfaceRef: React.MutableRefObject<MapSurface | null>;
  readonly surface: MapSurface | null;
} {
  const surfaceRef = useRef<MapSurface | null>(null);
  const [surface, setSurface] = useState<MapSurface | null>(null);

  useEffect(() => {
    if (containerRef.current === null) return undefined;

    const created = createSurface(containerRef.current);
    surfaceRef.current = created;
    setSurface(created);
    return () => {
      created.destroy();
      surfaceRef.current = null;
      setSurface(null);
    };
  }, [createSurface, containerRef]);

  return { surfaceRef, surface };
}
