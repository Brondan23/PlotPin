// @vitest-environment jsdom
/**
 * App-level Map switching (pp-00046).
 *
 * Lives under tests/ (not src/ui/) because seeding the store requires
 * `setState`, which the src/ui lint gate forbids for components.
 *
 * Verifies the selector lists the Campaign's Maps, reflects the active Map,
 * switches away and back through the raster seam, and preserves selection,
 * dirty state, undo, deletion session, lookup and the Campaign document —
 * without triggering a save or autosave.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { imageOverlay } from 'leaflet';
import { useAppStore, type SessionStorage } from '../../src/store/index.js';
import type { RasterSource } from '../../src/viewport/RasterSource.js';
import { App } from '../../src/ui/App.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';

afterEach(cleanup);

const F0 = generateF0();
const NO_LOCK = { state: 'none' } as const;

const SECOND_MAP = {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'F0 Second Map',
  imagePath: 'maps/f0-second/image.png',
  imageWidth: 4000,
  imageHeight: 3000,
  initialView: { x: 2000, y: 1500, zoom: 1 },
};
const TWO_MAP_CAMPAIGN = { ...F0, maps: [...F0.maps, SECOND_MAP] };

function resetStore(): void {
  useAppStore.setState({
    campaign: null,
    ui: { activeMapId: null, selection: [], lookup: { open: false, query: '' } },
    status: {
      dirty: false,
      saving: 'idle',
      lastSavedAt: null,
      dir: null,
      lock: { state: 'none' },
      recovery: { kind: 'none' },
    },
    undo: { past: [], future: [] },
    deletionSession: null,
  });
}

beforeEach(resetStore);

describe('App Map switching (pp-00046)', () => {
  it('lists the Maps, switches away and back, and preserves session state without saving', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLoad({
      kind: 'loaded',
      json: JSON.stringify(TWO_MAP_CAMPAIGN),
      warnings: [],
      lock: NO_LOCK,
    });
    await useAppStore.getState().openCampaign('/campaigns/barovia', storage);

    // Arrange session state the switch must preserve.
    const hydrated = useAppStore.getState();
    useAppStore.setState({
      ui: {
        ...hydrated.ui,
        selection: [F0.markers[0]?.id ?? 'selection'],
        lookup: { open: true, query: 'bandit' },
      },
      status: { ...hydrated.status, dirty: true, lastSavedAt: '2026-03-04T05:06:07Z' },
    });
    const sessionBefore = useAppStore.getState();

    // Any storage call from the switch path is a defect.
    const guardedStorage: SessionStorage = {
      save: () => Promise.reject(new Error('Map switching must not save')),
      load: () => Promise.reject(new Error('Map switching must not load')),
      restoreBackup: () => Promise.reject(new Error('Map switching must not restore')),
      readAsset: () => Promise.reject(new Error('Map switching must not read assets')),
    };
    const load = vi.fn((map: { id: string; imageWidth: number; imageHeight: number }) =>
      Promise.resolve({
        width: map.imageWidth,
        height: map.imageHeight,
        toTileLayer: () =>
          imageOverlay('blob:test', [[0, 0], [map.imageHeight, map.imageWidth]]),
        release: vi.fn(),
      }),
    );
    const rasterSource: RasterSource = { kind: 'single-image', load };

    render(<App storage={guardedStorage} rasterSource={rasterSource} onQuit={() => undefined} />);

    const selector = screen.getByRole('combobox', { name: 'Map' });
    const options = Array.from(selector.querySelectorAll('option')).map((o) => o.textContent);
    expect(options).toEqual([F0.maps[0]?.name, SECOND_MAP.name]);
    expect(selector).toHaveProperty('value', F0.maps[0]?.id);

    fireEvent.change(selector, { target: { value: SECOND_MAP.id } });
    await waitFor(() => {
      expect(useAppStore.getState().ui.activeMapId).toBe(SECOND_MAP.id);
    });
    expect(selector).toHaveProperty('value', SECOND_MAP.id);

    fireEvent.change(selector, { target: { value: F0.maps[0]?.id } });
    await waitFor(() => {
      expect(useAppStore.getState().ui.activeMapId).toBe(F0.maps[0]?.id);
    });

    // The raster seam was asked for each selected Map.
    const loadedIds = load.mock.calls.map((call) => call[0].id);
    expect(loadedIds).toContain(F0.maps[0]?.id);
    expect(loadedIds).toContain(SECOND_MAP.id);

    // Session state survived both switches.
    const after = useAppStore.getState();
    expect(after.ui.selection).toEqual(sessionBefore.ui.selection);
    expect(after.ui.lookup).toEqual(sessionBefore.ui.lookup);
    expect(after.status).toEqual(sessionBefore.status);
    expect(after.undo).toBe(sessionBefore.undo);
    expect(after.deletionSession).toBe(sessionBefore.deletionSession);
    expect(after.campaign).toBe(sessionBefore.campaign);

    // No save happened (the in-memory client recorded only the hydration load).
    expect(storage.calls).toEqual([]);
  });
});
