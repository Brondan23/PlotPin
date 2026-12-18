import { useEffect, useRef, type RefObject } from 'react';
import type { Marker, Point, Uuid } from '../../store/index.js';
import type { MapSurface } from '../../viewport/leafletMapSurface.js';

/**
 * What the Map reports about Pin authoring (pp-00019). The UI decides what each
 * gesture means and dispatches the matching command; the surface only reports.
 */
export interface PinGestures {
  /** A double-click on empty Map, or "Add Pin" at the view centre. */
  readonly onCreateAt: (position: Point, anchor: Point) => void;
  /** A finished, already snapped drag of one Pin, in image pixels. */
  readonly onMovePin: (pinId: Uuid, to: Point) => void;
  /** A right-click on a Pin, with the pointer's container position. */
  readonly onOpenMenu: (pin: Marker, at: Point) => void;
  /** Pressing Delete while a Pin is focused opens its delete confirmation dialog. */
  readonly onDeletePin: (pin: Marker) => void;
}

/**
 * Subscribe the seam's gestures once per surface. Handlers are read through a
 * ref, so a re-render with new callbacks never unsubscribes or re-registers.
 */
export function usePinGestures(
  surfaceRef: RefObject<MapSurface | null>,
  gestures: PinGestures,
  createSurface: (container: HTMLElement) => MapSurface,
): void {
  const handlers = useRef(gestures);
  useEffect(() => {
    handlers.current = gestures;
  }, [gestures]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (surface === null) return undefined;
    const unsubscribers = [
      surface.onDoubleClick((position) => {
        const anchor = surface.imagePointToContainer(position);
        if (anchor !== null) handlers.current.onCreateAt(position, anchor);
      }),
      surface.onPinDrag((commit) => {
        handlers.current.onMovePin(commit.pinId, commit.to);
      }),
      surface.onContextMenu((pin, at) => {
        if (pin !== null) handlers.current.onOpenMenu(pin, at);
      }),
    ];
    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
    };
  }, [surfaceRef, createSurface]);
}
