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
 *
 * Pin selection (pp-00048) enters the Map through one "Browse pins" focus proxy:
 * arrows move the virtual cursor, Enter selects the Pin under it (nothing happens
 * while the cursor is nowhere), Escape clears and returns focus to the proxy,
 * and a click selects through the same seam. The canvas stays `aria-hidden`;
 * the proxy and the live region carry the meaning.
 */
import { useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import type { Marker, Uuid } from '../store/index.js';
import { createLeafletMapSurface, type MapSurface } from '../viewport/leafletMapSurface.js';
import type { RasterMapRef, RasterSource } from '../viewport/RasterSource.js';
import { useLeafletSurface } from './hooks/useLeafletSurface.js';
import { usePinCursor, cursorDirectionForKey } from './hooks/usePinCursor.js';
import { useRasterLoading } from './hooks/useRasterLoading.js';

/** Shown instead of a mounted raster; the detail stays in the console for diagnosis. */
const READ_FAILURE = "This Map's image could not be read from the Campaign folder.";
const NO_MARKERS: readonly Marker[] = [];
const NO_SELECTION: (pinId: Uuid | null) => void = () => undefined;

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
  /** The selected Pin, rung on the canvas when no Pin is being browsed. */
  readonly selectedPinId?: Uuid | null;
  /** Called with the Pin that a click or Enter selects, or null to clear. */
  readonly onSelectPin?: (pinId: Uuid | null) => void;
  /** Test port; production uses the Leaflet surface. */
  readonly createSurface?: (container: HTMLElement) => MapSurface;
}

export function MapViewport({
  rasterSource,
  map,
  markers = NO_MARKERS,
  basePath,
  placeholder = 'Choose a Map to begin.',
  selectedPinId = null,
  onSelectPin = NO_SELECTION,
  createSurface = createLeafletMapSurface,
}: MapViewportProps): ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const proxyRef = useRef<HTMLButtonElement | null>(null);
  const surfaceRef = useLeafletSurface(createSurface, containerRef);
  const cursor = usePinCursor(surfaceRef, {
    markers,
    selectedPinId,
    onSelectPin,
    proxyRef,
    createSurface,
  });

  // Raster loading: mounted once, cleared on unmount, cleared when map changes
  const { failed } = useRasterLoading(surfaceRef, createSurface, rasterSource, map, basePath, markers);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape') {
      cursor.reset();
      onSelectPin(null);
      proxyRef.current?.focus();
      return;
    }
    // Other keys are the surface's (zoom, pan) and are handled by the seam itself.
    if (event.target !== proxyRef.current) return;
    const direction = cursorDirectionForKey(event.key);
    if (direction !== null && !event.shiftKey) {
      event.preventDefault();
      cursor.step(direction);
      return;
    }
    if (event.key === 'Enter' && cursor.pin !== null) {
      event.preventDefault();
      onSelectPin(cursor.pin.id);
      return;
    }
    surfaceRef.current?.handleKey(event.nativeEvent);
  };

  return (
    <section className="map-surface" aria-label="Map" onKeyDown={onKeyDown}>
      <div ref={containerRef} className="map-surface-canvas" />
      {map !== null ? (
        <button
          ref={proxyRef}
          type="button"
          className="map-pin-proxy"
          aria-label="Browse pins"
          onClick={() => {
            cursor.enter();
          }}
        >
          Pins
        </button>
      ) : null}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {cursor.announcement}
      </div>
      {map === null || failed ? (
        <p className="map-surface-hint" role={failed ? 'status' : undefined}>
          {failed ? READ_FAILURE : placeholder}
        </p>
      ) : null}
    </section>
  );
}
