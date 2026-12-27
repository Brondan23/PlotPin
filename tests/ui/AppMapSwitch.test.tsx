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
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { imageOverlay } from 'leaflet';
import * as mapSurface from '../../src/viewport/leafletMapSurface.js';
import { useAppStore, type SessionStorage } from '../../src/store/index.js';
import type { RasterSource } from '../../src/viewport/RasterSource.js';
import { App } from '../../src/ui/App.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';
import { SECOND_MAP, TWO_MAP_CAMPAIGN, TWO_MAP_CAMPAIGN_JSON } from '../fixtures/twoMapCampaign.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';
import { fakeMapSurface } from '../support/fakeMapSurface.js';
import { resetStore } from '../support/resetStore.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const F0 = generateF0();
const NO_LOCK = { state: 'none' } as const;

beforeEach(resetStore);

describe('App Map switching (pp-00046)', () => {
  it('sends only the active Map Pins and ignores unrelated session changes', async () => {
    const firstMap = must(F0.maps[0], 'Map');
    const secondPin = { ...must(F0.markers[0], 'Pin'), id: 'second-pin', mapId: SECOND_MAP.id };
    const campaign = { ...TWO_MAP_CAMPAIGN, markers: [...F0.markers, secondPin] };
    const state = useAppStore.getState();
    useAppStore.setState({
      campaign,
      ui: { ...state.ui, activeMapId: firstMap.id },
      status: { ...state.status, dir: '/campaign' },
    });

    const { createSurface, spies } = fakeMapSurface();
    vi.spyOn(mapSurface, 'createLeafletMapSurface').mockImplementation(createSurface);
    const setMarkers = spies.setMarkers;
    const load = vi.fn().mockImplementation(() => Promise.resolve({
      width: 1000,
      height: 800,
      toTileLayer: vi.fn(),
      release: vi.fn(),
    }));
    const rasterSource: RasterSource = { kind: 'single-image', load };

    render(<App storage={createInMemoryStorageClient()} rasterSource={rasterSource} onQuit={() => undefined} />);
    await waitFor(() => {
      expect(setMarkers).toHaveBeenLastCalledWith(firstMap.id, F0.markers);
    });
    const callsBeforeSessionChange = setMarkers.mock.calls.length;

    act(() => {
      const ui = useAppStore.getState().ui;
      useAppStore.setState({ ui: { ...ui, selection: [must(F0.markers[0], 'Pin').id] } });
    });
    expect(setMarkers).toHaveBeenCalledTimes(callsBeforeSessionChange);
    expect(load).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByRole('combobox', { name: 'Map' }), { target: { value: SECOND_MAP.id } });
    await waitFor(() => {
      expect(setMarkers).toHaveBeenLastCalledWith(SECOND_MAP.id, [secondPin]);
    });
    expect(load).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().campaign).toBe(campaign);
  });

  it('lists the Maps, switches away and back, and preserves session state without saving', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const storage = createInMemoryStorageClient();
    storage.queueLoad({
      kind: 'loaded',
      json: TWO_MAP_CAMPAIGN_JSON,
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
      attachAsset: () => Promise.reject(new Error('Map switching must not copy assets')),
      homeDir: () => Promise.reject(new Error('Map switching must not resolve the home folder')),
      listCampaignDir: () => Promise.reject(new Error('Map switching must not browse folders')),
      lastCampaignDir: () => Promise.reject(new Error('Map switching must not read preferences')),
      rememberCampaignDir: () => Promise.reject(new Error('Map switching must not write preferences')),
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
