// @vitest-environment jsdom
/**
 * Pin authoring on the Map (pp-00019): cases AU1–AU9 (docs/design/viewport-testing.md).
 *
 * The gestures come from the Viewport Seam (faked here, see `fakeMapSurface`).
 * Each case plays one gesture, then checks what the store now holds. Overlays
 * only ever change the Campaign through commands; Escape changes nothing.
 *
 * Lives under tests/ because seeding the store needs `setState`, which the
 * src/ui lint gate forbids for components.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDeletionSession } from '../../src/store/deletionSession.js';
import { useAppStore, type Marker } from '../../src/store/index.js';
import * as mapSurface from '../../src/viewport/leafletMapSurface.js';
import type { RasterSource } from '../../src/viewport/RasterSource.js';
import { App } from '../../src/ui/App.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';
import { fakeMapSurface, FAKE_VIEW_CENTRE } from '../support/fakeMapSurface.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';
import { resetStore } from '../support/resetStore.js';

const F0 = generateF0();
const ACTIVE_MAP = must(F0.maps[0], 'Map');
const FIRST_PIN = must(F0.markers[0], 'Pin');
const SECOND_PIN = must(F0.markers[1], 'Pin');
const THIRD_PIN = must(F0.markers[2], 'Pin');
const ATTACHED_PANEL = must(F0.panels.find((panel) => FIRST_PIN.panelIds.includes(panel.id)), 'panel');
const PIN_ON_ACTIVE_MAP = must(F0.markers.find((marker) => marker.mapId === ACTIVE_MAP.id), 'Pin');
const rasterSource: RasterSource = { kind: 'single-image', load: () => new Promise(() => undefined) };

function renderCampaign(cursorScript: readonly Marker[] = []) {
  const state = useAppStore.getState();
  useAppStore.setState({
    campaign: F0,
    deletionSession: startDeletionSession(F0),
    ui: { ...state.ui, activeMapId: ACTIVE_MAP.id, selection: [] },
    status: { ...state.status, dir: '/campaign' },
  });
  const fake = fakeMapSurface(cursorScript);
  vi.spyOn(mapSurface, 'createLeafletMapSurface').mockImplementation(fake.createSurface);
  render(<App storage={createInMemoryStorageClient()} rasterSource={rasterSource} onQuit={() => undefined} />);
  return fake;
}

/** The listener the UI registered with the seam, so a test can play the gesture. */
function registeredListener<Listener>(calls: readonly (readonly [Listener, ...unknown[]])[]): Listener {
  const listener = calls[0]?.[0];
  if (listener === undefined) throw new Error('the seam was never asked for this gesture');
  return listener;
}

function markerNamed(name: string) {
  return useAppStore.getState().campaign?.markers.find((marker) => marker.name === name);
}

