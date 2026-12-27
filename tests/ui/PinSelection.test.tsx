// @vitest-environment jsdom
/**
 * Pin selection through the UI bridge (pp-00048).
 *
 * One "Browse pins" focus proxy is the only keyboard stop for Pins. Arrows step
 * the virtual cursor through the seam, Enter selects, Escape clears and returns
 * focus to the proxy, a click selects through the same seam, and a polite live
 * region announces the cursor Pin after a short pause.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Marker } from '../../src/domain/campaign.js';
import { MapViewport } from '../../src/ui/MapViewport.js';
import type { RasterSource } from '../../src/viewport/RasterSource.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';
import { fakeMapSurface } from '../support/fakeMapSurface.js';
import type { PinGestures } from '../../src/ui/hooks/usePinGestures.js';

const MAP = {
  id: '22222222-2222-4222-8222-222222222222',
  imagePath: 'maps/overview.png',
  imageWidth: 800,
  imageHeight: 600,
  initialView: { x: 400, y: 300, zoom: 1 },
};

/** A hidden, unvisited Pin at the centre of the Map unless overridden. */
function pin(overrides: Partial<Marker> = {}): Marker {
  const template = must(generateF0().markers[0], 'Pin');
  return {
    ...template,
    id: 'old-mill',
    mapId: MAP.id,
    name: 'Old Mill',
    category: 'location',
    geometry: { type: 'point', x: 400, y: 300 },
    playerVisible: false,
    visitedAt: null,
    ...overrides,
  };
}

// The raster never resolves: these tests are about selection, not loading.
const rasterSource: RasterSource = { kind: 'single-image', load: () => new Promise(() => undefined) };

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});


function renderViewport(options: {
  pins?: Marker[];
  selectedPinId?: string | null;
  onSelectPin?: (id: string | null) => void;
  gestures?: PinGestures;
} = {}) {
  const fake = fakeMapSurface(options.pins ?? [pin()]);
  const onSelectPin = options.onSelectPin ?? vi.fn();
  const view = render(
    <MapViewport
      rasterSource={rasterSource}
      map={MAP}
      basePath="/c"
      createSurface={fake.createSurface}
      markers={options.pins ?? [pin()]}
      selectedPinId={options.selectedPinId ?? null}
      onSelectPin={onSelectPin}
      {...(options.gestures ? { gestures: options.gestures } : {})}
    />,
  );
  const proxy = screen.getByRole('button', { name: 'Browse pins' });
  const liveRegion = view.container.querySelector<HTMLElement>('[aria-live="polite"]');
  if (liveRegion === null) throw new Error('live region missing');
  return { ...fake, ...view, proxy, liveRegion, onSelectPin };
}

describe('Browse pins focus proxy', () => {
  it('PB1 is the single keyboard stop for Pins on the Map surface', () => {
    const { container } = renderViewport();
    const map = screen.getByLabelText('Map');

    // "Add Pin" lives on the top bar (pp-00019); the Pins themselves still have
    // exactly one keyboard stop, the Pin browser.
    expect(within(map).getAllByRole('button', { name: 'Browse pins' })).toHaveLength(1);
    expect(within(map).getAllByRole('button')).toHaveLength(1);
    expect(container.querySelectorAll('[tabindex]')).toHaveLength(0);
  });

  it('PB2 is offered only while a Map is active', () => {
    render(
      <MapViewport rasterSource={rasterSource} map={null} basePath={null} createSurface={fakeMapSurface().createSurface} />,
    );

    expect(screen.queryByRole('button', { name: 'Browse pins' })).toBeNull();
  });
});

describe('virtual Pin cursor', () => {
  it('PB3 steps from the view centre on the first arrow and frames the Pin it lands on', () => {
    vi.useFakeTimers();
    const { proxy, spies } = renderViewport();

    fireEvent.keyDown(proxy, { key: 'ArrowRight' });
    fireEvent.keyDown(proxy, { key: 'ArrowDown' });

    expect(spies.nearestPin).toHaveBeenCalledTimes(1);
    expect(spies.stepPinCursor).toHaveBeenLastCalledWith(
      expect.objectContaining({ x: 400, y: 300 }),
      'down',
    );
    expect(spies.focusPin).toHaveBeenLastCalledWith('old-mill');
  });

  it('PB4 keeps the cursor where it is when no Pin lies in that direction', () => {
    const { proxy, spies } = renderViewport({ pins: [pin()] });

    fireEvent.keyDown(proxy, { key: 'ArrowRight' });
    fireEvent.keyDown(proxy, { key: 'ArrowLeft' });

    expect(spies.stepPinCursor).toHaveBeenCalledTimes(1);
    expect(spies.focusPin).toHaveBeenLastCalledWith('old-mill');
  });

  it('PB5 starts browsing at the nearest Pin when the proxy is activated', () => {
    const { proxy, spies } = renderViewport();

    fireEvent.click(proxy);

    expect(spies.nearestPin).toHaveBeenCalledTimes(1);
    expect(spies.focusPin).toHaveBeenLastCalledWith('old-mill');
  });

  it('PB16 moving a press on the Map to the proxy keeps the keys alive after a drag', () => {
    const { proxy, spies, onSelectPin } = renderViewport();
    const canvas = screen.getByLabelText('Map').querySelector('.map-surface-canvas');
    if (canvas === null) throw new Error('canvas container missing');
    fireEvent.keyDown(proxy, { key: 'ArrowRight' });
    fireEvent.keyDown(proxy, { key: 'Enter' });
    expect(onSelectPin).toHaveBeenLastCalledWith('old-mill');

    // A drag starts with a press on the Map; browsers move focus on mousedown.
    const pressDefault = fireEvent.mouseDown(canvas, { button: 0 });
    expect(pressDefault).toBe(false); // the default focus loss was prevented
    expect(document.activeElement).toBe(proxy);

    // After a drag Leaflet fires no click, so Escape must still reach the Map.
    fireEvent.keyDown(screen.getByLabelText('Map'), { key: 'Escape' });
    expect(onSelectPin).toHaveBeenLastCalledWith(null);
    expect(spies.focusPin).toHaveBeenLastCalledWith(null);
  });

  it('PB6 does nothing on a Map without Pins', () => {
    const { proxy, spies, liveRegion } = renderViewport({ pins: [] });

    fireEvent.keyDown(proxy, { key: 'ArrowUp' });

    expect(spies.nearestPin).toHaveBeenCalledTimes(1);
    expect(spies.focusPin.mock.calls.every(([pinId]) => pinId === null)).toBe(true);
    expect(liveRegion.textContent).toBe('');
  });
});

