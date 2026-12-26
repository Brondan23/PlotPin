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
 * arrows move the virtual cursor, Enter selects the Pin under it (or starts
 * browsing when the cursor is nowhere), Escape clears and returns focus to the
 * proxy, and a click selects through the same seam. Pressing on the Map moves
 * focus to the proxy, so the keys work after a drag too. The canvas stays
 * `aria-hidden`; the proxy and the live region carry the meaning.
 */
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { Marker, Point, Uuid } from '../store/index.js';
import { createLeafletMapSurface, type MapSurface } from '../viewport/leafletMapSurface.js';
import type { RasterMapRef, RasterSource } from '../viewport/RasterSource.js';
import { useLeafletSurface } from './hooks/useLeafletSurface.js';
import { usePinCursor, cursorDirectionForKey } from './hooks/usePinCursor.js';
import { usePinGestures, type PinGestures } from './hooks/usePinGestures.js';
import { usePinTooltip } from './hooks/usePinTooltip.js';
import { useRasterLoading } from './hooks/useRasterLoading.js';

/** Context that exposes the current viewport surface to children (e.g. PinAuthoring, HUD). */
interface ViewportContextValue {
  readonly surfaceRef: React.RefObject<MapSurface | null>;
  /** The surface instance once mounted; updates only when the surface is replaced. */
  readonly surface: MapSurface | null;
}
const ViewportContext = createContext<ViewportContextValue | null>(null);
export const useViewportSurface = (): ViewportContextValue => {
  const ctx = useContext(ViewportContext);
  if (ctx === null) throw new Error('useViewportSurface must be used within MapViewport');
  return ctx;
};

/** Shown instead of a mounted raster; the detail stays in the console for diagnosis. */
const READ_FAILURE = "This Map's image could not be read from the Campaign folder.";
const NO_MARKERS: readonly Marker[] = [];
const NO_SELECTION: (pinId: Uuid | null) => void = () => undefined;
const NO_CURSOR_CHANGE: (pinId: Uuid | null) => void = () => undefined;
const NO_GESTURE: PinGestures = {
  onCreateAt: () => undefined,
  onMovePin: () => undefined,
  onOpenMenu: () => undefined,
  onDeletePin: () => undefined,
};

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
  /** Called whenever the virtual cursor changes (browsing preview). */
  readonly onCursorChange?: (pinId: Uuid | null) => void;
  /** Pin authoring gestures (pp-00019); a Map with no handlers ignores them. */
  readonly gestures?: PinGestures;
  /** Ref the top bar can wire its "Add Pin" button to (places at view centre). */
  readonly addPinRef?: React.MutableRefObject<(() => void) | null>;
  /** Overlays drawn over the Map (the inline Pin editor, menus, dialogs). */
  readonly children?: ReactNode;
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
  onCursorChange = NO_CURSOR_CHANGE,
  gestures = NO_GESTURE,
  children = null,
  createSurface = createLeafletMapSurface,
  addPinRef,
}: MapViewportProps): ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const proxyRef = useRef<HTMLButtonElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const { surfaceRef, surface } = useLeafletSurface(createSurface, containerRef);
  const cursor = usePinCursor(surfaceRef, {
    markers,
    selectedPinId,
    onSelectPin,
    onCursorChange,
    proxyRef,
    createSurface,
  });
  usePinGestures(surfaceRef, gestures, createSurface);
  usePinTooltip(surfaceRef, tooltipRef, createSurface);

  /** "Add Pin" places a new Pin at the centre of the view, like a double-click there. */
  const addPinAtCentre = (): void => {
    const surface = surfaceRef.current;
    const centre: Point | null = surface?.viewCentre() ?? null;
    if (surface === null || centre === null) return;
    const anchor = surface.imagePointToContainer(centre);
    if (anchor !== null) gestures.onCreateAt(centre, anchor);
  };

  useEffect(() => {
    if (addPinRef !== undefined) {
      addPinRef.current = addPinAtCentre;
    }
  }, [addPinAtCentre, addPinRef, gestures]);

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
    // The delete key (Delete/Backspace) opens the delete confirmation for the active Pin,
    // same as clicking the "Delete…" context menu item.
    if (event.key === 'Delete' || event.key === 'Backspace') {
      const pin = cursor.pin ?? markers.find((marker) => marker.id === selectedPinId) ?? null;
      if (pin === null) return;
      event.preventDefault();
      gestures.onDeletePin(pin);
      return;
    }
    // The context-menu key (Shift+F10 / ContextMenu) opens the active Pin's menu.
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      const pin = cursor.pin ?? markers.find((marker) => marker.id === selectedPinId) ?? null;
      const anchor = pin === null ? null : surfaceRef.current?.imagePointToContainer(pin.geometry) ?? null;
      if (pin === null || anchor === null) return;
      event.preventDefault();
      gestures.onOpenMenu(pin, anchor);
      return;
    }
    const direction = cursorDirectionForKey(event.key);
    if (
      direction !== null
      && !event.shiftKey
      && !event.ctrlKey
      && !event.metaKey
      && !event.altKey
    ) {
      event.preventDefault();
      cursor.step(direction);
      return;
    }
    if (event.key === 'Enter') {
      // The proxy is a native button: without preventDefault it would also fire
      // its own click here, so one key press would act twice.
      event.preventDefault();
      if (cursor.pin !== null) onSelectPin(cursor.pin.id);
      else cursor.enter();
      return;
    }
    surfaceRef.current?.handleKey(event.nativeEvent);
  };

  // A press on the Map would drop focus to the page (the Leaflet container is not
  // focusable), leaving Escape and the viewport keys dead after a drag. The proxy
  // takes the focus instead; the press itself is unaffected.
  const onMouseDown = (event: ReactMouseEvent<HTMLElement>): void => {
    event.preventDefault();
    proxyRef.current?.focus({ preventScroll: true });
  };

  return (
    <section className="map-surface" aria-label="Map" onKeyDown={onKeyDown}>
      <div ref={containerRef} className="map-surface-canvas" onMouseDown={onMouseDown} />
      <div ref={tooltipRef} className="pin-tooltip" aria-hidden="true" hidden />
      {map !== null ? (
        <button
          ref={proxyRef}
          type="button"
          className="map-pin-proxy visually-hidden"
          aria-label="Browse pins"
          aria-haspopup="menu"
          onClick={() => {
            cursor.enter();
          }}
        >
          Pins
        </button>
      ) : null}
      <ViewportContext.Provider value={{ surfaceRef, surface }}>
        {children}
      </ViewportContext.Provider>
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