beforeEach(resetStore);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Pin authoring on the Map', () => {
  it('AU1 a double-click opens the editor and Enter adds the Pin with the typed name and category', () => {
    const fake = renderCampaign();
    const countBefore = useAppStore.getState().campaign?.markers.length ?? 0;

    act(() => {
      registeredListener(fake.spies.onDoubleClick.mock.calls)({ x: 120, y: 80 });
    });
    const editor = screen.getByRole('dialog', { name: 'Pin details' });
    const name = within(editor).getByRole('textbox');
    fireEvent.change(name, { target: { value: 'The Old Mill' } });
    fireEvent.change(within(editor).getByRole('combobox'), { target: { value: 'quest' } });
    fireEvent.keyDown(name, { key: 'Enter' });

    const added = markerNamed('The Old Mill');
    expect(added?.category).toBe('quest');
    expect(added?.geometry).toEqual({ type: 'point', x: 120, y: 80 });
    expect(added?.mapId).toBe(ACTIVE_MAP.id);
    expect(useAppStore.getState().campaign?.markers).toHaveLength(countBefore + 1);
    expect(useAppStore.getState().ui.selection).toEqual([added?.id]);
    expect(useAppStore.getState().status.dirty).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Pin details' })).toBeNull();
  });

  it('AU2 Escape in the editor cancels: no Pin is added and nothing is dirtied', () => {
    const fake = renderCampaign();
    const countBefore = useAppStore.getState().campaign?.markers.length ?? 0;

    act(() => {
      registeredListener(fake.spies.onDoubleClick.mock.calls)({ x: 120, y: 80 });
    });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Discarded' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });

    expect(markerNamed('Discarded')).toBeUndefined();
    expect(useAppStore.getState().campaign?.markers).toHaveLength(countBefore);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Pin details' })).toBeNull();
  });

  it('AU3 Enter with a blank name does not add a Pin', () => {
    const fake = renderCampaign();

    act(() => {
      registeredListener(fake.spies.onDoubleClick.mock.calls)({ x: 120, y: 80 });
    });
    const name = screen.getByRole('textbox');
    fireEvent.change(name, { target: { value: '   ' } });
    fireEvent.keyDown(name, { key: 'Enter' });

    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(screen.getByRole('dialog', { name: 'Pin details' })).toBeTruthy();
  });

  it('AU4 "Add Pin" opens the editor at the centre of the view', () => {
    renderCampaign();

    fireEvent.click(screen.getByRole('button', { name: 'Add Pin' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Centre Pin' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });

    expect(markerNamed('Centre Pin')?.geometry).toEqual({
      type: 'point',
      x: FAKE_VIEW_CENTRE.x,
      y: FAKE_VIEW_CENTRE.y,
    });
  });

  it('AU5 the Pin menu toggles player visibility and the change is a command (undoable)', () => {
    const fake = renderCampaign();

    act(() => {
      registeredListener(fake.spies.onContextMenu.mock.calls)(FIRST_PIN, { x: 40, y: 40 });
    });
    const menu = screen.getByRole('menu', { name: `${FIRST_PIN.name} actions` });
    // FIRST_PIN is player-visible in F0, so the menu offers to hide it.
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Hide from players' }));

    expect(markerNamed(FIRST_PIN.name)?.playerVisible).toBe(false);
    expect(useAppStore.getState().undo.past).toHaveLength(1);
    expect(useAppStore.getState().status.dirty).toBe(true);

    useAppStore.getState().undoCommand();
    expect(markerNamed(FIRST_PIN.name)?.playerVisible).toBe(true);
  });

  it('AU6 renaming through the menu changes name and category; Escape closes the menu unchanged', () => {
    const fake = renderCampaign();

    act(() => {
      registeredListener(fake.spies.onContextMenu.mock.calls)(SECOND_PIN, { x: 40, y: 40 });
    });
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(useAppStore.getState().status.dirty).toBe(false);

    act(() => {
      registeredListener(fake.spies.onContextMenu.mock.calls)(SECOND_PIN, { x: 40, y: 40 });
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename or recategorize' }));
    const editor = screen.getByRole('dialog', { name: 'Pin details' });
    const name = within(editor).getByRole('textbox');
    fireEvent.change(name, { target: { value: 'Renamed Pin' } });
    fireEvent.change(within(editor).getByRole('combobox'), { target: { value: 'npc' } });
    fireEvent.keyDown(name, { key: 'Enter' });

    const renamed = useAppStore.getState().campaign?.markers.find((marker) => marker.id === SECOND_PIN.id);
    expect(renamed?.name).toBe('Renamed Pin');
    expect(renamed?.category).toBe('npc');
  });

  it('AU7 the delete dialog lists attached panels and Event Links; Cancel changes nothing', () => {
    const fake = renderCampaign();

    act(() => {
      registeredListener(fake.spies.onContextMenu.mock.calls)(FIRST_PIN, { x: 40, y: 40 });
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));

    const dialog = screen.getByRole('alertdialog', { name: `Delete ${FIRST_PIN.name}?` });
    expect(within(dialog).getByText(ATTACHED_PANEL.title)).toBeTruthy();
    const firstLink = must(F0.journalLinks.find((link) => link.fromId === FIRST_PIN.id), 'Event Link');
    expect(within(dialog).getByText(new RegExp(firstLink.label))).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(markerNamed(FIRST_PIN.name)).toBeDefined();
    expect(useAppStore.getState().status.dirty).toBe(false);
  });

  it('AU8 confirming a delete removes the Pin and its Event Links, and undo restores both', () => {
    const fake = renderCampaign();

    act(() => {
      registeredListener(fake.spies.onContextMenu.mock.calls)(FIRST_PIN, { x: 40, y: 40 });
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Pin' }));

    expect(markerNamed(FIRST_PIN.name)).toBeUndefined();
    expect(useAppStore.getState().campaign?.journalLinks.some((link) => link.fromId === FIRST_PIN.id)).toBe(false);
    expect(useAppStore.getState().status.dirty).toBe(true);

    useAppStore.getState().undoCommand();

    expect(markerNamed(FIRST_PIN.name)).toBeDefined();
    expect(useAppStore.getState().campaign?.journalLinks).toEqual(F0.journalLinks);
    expect(useAppStore.getState().campaign?.markers.find((marker) => marker.id === THIRD_PIN.id)).toBeDefined();
  });
  it('AU10 opening the Pin menu moves focus into it, so Escape closes the menu and not the Map', () => {
    const fake = renderCampaign();

    act(() => {
      registeredListener(fake.spies.onContextMenu.mock.calls)(FIRST_PIN, { x: 40, y: 40 });
    });
    const menu = screen.getByRole('menu', { name: `${FIRST_PIN.name} actions` });
    expect(menu.contains(document.activeElement)).toBe(true);

    // Key presses go to the focused element, as they do in the app.
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });

    expect(screen.queryByRole('menu')).toBeNull();
    expect(useAppStore.getState().ui.selection).toEqual([]);
  });

  it('AU12 the context-menu key on the Browse pins proxy opens the cursor Pin menu', () => {
    renderCampaign([PIN_ON_ACTIVE_MAP]);
    const proxy = screen.getByRole('button', { name: 'Browse pins' });
    proxy.focus();
    fireEvent.keyDown(proxy, { key: 'ArrowRight' });

    fireEvent.keyDown(proxy, { key: 'ContextMenu' });
    expect(screen.getByRole('menu', { name: `${PIN_ON_ACTIVE_MAP.name} actions` })).toBeTruthy();

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.keyDown(proxy, { key: 'F10', shiftKey: true });
    expect(screen.getByRole('menu', { name: `${PIN_ON_ACTIVE_MAP.name} actions` })).toBeTruthy();
  });

  it('AU13 arrow keys move between items in the Pin menu', () => {
    const fake = renderCampaign();

    act(() => {
      registeredListener(fake.spies.onContextMenu.mock.calls)(FIRST_PIN, { x: 40, y: 40 });
    });
    const menu = screen.getByRole('menu', { name: `${FIRST_PIN.name} actions` });
    const items = within(menu).getAllByRole('menuitem');
    expect(document.activeElement).toBe(items[0]);

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' });
    expect(document.activeElement).toBe(items[items.length - 1]);
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[items.length - 2]);
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' });
    expect(document.activeElement).toBe(items[0]);
  });

  it('AU11 the editor\'s visibility box writes playerVisible on create and on rename', () => {
    const fake = renderCampaign();

    act(() => {
      registeredListener(fake.spies.onDoubleClick.mock.calls)({ x: 120, y: 80 });
    });
    const created = within(screen.getByRole('dialog', { name: 'Pin details' }));
    fireEvent.change(created.getByRole('textbox'), { target: { value: 'Open Gate' } });
    fireEvent.click(created.getByRole('checkbox', { name: 'Visible to players' }));
    fireEvent.keyDown(created.getByRole('textbox'), { key: 'Enter' });
    expect(markerNamed('Open Gate')?.playerVisible).toBe(true);

    // Renaming with the box cleared writes an explicit false.
    act(() => {
      registeredListener(fake.spies.onContextMenu.mock.calls)(must(markerNamed('Open Gate'), 'Pin'), { x: 40, y: 40 });
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename or recategorize' }));
    const editor = within(screen.getByRole('dialog', { name: 'Pin details' }));
    expect(editor.getByRole<HTMLInputElement>('checkbox', { name: 'Visible to players' }).checked).toBe(true);
    fireEvent.click(editor.getByRole('checkbox', { name: 'Visible to players' }));
    fireEvent.keyDown(editor.getByRole('textbox'), { key: 'Enter' });
    expect(markerNamed('Open Gate')?.playerVisible).toBe(false);
  });
});

describe('Pin drag on the Map', () => {
  it('AU9 a finished drag dispatches one move to the snapped position', () => {
    const fake = renderCampaign();

    act(() => {
      registeredListener(fake.spies.onPinDrag.mock.calls)({
        pinId: SECOND_PIN.id,
        to: { x: 300, y: 250 },
        snappedTo: null,
      });
    });

    const moved = useAppStore.getState().campaign?.markers.find((marker) => marker.id === SECOND_PIN.id);
    expect(moved?.geometry).toEqual({ type: 'point', x: 300, y: 250 });
    expect(useAppStore.getState().undo.past).toHaveLength(1);
  });


  it('AU14 PinEditor commits on Delete key', () => {
    const fake = renderCampaign();
    act(() => {
      registeredListener(fake.spies.onDoubleClick.mock.calls)({ x: 120, y: 80 });
    });
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Delete Key Pin' } });
    fireEvent.keyDown(input, { key: 'Delete' });
    expect(markerNamed('Delete Key Pin')?.geometry).toEqual({ type: 'point', x: 120, y: 80 });
  });

  it('AU15 PinMenu triggers delete on Delete key', () => {
    const fake = renderCampaign();
    act(() => {
      registeredListener(fake.spies.onContextMenu.mock.calls)(FIRST_PIN, { x: 40, y: 40 });
    });
    const menu = screen.getByRole('menu', { name: `${FIRST_PIN.name} actions` });
    const firstItem = within(menu).getByRole('menuitem', { name: 'Rename or recategorize' });
    fireEvent.keyDown(firstItem, { key: 'Delete' });
    expect(screen.getByRole('alertdialog', { name: `Delete ${FIRST_PIN.name}?` })).toBeTruthy();
  });
});