describe('announcements', () => {
  it('PB7 announces the cursor Pin politely after a short pause', () => {
    vi.useFakeTimers();
    const { proxy, liveRegion } = renderViewport({
      pins: [pin({ playerVisible: true, visitedAt: '2026-12-01T00:00:00.000Z' })],
    });

    fireEvent.keyDown(proxy, { key: 'ArrowLeft' });
    expect(liveRegion.textContent).toBe('');

    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(liveRegion.textContent).toBe(
      'Old Mill, Location, visible to players, visited',
    );
  });

  it('PB8 clears the announcement with the cursor so the same Pin can be announced again', () => {
    vi.useFakeTimers();
    const { proxy, spies, liveRegion } = renderViewport();

    fireEvent.keyDown(proxy, { key: 'ArrowLeft' });
    act(() => {
      vi.advanceTimersByTime(120);
    });
    fireEvent.keyDown(proxy, { key: 'Escape' });

    expect(liveRegion.textContent).toBe('');
    expect(spies.focusPin).toHaveBeenLastCalledWith(null);
  });

  it('PB15 announces the next Pin after the pause once the cursor was cleared', () => {
    vi.useFakeTimers();
    // The fake's cursor script yields Old Mill first, then River Ford.
    const { proxy, liveRegion } = renderViewport({
      pins: [pin(), pin({ id: 'river-ford', name: 'River Ford', geometry: { type: 'point', x: 100, y: 100 } })],
    });

    fireEvent.keyDown(proxy, { key: 'ArrowLeft' });
    act(() => {
      vi.advanceTimersByTime(120);
    });
    fireEvent.keyDown(proxy, { key: 'Escape' });
    fireEvent.keyDown(proxy, { key: 'ArrowLeft' });
    expect(liveRegion.textContent).toBe('');

    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(liveRegion.textContent).toBe('River Ford, Location, hidden from players, not visited');
  });
});

