/**
 * Virtual Pin cursor for the Map surface (pp-00048).
 *
 * The canvas has no focusable Pins (pp-00006 verdict, ADR-002), so the "Browse
 * pins" proxy owns the keyboard and this hook owns the Pin it browses:
 * - the cursor Pin is rung on the canvas and announced politely after a short
 *   pause, so rapid arrow presses do not spam a screen reader;
 * - with no cursor, the ring falls back to the selected Pin;
 * - a click on the Map puts the cursor on the clicked Pin, selects it and hands
 *   focus to the proxy, so arrows continue from there and Escape clears at once;
 * - the cursor is only an id, resolved against the active Map's Pins on every
 *   render: a Pin set that changes or a Map that switches never leaves a stale
 *   cursor behind.
 *
 * The seam does all geometry (picking, stepping, panning into view). This hook
 * only remembers the Pin it returned and forwards the next verb.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Marker, Uuid } from '../../store/index.js';
import type { MapSurface, PinCursorDirection } from '../../viewport/leafletMapSurface.js';
import { describePin } from '../pinLabels.js';

/** Pause before the cursor Pin is announced, so a burst of arrows says one thing. */
export const PIN_ANNOUNCE_DELAY_MS = 120;

const CURSOR_KEYS: Readonly<Record<string, PinCursorDirection>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

export interface PinCursor {
  /** The Pin under the cursor, or null while the cursor is nowhere. */
  readonly pin: Marker | null;
  /** Live-region text; empty until the cursor Pin has been announced. */
  readonly announcement: string;
  /** Start browsing: put the cursor on the Pin nearest the middle of the view. */
  enter(): void;
  /** Step from the cursor Pin to the next Pin in a direction (entering first). */
  step(direction: PinCursorDirection): void;
  /** Take the cursor off the Map and forget what was announced. */
  reset(): void;
}

export interface PinCursorOptions {
  /** Pins of the active Map; the cursor only exists while its id is among them. */
  readonly markers: readonly Marker[];
  /** Ringed when there is no cursor Pin. */
  readonly selectedPinId: Uuid | null;
  /** Called with the Pin a click selects, or null for a click on empty Map. */
  readonly onSelectPin: (pinId: Uuid | null) => void;
  /** Called whenever the cursor Pin changes (browsing preview). */
  readonly onCursorChange: (pinId: Uuid | null) => void;
  /** The "Browse pins" focus proxy, focused after a click on the Map. */
  readonly proxyRef: RefObject<HTMLElement | null>;
  /** Dependency key only: a changed factory replaces the surface in the ref. */
  readonly createSurface: (container: HTMLElement) => MapSurface;
}

export function usePinCursor(
  surfaceRef: RefObject<MapSurface | null>,
  { markers, selectedPinId, onSelectPin, onCursorChange, proxyRef, createSurface }: PinCursorOptions,
): PinCursor {
  const [cursorId, setCursorId] = useState<Uuid | null>(null);
  const [announcedId, setAnnouncedId] = useState<Uuid | null>(null);
  const cursor = cursorId === null ? null : markers.find((marker) => marker.id === cursorId) ?? null;
  const selectRef = useRef(onSelectPin);
  useEffect(() => {
    selectRef.current = onSelectPin;
  }, [onSelectPin]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (surface === null) return undefined;
    const unsubscribe = surface.onPinPick((pin) => {
      const nextId = pin?.id ?? null;
      setCursorId(nextId);
      onCursorChange(nextId);
      selectRef.current(nextId);
      proxyRef.current?.focus({ preventScroll: true });
    });
    return () => {
      unsubscribe();
    };
  }, [surfaceRef, createSurface, proxyRef]);

  // The ring shows the cursor Pin, or the selected Pin when nothing is browsed.
  const ringPinId = cursor?.id ?? selectedPinId;
  useEffect(() => {
    const surface = surfaceRef.current;
    if (surface !== null) surface.focusPin(ringPinId);
  }, [surfaceRef, createSurface, ringPinId]);

  // Announce after a pause; a cleared cursor forgets the announcement, so
  // coming back to that Pin later is announced again, also after the pause.
  // Keyed on the id: a fresh Pin object for the same Pin must not restart the pause.
  useEffect(() => {
    if (cursor === null) {
      setAnnouncedId(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      setAnnouncedId(cursor.id);
    }, PIN_ANNOUNCE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [cursor?.id]);

  function enter(): void {
    if (cursor !== null) return; // already browsing: the cursor stays where it is
    const surface = surfaceRef.current;
    if (surface === null) return;
    const nextId = surface.nearestPin()?.id ?? null;
    setCursorId(nextId);
    onCursorChange(nextId);
  }

  return {
    pin: cursor,
    announcement: cursor !== null && announcedId === cursor.id ? describePin(cursor) : '',
    enter,

    step(direction) {
      const surface = surfaceRef.current;
      if (surface === null) return;
      if (cursor === null) {
        enter();
        return;
      }
      const next = surface.stepPinCursor(cursor.geometry, direction);
      if (next !== null) {
        setCursorId(next.id);
        onCursorChange(next.id);
      }
    },

    reset() {
      setCursorId(null);
      onCursorChange(null);
    },
  };
}

/** The cursor direction of an arrow key, or null for any other key. */
export function cursorDirectionForKey(key: string): PinCursorDirection | null {
  return CURSOR_KEYS[key] ?? null;
}
