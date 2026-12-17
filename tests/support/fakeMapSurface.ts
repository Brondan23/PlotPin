/**
 * Test double for the Viewport Seam's `MapSurface` (pp-00048).
 *
 * Records every verb the UI bridge calls, so tests assert what the shell asked
 * the seam to do without standing up Leaflet. `nearestPin` and `stepPinCursor`
 * return the next Pin of the configured script in call order, then null.
 */
import { vi } from 'vitest';
import type { Marker } from '../../src/domain/campaign.js';
import { createCoordMapper } from '../../src/viewport/coordMapper.js';
import type { MapSurface } from '../../src/viewport/leafletMapSurface.js';

export function fakeMapSurface(cursorScript: readonly Marker[] = []) {
  let step = 0;
  const spies = {
    show: vi.fn(),
    clear: vi.fn(),
    destroy: vi.fn(),
    setMarkers: vi.fn(),
    handleKey: vi.fn<(event: KeyboardEvent) => boolean>(() => false),
    onPinPick: vi.fn<(listener: (pin: Marker | null) => void) => () => void>(() => () => undefined),
    focusPin: vi.fn(),
    nearestPin: vi.fn((): Marker | null => cursorScript[step++] ?? null),
    stepPinCursor: vi.fn((): Marker | null => cursorScript[step++] ?? null),
  };
  const surface: MapSurface = {
    ...spies,
    mapper: createCoordMapper(),
    leaflet: null as unknown as MapSurface['leaflet'],
  };
  return { surface, spies, createSurface: () => surface };
}
