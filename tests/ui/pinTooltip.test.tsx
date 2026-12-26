// @vitest-environment jsdom
/**
 * GM hover tooltip and visibility echo (pp-00020, #17).
 *
 * The outlined icon means "hidden from players"; the tooltip and the Pin card
 * echo the same state through the shared labels, and no GM-facing copy calls a
 * Pin a "marker".
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Marker } from '../../src/domain/campaign.js';
import { Inspector } from '../../src/ui/Inspector.js';
import { MapViewport } from '../../src/ui/MapViewport.js';
import type { RasterSource } from '../../src/viewport/RasterSource.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';
import { fakeMapSurface } from '../support/fakeMapSurface.js';

const MAP = {
  id: '22222222-2222-4222-8222-222222222222',
  imagePath: 'maps/overview.png',
  imageWidth: 800,
  imageHeight: 600,
  initialView: { x: 400, y: 300, zoom: 1 },
};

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

const rasterSource: RasterSource = { kind: 'single-image', load: () => new Promise(() => undefined) };

const assetPort = {
  readPanelAsset: () => Promise.resolve(null),
  attachPanelAsset: () => Promise.reject(new Error('The tooltip tests do not attach assets')),
};

function renderSurface(pins: readonly Marker[]) {
  const fake = fakeMapSurface(pins);
  const view = render(
    <>
      <MapViewport
        rasterSource={rasterSource}
        map={MAP}
        basePath="/c"
        markers={pins}
        createSurface={fake.createSurface}
      />
      <aside aria-label="Inspector">
        <Inspector pin={pins[0] ?? null} assetPort={assetPort} />
      </aside>
    </>,
  );
  const tooltip = view.container.querySelector<HTMLElement>('.pin-tooltip');
  const listener = fake.spies.onPinHover.mock.calls[0]?.[0];
  if (tooltip === null || listener === undefined) throw new Error('tooltip or hover listener missing');
  return { ...view, fake, tooltip, listener };
}

afterEach(cleanup);

describe('Pin hover tooltip and visibility echo', () => {
  it('PR9 echoes "Hidden from players" in the tooltip and the Pin card, matching the outlined icon', () => {
    const hidden = pin();
    const { tooltip, listener, container } = renderSurface([hidden]);
    expect(tooltip.hidden).toBe(true);

    act(() => {
      listener({ pin: hidden, at: { x: 240, y: 160 } });
    });
    expect(tooltip.hidden).toBe(false);
    expect(tooltip.textContent).toBe('Old Mill · Location · Hidden from players');
    expect(tooltip.style.left).toBe('240px');
    expect(tooltip.style.top).toBe('160px');
    expect(container.querySelector('[aria-label="Inspector"]')?.textContent).toContain(
      'Hidden from players',
    );

    const visible = { ...hidden, playerVisible: true };
    act(() => {
      listener({ pin: visible, at: { x: 260, y: 180 } });
    });
    expect(tooltip.textContent).toBe('Old Mill · Location · Visible to players');

    act(() => {
      listener(null);
    });
    expect(tooltip.hidden).toBe(true);
  });

  it('PR10 keeps user-facing GM strings free of the word "marker" and names the Pin type Secret', () => {
    const hidden = pin({ category: 'note', playerVisible: false });
    const { listener, tooltip, container } = renderSurface([hidden]);

    act(() => {
      listener({ pin: hidden, at: { x: 120, y: 90 } });
    });
    expect(tooltip.textContent).toContain('Secret');
    expect(tooltip.textContent).not.toContain('Note');
    expect(container.textContent).not.toMatch(/\bmarker\b/i);
    for (const element of container.querySelectorAll('[aria-label]')) {
      expect(element.getAttribute('aria-label') ?? '').not.toMatch(/\bmarker\b/i);
    }
  });
});
