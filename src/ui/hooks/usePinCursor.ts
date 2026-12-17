/**
 * Virtual Pin cursor for the Map surface (pp-00048).
 *
 * The canvas has no focusable Pins (pp-00006 verdict, ADR-002), so the "Browse
 * pins" proxy owns the keyboard and this hook owns the Pin it browses:
 * - the cursor Pin is rung on the canvas and announced politely after a short
 *   pause, so rapid arrow presses do not spam a screen reader;
 * - with no cursor, the ring falls back to the selected Pin;
 * - a click on the Map puts the cursor on the clicked Pin and selects it
 *   through the same seam mapping the keyboard uses;
 * - the cursor is forgotten when the active Map changes.
 *
 * The seam does all geometry (picking, stepping, panning into view). This hook
 * only remembers the Pin it returned and forwards the next verb.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Marker, Uuid } from '../../store/index.js';
import type { PinCursorDirection } from '../../viewport/pinLayer.js';
import type { MapSurface } from '../../viewport/leafletMapSurface.js';

/** Pause before the cursor Pin is announced, so a burst of arrows says one thing. */
export const PIN_ANNOUNCE_DELAY_MS = 120;

/** Screen-reader text for a Pin: name, category, visibility, visited state. */
export function describePin(pin: Marker): string {
  const visibility = pin.playerVisible === true ? 'visible to players' : 'hidden from players';
  const visited = pin.visitedAt === null ? 'not visited' : 'visited';
  return `${pin.name}, ${pin.category}, ${visibility}, ${visited}`;
}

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
  /** Put the cursor on the Pin nearest the middle of the view. */
  enter(): void;
  /** Step from the cursor Pin to the next Pin in a direction. */
  step(direction: PinCursorDirection): void;
  /** Take the cursor off the Map. */
  reset(): void;
}

export interface PinCursorOptions {
  /** Active Map id; a cursor on another Map is forgotten. */
  readonly mapId: string | null;
  /** Ringed when there is no cursor Pin. */
  readonly selectedPinId: Uuid | null;
  /** Called with the Pin a click selects, or null for a click on empty Map. */
  readonly onSelectPin: (pinId: Uuid | null) => void;
  /** The "Browse pins" focus proxy, focused after a click on the Map. */
  readonly proxyRef: RefObject<HTMLElement | null>;
  /** Dependency key only: a changed factory replaces the surface in the ref. */
  readonly createSurface: unknown;
}

export function usePinCursor(
  surfaceRef: RefObject<MapSurface | null>,
  { mapId, selectedPinId, onSelectPin, proxyRef, createSurface }: PinCursorOptions,
): PinCursor {
  const [cursorPin, setCursorPin] = useState<Marker | null>(null);
  const [announcedPinId, setAnnouncedPinId] = useState<Uuid | null>(null);
  const cursor = cursorPin !== null && cursorPin.mapId === mapId ? cursorPin : null;
  const selectRef = useRef(onSelectPin);
  useEffect(() => {
    selectRef.current = onSelectPin;
  }, [onSelectPin]);

  // A click selects through the seam; the cursor follows and the proxy takes
  // focus, so arrows continue from the clicked Pin and Escape clears at once.
  useEffect(() => {
    const surface = surfaceRef.current;
    if (surface === null) return undefined;
    const unsubscribe = surface.onPinPick((pin) => {
      setCursorPin(pin);
      selectRef.current(pin?.id ?? null);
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
  }, [surfaceRef, createSurface, ringPinId, mapId]);

  useEffect(() => {
    if (cursor === null) return undefined;
    const timer = setTimeout(() => {
      setAnnouncedPinId(cursor.id);
    }, PIN_ANNOUNCE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [cursor]);

  return {
    pin: cursor,
    announcement: cursor !== null && announcedPinId === cursor.id ? describePin(cursor) : '',

    enter() {
      const nearest = surfaceRef.current?.nearestPin() ?? null;
      setCursorPin(nearest);
    },

    step(direction) {
      const surface = surfaceRef.current;
      if (surface === null) return;
      if (cursor === null) {
        setCursorPin(surface.nearestPin());
        return;
      }
      const next = surface.stepPinCursor(cursor.geometry, direction);
      if (next !== null) setCursorPin(next);
    },

    reset() {
      setCursorPin(null);
    },
  };
}

/** The cursor direction of an arrow key, or null for any other key. */
export function cursorDirectionForKey(key: string): PinCursorDirection | null {
  return CURSOR_KEYS[key] ?? null;
}
