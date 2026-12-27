// @vitest-environment jsdom
/**
 * App-level Pin selection (pp-00048).
 *
 * Lives under tests/ (not src/ui/) because seeding the store requires
 * `setState`, which the src/ui lint gate forbids for components.
 *
 * A Pin selected on the Map is echoed in the inspector and stored in
 * `ui.selection`; nothing else in the session changes and nothing is saved.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore, type SessionStorage } from '../../src/store/index.js';
import * as mapSurface from '../../src/viewport/leafletMapSurface.js';
import type { RasterSource } from '../../src/viewport/RasterSource.js';
import { App } from '../../src/ui/App.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';
import { fakeMapSurface } from '../support/fakeMapSurface.js';
import { resetStore } from '../support/resetStore.js';

const F0 = generateF0();
const ACTIVE_MAP = must(F0.maps[0], 'Map');
const PIN_ON_ACTIVE_MAP = must(F0.markers.find((marker) => marker.mapId === ACTIVE_MAP.id), 'Pin');

/** Any storage call from the selection path is a defect. */
const guardedStorage: SessionStorage = {
  save: () => Promise.reject(new Error('Selecting a Pin must not save')),
  load: () => Promise.reject(new Error('Selecting a Pin must not load')),
  restoreBackup: () => Promise.reject(new Error('Selecting a Pin must not restore')),
  readAsset: () => Promise.reject(new Error('Selecting a Pin must not read assets')),
  attachAsset: () => Promise.reject(new Error('Selecting a Pin must not copy assets')),
  homeDir: () => Promise.reject(new Error('Selecting a Pin must not resolve the home folder')),
  listCampaignDir: () => Promise.reject(new Error('Selecting a Pin must not browse folders')),
  lastCampaignDir: () => Promise.reject(new Error('Selecting a Pin must not read preferences')),
  rememberCampaignDir: () => Promise.reject(new Error('Selecting a Pin must not write preferences')),
};

const rasterSource: RasterSource = { kind: 'single-image', load: () => new Promise(() => undefined) };

function renderCampaign() {
  const state = useAppStore.getState();
  useAppStore.setState({
    campaign: F0,
    ui: { ...state.ui, activeMapId: ACTIVE_MAP.id },
    status: { ...state.status, dir: '/campaign' },
  });
  const fake = fakeMapSurface([PIN_ON_ACTIVE_MAP]);
  vi.spyOn(mapSurface, 'createLeafletMapSurface').mockImplementation(fake.createSurface);
  render(<App storage={guardedStorage} rasterSource={rasterSource} onQuit={() => undefined} />);
  return fake;
}

beforeEach(resetStore);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('App Pin selection', () => {
  it('AX1 echoes a clicked Pin in the inspector and selects it without touching the Campaign', () => {
    const fake = renderCampaign();
    const sessionBefore = useAppStore.getState();
    const onPick = fake.spies.onPinPick.mock.calls[0]?.[0];
    if (onPick === undefined) throw new Error('the seam was never asked for picks');

    act(() => {
      onPick(PIN_ON_ACTIVE_MAP);
    });

    expect(useAppStore.getState().ui.selection).toEqual([PIN_ON_ACTIVE_MAP.id]);
    expect(useAppStore.getState().campaign).toBe(sessionBefore.campaign);
    expect(useAppStore.getState().status).toBe(sessionBefore.status);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(useAppStore.getState().undo).toBe(sessionBefore.undo);
    expect(useAppStore.getState().deletionSession).toBe(sessionBefore.deletionSession);

    const inspector = within(screen.getByLabelText('Inspector'));
    expect(inspector.getByRole('heading', { name: PIN_ON_ACTIVE_MAP.name })).toBeTruthy();
    expect(fake.spies.focusPin).toHaveBeenLastCalledWith(PIN_ON_ACTIVE_MAP.id);
  });

  it('AX2 selects the browsed Pin on Enter and clears it on Escape', () => {
    renderCampaign();
    const proxy = screen.getByRole('button', { name: 'Browse pins' });

    fireEvent.keyDown(proxy, { key: 'ArrowRight' });
    fireEvent.keyDown(proxy, { key: 'Enter' });
    expect(useAppStore.getState().ui.selection).toEqual([PIN_ON_ACTIVE_MAP.id]);

    fireEvent.keyDown(proxy, { key: 'Escape' });
    expect(useAppStore.getState().ui.selection).toEqual([]);
    expect(screen.getByText('Pin details will appear here.')).toBeTruthy();
    expect(useAppStore.getState().status.dirty).toBe(false);
  });

  it('AX3 ignores a Pin that the Campaign does not contain', () => {
    const fake = renderCampaign();
    const onPick = fake.spies.onPinPick.mock.calls[0]?.[0];
    if (onPick === undefined) throw new Error('the seam was never asked for picks');

    act(() => {
      onPick({ ...PIN_ON_ACTIVE_MAP, id: '99999999-9999-4999-8999-999999999999' });
    });

    expect(useAppStore.getState().ui.selection).toEqual([]);
  });
});