describe('selecting', () => {
  it('PB9 Enter selects the cursor Pin, or starts browsing while the cursor is nowhere', () => {
    const { proxy, spies, onSelectPin } = renderViewport();

    const enterHandled = fireEvent.keyDown(proxy, { key: 'Enter' });
    // Consumed here: the native button must not also fire its own click.
    expect(enterHandled).toBe(false);
    expect(spies.nearestPin).toHaveBeenCalledTimes(1);
    expect(onSelectPin).not.toHaveBeenCalled();

    fireEvent.keyDown(proxy, { key: 'ArrowRight' });
    fireEvent.keyDown(proxy, { key: 'Enter' });

    expect(onSelectPin).toHaveBeenCalledTimes(1);
    expect(onSelectPin).toHaveBeenCalledWith('old-mill');
  });

  it('PB10 a click selects the Pin through the same seam and moves the cursor onto it', () => {
    vi.useFakeTimers();
    const { proxy, spies, onSelectPin, liveRegion } = renderViewport({
      pins: [pin(), pin({ id: 'bandit-camp', name: 'Bandit Camp', geometry: { type: 'point', x: 100, y: 100 } })],
    });
    const onPick = spies.onPinPick.mock.calls[0]?.[0];
    if (onPick === undefined) throw new Error('the seam was never asked for picks');

    act(() => {
      onPick(pin({ id: 'bandit-camp', name: 'Bandit Camp' }));
    });

    expect(onSelectPin).toHaveBeenCalledWith('bandit-camp');
    expect(spies.focusPin).toHaveBeenLastCalledWith('bandit-camp');
    // The proxy takes focus, so arrows continue from the clicked Pin.
    expect(document.activeElement).toBe(proxy);
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(liveRegion.textContent).toBe('Bandit Camp, Location, hidden from players, not visited');

    act(() => {
      onPick(null);
    });

    expect(onSelectPin).toHaveBeenLastCalledWith(null);
  });

  it('PB11 Escape clears the selection and the frame, and returns focus to the proxy', () => {
    const { proxy, spies, onSelectPin } = renderViewport();
    fireEvent.keyDown(proxy, { key: 'ArrowRight' });
    fireEvent.keyDown(proxy, { key: 'Enter' });
    proxy.blur();
    expect(document.activeElement).not.toBe(proxy);

    fireEvent.keyDown(screen.getByLabelText('Map'), { key: 'Escape' });

    expect(onSelectPin).toHaveBeenLastCalledWith(null);
    expect(spies.focusPin).toHaveBeenLastCalledWith(null);
    expect(document.activeElement).toBe(proxy);
  });

  it('PB12 frames the selected Pin when no cursor is on the Map', () => {
    const { spies } = renderViewport({ selectedPinId: 'old-mill' });

    expect(spies.focusPin).toHaveBeenLastCalledWith('old-mill');
  });

  it('PB13 forgets the cursor when the active Map changes', () => {
    const fake = fakeMapSurface([pin()]);
    const onSelectPin = vi.fn();
    const props = {
      rasterSource,
      markers: [pin()],
      basePath: '/c',
      createSurface: fake.createSurface,
      selectedPinId: null,
      onSelectPin,
    };
    const view = render(<MapViewport {...props} map={MAP} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Browse pins' }), { key: 'ArrowRight' });
    expect(fake.spies.focusPin).toHaveBeenLastCalledWith('old-mill');

    // The other Map has no Pins, as App would pass it.
    view.rerender(
      <MapViewport
        {...props}
        map={{ ...MAP, id: '33333333-3333-4333-8333-333333333333', imagePath: 'maps/other.png' }}
        markers={[]}
      />,
    );

    expect(fake.spies.focusPin).toHaveBeenLastCalledWith(null);
  });
});

describe('viewport keys from the proxy', () => {
  it('PB14 forwards zoom and pan keys to the seam instead of the Pin cursor', () => {
    const { proxy, spies } = renderViewport();
    spies.handleKey.mockReturnValue(true);

    fireEvent.keyDown(proxy, { key: '+', ctrlKey: true });
    fireEvent.keyDown(proxy, { key: '+', metaKey: true });
    fireEvent.keyDown(proxy, { key: '+', altKey: true });
    fireEvent.keyDown(proxy, { key: '+' });
    fireEvent.keyDown(proxy, { key: '-' });
    fireEvent.keyDown(proxy, { key: 'ArrowLeft', shiftKey: true });

    expect(spies.handleKey).toHaveBeenCalledTimes(6);
    expect(spies.handleKey.mock.calls.map(([event]) => event.key)).toEqual(['+', '+', '+', '+', '-', 'ArrowLeft']);
    expect(spies.stepPinCursor).not.toHaveBeenCalled();
    expect(spies.nearestPin).not.toHaveBeenCalled();
  });

  it('PB17 leaves modified arrow chords alone instead of moving the Pin cursor', () => {
    const { proxy, spies } = renderViewport();

    fireEvent.keyDown(proxy, { key: 'ArrowLeft', ctrlKey: true });
    fireEvent.keyDown(proxy, { key: 'ArrowRight', metaKey: true });
    fireEvent.keyDown(proxy, { key: 'ArrowUp', altKey: true });

    expect(spies.stepPinCursor).not.toHaveBeenCalled();
    expect(spies.nearestPin).not.toHaveBeenCalled();
    expect(spies.handleKey).toHaveBeenCalledTimes(3);
  });

  it('PB18 pressing Delete while a Pin is focused opens its delete confirmation for the cursor Pin', () => {
    const onDeletePin = vi.fn();
    const { proxy } = renderViewport({
      gestures: {
        onDeletePin,
        onCreateAt: vi.fn(),
        onMovePin: vi.fn(),
        onOpenMenu: vi.fn(),
      },
    });

    fireEvent.keyDown(proxy, { key: 'ArrowRight' });
    fireEvent.keyDown(proxy, { key: 'ArrowDown' });

    fireEvent.keyDown(proxy, { key: 'Delete' });

    expect(onDeletePin).toHaveBeenCalledTimes(1);
    expect(onDeletePin).toHaveBeenCalledWith(expect.objectContaining({ id: 'old-mill' }));
  });

  it('PB19 pressing Delete while only a selected Pin exists opens its delete confirmation for the selected Pin', () => {
    const onDeletePin = vi.fn();
    const { proxy } = renderViewport({
      selectedPinId: 'old-mill',
      gestures: {
        onDeletePin,
        onCreateAt: vi.fn(),
        onMovePin: vi.fn(),
        onOpenMenu: vi.fn(),
      },
    });

    fireEvent.keyDown(proxy, { key: 'Delete' });

    expect(onDeletePin).toHaveBeenCalledTimes(1);
    expect(onDeletePin).toHaveBeenCalledWith(expect.objectContaining({ id: 'old-mill' }));
  });
});
