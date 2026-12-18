// @vitest-environment jsdom
/**
 * Undo/redo controls and save status (pp-00019): cases UO1–UO4
 * (docs/design/viewport-testing.md).
 *
 * The top-bar buttons and Ctrl/Cmd+Z drive the one GM stack in the store, and
 * the status banner makes a dirty or failed save visible to the GM.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDeletionSession } from '../../src/store/deletionSession.js';
import { useAppStore } from '../../src/store/index.js';
import * as mapSurface from '../../src/viewport/leafletMapSurface.js';
import type { RasterSource } from '../../src/viewport/RasterSource.js';
import { App } from '../../src/ui/App.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';
import { fakeMapSurface } from '../support/fakeMapSurface.js';
import {
  createInMemoryStorageClient,
  type InMemoryStorageClient,
} from '../support/InMemoryStorageClient.js';
import { resetStore } from '../support/resetStore.js';

const F0 = generateF0();
const ACTIVE_MAP = must(F0.maps[0], 'Map');
const PIN = must(F0.markers.find((marker) => marker.mapId === ACTIVE_MAP.id), 'Pin');
const DIR = '/campaigns/barovia';
const rasterSource: RasterSource = { kind: 'single-image', load: () => new Promise(() => undefined) };

function renderCampaign(storage: InMemoryStorageClient = createInMemoryStorageClient()) {
  useAppStore.setState({
    campaign: F0,
    deletionSession: startDeletionSession(F0),
    ui: { activeMapId: ACTIVE_MAP.id, selection: [], lookup: { open: false, query: '' } },
    status: { ...useAppStore.getState().status, dir: DIR },
  });
  const fake = fakeMapSurface();
  vi.spyOn(mapSurface, 'createLeafletMapSurface').mockImplementation(fake.createSurface);
  render(<App storage={storage} rasterSource={rasterSource} onQuit={() => undefined} />);
  return { fake, storage };
}

function registeredListener<Listener>(calls: readonly (readonly [Listener, ...unknown[]])[]): Listener {
  const listener = calls[0]?.[0];
  if (listener === undefined) throw new Error('the seam was never asked for this gesture');
  return listener;
}

function pinGeometry() {
  return useAppStore.getState().campaign?.markers.find((marker) => marker.id === PIN.id)?.geometry;
}

beforeEach(resetStore);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Undo/redo controls and save status', () => {
  it('UO1 the Undo and Redo buttons drive the GM stack and reflect what is available', () => {
    renderCampaign();
    const undo = screen.getByRole('button', { name: 'Undo' });
    const redo = screen.getByRole('button', { name: 'Redo' });
    expect(undo).toHaveProperty('disabled', true);
    expect(redo).toHaveProperty('disabled', true);

    act(() => {
      useAppStore.getState().dispatch({ type: 'movePin', pinId: PIN.id, to: { x: 10, y: 20 } });
    });
    expect(undo).toHaveProperty('disabled', false);
    expect(redo).toHaveProperty('disabled', true);

    fireEvent.click(undo);
    expect(pinGeometry()).toEqual(PIN.geometry);
    expect(undo).toHaveProperty('disabled', true);
    expect(redo).toHaveProperty('disabled', false);

    fireEvent.click(redo);
    expect(pinGeometry()).toEqual({ type: 'point', x: 10, y: 20 });
    expect(redo).toHaveProperty('disabled', true);
  });

  it('UO2 Ctrl/Cmd+Z undoes and Ctrl/Cmd+Shift+Z or Ctrl+Y redoes', () => {
    renderCampaign();
    act(() => {
      useAppStore.getState().dispatch({ type: 'movePin', pinId: PIN.id, to: { x: 10, y: 20 } });
    });

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(pinGeometry()).toEqual(PIN.geometry);

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(pinGeometry()).toEqual({ type: 'point', x: 10, y: 20 });

    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(pinGeometry()).toEqual(PIN.geometry);

    fireEvent.keyDown(window, { key: 'y', ctrlKey: true });
    expect(pinGeometry()).toEqual({ type: 'point', x: 10, y: 20 });
  });

  it('UO3 Ctrl/Cmd+Z inside a text field leaves the GM stack alone', () => {
    const { fake } = renderCampaign();
    act(() => {
      useAppStore.getState().dispatch({ type: 'movePin', pinId: PIN.id, to: { x: 10, y: 20 } });
    });
    act(() => {
      registeredListener(fake.spies.onDoubleClick.mock.calls)({ x: 120, y: 80 });
    });
    const input = screen.getByRole('textbox');
    input.focus();

    fireEvent.keyDown(input, { key: 'z', ctrlKey: true });

    expect(pinGeometry()).toEqual({ type: 'point', x: 10, y: 20 });
  });

  it('UO4 a failed save shows a persistent alert; a later successful save clears it', async () => {
    const storage = createInMemoryStorageClient();
    renderCampaign(storage);
    act(() => {
      useAppStore.getState().dispatch({ type: 'updatePin', pinId: PIN.id, patch: { name: 'Renamed' } });
    });
    expect(screen.getByRole('status').textContent).toBe('Unsaved changes');

    storage.failWith({ kind: 'Transport', detail: 'disk full' }, 1);
    await act(async () => {
      expect(await useAppStore.getState().saveNow(DIR, storage)).toBe('failed');
    });
    expect(screen.getByRole('alert').textContent).toContain('Could not save');
    expect(screen.queryByRole('status')).toBeNull();

    await act(async () => {
      expect(await useAppStore.getState().saveNow(DIR, storage)).toBe('saved');
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
