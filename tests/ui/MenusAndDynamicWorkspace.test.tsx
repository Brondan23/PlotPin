// @vitest-environment jsdom
/**
 * Menus, icons, Quick Lookup, Map HUD, Status Bar and dynamic Inspector workspace.
 *
 * Exercises the upgraded authoring shell end-to-end against the real store and
 * fake MapSurface: Campaign dropdown menu, Ctrl+S save, Campaign switcher modal,
 * Keyboard Shortcuts dialog, Quick Lookup (Ctrl+K) across Maps/Pins/Notes,
 * Inspector Pin Directory + direct Pin property editing + Event Links navigation,
 * collapsible dock, and Viewport HUD zoom/reset controls.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDeletionSession } from '../../src/store/deletionSession.js';
import { useAppStore, type CampaignDoc, type Marker } from '../../src/store/index.js';
import * as mapSurface from '../../src/viewport/leafletMapSurface.js';
import type { RasterSource } from '../../src/viewport/RasterSource.js';
import { App } from '../../src/ui/App.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';
import { SECOND_MAP, TWO_MAP_CAMPAIGN } from '../fixtures/twoMapCampaign.js';
import { fakeMapSurface } from '../support/fakeMapSurface.js';
import {
  createInMemoryStorageClient,
  type InMemoryStorageClient,
} from '../support/InMemoryStorageClient.js';
import { resetStore } from '../support/resetStore.js';

const F0 = generateF0();
const FIRST_MAP = must(F0.maps[0], 'first Map');
const FIRST_PIN = must(F0.markers[0], 'first Pin');
const SECOND_MAP_PIN: Marker = {
  ...must(F0.markers[1], 'template Pin'),
  id: '77777777-7777-4777-8777-777777777777',
  mapId: SECOND_MAP.id,
  name: 'Amber Watchtower',
  category: 'quest',
  playerVisible: false,
};
const MULTI_MAP_DOC: CampaignDoc = {
  ...TWO_MAP_CAMPAIGN,
  markers: [...F0.markers, SECOND_MAP_PIN],
};
const DIR = '/campaigns/barovia';
const rasterSource: RasterSource = { kind: 'single-image', load: () => new Promise(() => undefined) };

function renderWorkspace(options: {
  doc?: CampaignDoc;
  storage?: InMemoryStorageClient;
  onQuit?: () => void;
} = {}) {
  const doc = options.doc ?? MULTI_MAP_DOC;
  const storage = options.storage ?? createInMemoryStorageClient();
  const onQuit = options.onQuit ?? vi.fn();
  const state = useAppStore.getState();
  useAppStore.setState({
    campaign: doc,
    deletionSession: startDeletionSession(doc),
    ui: { ...state.ui, activeMapId: FIRST_MAP.id, selection: [], lookup: { open: false, query: '' } },
    status: { ...state.status, dir: DIR, dirty: false, saving: 'idle', lastSavedAt: null },
  });
  const fake = fakeMapSurface(doc.markers.filter((marker) => marker.mapId === FIRST_MAP.id));
  vi.spyOn(mapSurface, 'createLeafletMapSurface').mockImplementation(fake.createSurface);
  const view = render(<App storage={storage} rasterSource={rasterSource} onQuit={onQuit} />);
  return { ...view, fake, storage, onQuit };
}


function queueSwitchTarget(storage: InMemoryStorageClient): void {
  storage.queueHomeDir('/campaigns');
  storage.queueCampaignDir([
    { name: 'barovia', isCampaign: true, campaignName: 'Barovia' },
    { name: 'next-world', isCampaign: true, campaignName: 'Next World' },
  ]);
}

async function openNextWorld(dialog: HTMLElement): Promise<void> {
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Open Campaign Next World' }));
}

beforeEach(resetStore);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Campaign menu and global studio shortcuts', () => {
  it('navigates the Campaign menu with keyboard arrows, opens Shortcuts dialog, saves now, and quits', async () => {
    const storage = createInMemoryStorageClient();
    const onQuit = vi.fn();
    renderWorkspace({ storage, onQuit });

    act(() => {
      useAppStore.getState().dispatch({
        type: 'updatePin',
        pinId: FIRST_PIN.id,
        patch: { name: 'Edited Village' },
      });
    });
    expect(useAppStore.getState().status.dirty).toBe(true);

    const trigger = screen.getByRole('button', { name: 'Campaign menu' });
    fireEvent.click(trigger);

    const menu = screen.getByRole('menu', { name: 'Campaign menu' });
    const items = within(menu).getAllByRole('menuitem');
    expect(items.length).toBeGreaterThanOrEqual(4);
    expect(document.activeElement).toBe(items[0]);

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);

    // Save Campaign now persists pending edits immediately.
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Save Campaign now/i }));
    await waitFor(() => {
      expect(storage.calls).toHaveLength(1);
    });
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(screen.queryByRole('menu', { name: 'Campaign menu' })).toBeNull();

    // Pressing '?' outside fields opens the Keyboard Shortcuts dialog; Escape closes it.
    fireEvent.keyDown(window, { key: '?' });
    const shortcutsDialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(shortcutsDialog).getByText(/Double-click/i)).toBeTruthy();
    expect(within(shortcutsDialog).getByText('Quick lookup across Pins, Notes & Maps')).toBeTruthy();
    expect(within(shortcutsDialog).getByText('Undo last Pin or Note command')).toBeTruthy();
    fireEvent.keyDown(shortcutsDialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();

    // Quit PlotPin invokes onQuit.
    fireEvent.click(screen.getByRole('button', { name: 'Campaign menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Quit PlotPin/i }));
    expect(onQuit).toHaveBeenCalledTimes(1);
  });

  it('allows opening another Campaign folder from the Campaign menu while one is already open', async () => {
    const storage = createInMemoryStorageClient();
    renderWorkspace({ storage });

    queueSwitchTarget(storage);
    fireEvent.click(screen.getByRole('button', { name: 'Campaign menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Open Campaign folder/i }));

    const dialog = screen.getByRole('dialog', { name: 'Open a Campaign' });
    storage.queueLoad({
      kind: 'loaded',
      json: JSON.stringify(F0),
      warnings: [],
      lock: { state: 'none' },
    });
    await openNextWorld(dialog);

    await waitFor(() => {
      expect(storage.loadCalls).toContain('/campaigns/next-world');
    });
    expect(screen.queryByRole('dialog', { name: 'Open a Campaign' })).toBeNull();
  });

  it('flushes pending autosave before switching to another Campaign', async () => {
    const storage = createInMemoryStorageClient();
    renderWorkspace({ storage });

    act(() => {
      useAppStore.getState().dispatch({
        type: 'updatePin',
        pinId: FIRST_PIN.id,
        patch: { name: 'Pending Switch Edit' },
      });
    });
    expect(useAppStore.getState().status.dirty).toBe(true);

    queueSwitchTarget(storage);
    fireEvent.click(screen.getByRole('button', { name: 'Campaign menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Open Campaign folder/i }));
    const dialog = screen.getByRole('dialog', { name: 'Open a Campaign' });
    storage.queueLoad({
      kind: 'loaded',
      json: JSON.stringify(F0),
      warnings: [],
      lock: { state: 'none' },
    });
    await openNextWorld(dialog);

    await waitFor(() => {
      expect(storage.loadCalls).toContain('/campaigns/next-world');
    });
    expect(storage.calls).toHaveLength(1);
    expect(storage.calls[0]?.dir).toBe(DIR);
    expect(storage.calls[0]?.json).toContain('Pending Switch Edit');
  });

  it('keeps the current Campaign open when pending edits cannot be saved before switching', async () => {
    const storage = createInMemoryStorageClient();
    renderWorkspace({ storage });

    act(() => {
      useAppStore.getState().dispatch({
        type: 'updatePin',
        pinId: FIRST_PIN.id,
        patch: { name: 'Must Not Vanish' },
      });
    });
    storage.failWith({ kind: 'Transport', detail: 'disk full' }, 1);

    queueSwitchTarget(storage);
    fireEvent.click(screen.getByRole('button', { name: 'Campaign menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Open Campaign folder/i }));
    const dialog = screen.getByRole('dialog', { name: 'Open a Campaign' });
    storage.queueLoad({
      kind: 'loaded',
      json: JSON.stringify(F0),
      warnings: [],
      lock: { state: 'none' },
    });
    await openNextWorld(dialog);

    await waitFor(() => {
      expect(within(dialog).getByRole('alert').textContent).toMatch(/could not save/i);
    });
    expect(storage.loadCalls).toEqual([]);
    expect(useAppStore.getState().status.dir).toBe(DIR);
    expect(
      useAppStore.getState().campaign?.markers.find((marker) => marker.id === FIRST_PIN.id)?.name,
    ).toBe('Must Not Vanish');
  });

  it('keeps Quick Lookup and Map chrome off the recovery surface', () => {
    renderWorkspace();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Quick lookup' })).toBeTruthy();

    act(() => {
      useAppStore.setState((state) => ({
        status: {
          ...state.status,
          recovery: { kind: 'failed', dir: '/campaigns/broken', detail: 'disk unreadable' },
        },
      }));
    });

    expect(useAppStore.getState().ui.lookup.open).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Quick lookup' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Quick lookup' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add Pin' })).toBeNull();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.queryByRole('dialog', { name: 'Quick lookup' })).toBeNull();
    expect(useAppStore.getState().ui.lookup.open).toBe(false);
  });

  it('saves immediately on Ctrl+S when a Campaign has unsaved changes', async () => {
    const storage = createInMemoryStorageClient();
    renderWorkspace({ storage });

    act(() => {
      useAppStore.getState().dispatch({
        type: 'updatePin',
        pinId: FIRST_PIN.id,
        patch: { name: 'Quick Saved Pin' },
      });
    });

    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => {
      expect(storage.calls).toHaveLength(1);
    });
    expect(useAppStore.getState().status.dirty).toBe(false);
  });
});

describe('Quick Lookup command palette (Ctrl+K)', () => {
  it('opens via Ctrl+K, filters across Maps, Pins, and Notes, and jumps to a cross-Map Pin in 3 interactions', () => {
    renderWorkspace();

    // Interaction 1: Ctrl+K
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const dialog = screen.getByRole('dialog', { name: 'Quick lookup' });
    const searchInput = within(dialog).getByRole('searchbox', { name: 'Search Campaign' });
    expect(searchInput.getAttribute('placeholder')).toBe('Search Pins, Notes, or Maps…');

    // Interaction 2: type query matching SECOND_MAP_PIN
    fireEvent.change(searchInput, { target: { value: 'Amber Watchtower' } });

    // Interaction 3: Enter selects the top match
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(useAppStore.getState().ui.activeMapId).toBe(SECOND_MAP.id);
    expect(useAppStore.getState().ui.selection).toEqual([SECOND_MAP_PIN.id]);
    expect(useAppStore.getState().ui.lookup.open).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Quick lookup' })).toBeNull();
  });

  it('PN9 deletes a note directly from Quick Lookup after confirmation and leaves the palette open', () => {
    renderWorkspace();
    const attachedPanel = must(
      F0.panels.find((panel) => FIRST_PIN.panelIds.includes(panel.id)),
      'attached note',
    );

    fireEvent.click(screen.getByRole('button', { name: /Quick lookup/i }));
    const dialog = screen.getByRole('dialog', { name: 'Quick lookup' });
    fireEvent.click(within(dialog).getByRole('tab', { name: /Notes/i }));
    const searchInput = within(dialog).getByRole('searchbox', { name: 'Search Campaign' });

    fireEvent.click(within(dialog).getByRole('button', { name: `Delete ${attachedPanel.title}` }));
    let confirm = screen.getByRole('alertdialog', { name: `Delete ${attachedPanel.title}?` });
    fireEvent.keyDown(confirm, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Quick lookup' })).toBeTruthy();
    expect(document.activeElement).toBe(searchInput);
    expect(useAppStore.getState().campaign?.panels.some((panel) => panel.id === attachedPanel.id)).toBe(true);
    expect(useAppStore.getState().status.dirty).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: `Delete ${attachedPanel.title}` }));
    confirm = screen.getByRole('alertdialog', { name: `Delete ${attachedPanel.title}?` });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete Note' }));

    expect(useAppStore.getState().campaign?.panels.some((panel) => panel.id === attachedPanel.id)).toBe(false);
    expect(
      useAppStore.getState().campaign?.markers.find((marker) => marker.id === FIRST_PIN.id)?.panelIds,
    ).not.toContain(attachedPanel.id);
    expect(useAppStore.getState().ui.lookup.open).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Quick lookup' })).toBeTruthy();
    expect(document.activeElement).toBe(searchInput);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: `Delete ${attachedPanel.title}` })).toBeNull();

    act(() => {
      useAppStore.getState().undoCommand();
    });
    expect(useAppStore.getState().campaign?.panels.find((panel) => panel.id === attachedPanel.id)).toEqual(
      attachedPanel,
    );
    expect(
      useAppStore.getState().campaign?.markers.find((marker) => marker.id === FIRST_PIN.id)?.panelIds,
    ).toContain(attachedPanel.id);
  });

  it('opens a Note inside the owning Pin Inspector from Quick Lookup and saves edited and new notes', () => {
    renderWorkspace();
    const attachedPanel = must(
      F0.panels.find((panel) => FIRST_PIN.panelIds.includes(panel.id)),
      'attached note',
    );

    fireEvent.click(screen.getByRole('button', { name: /Quick lookup/i }));
    const dialog = screen.getByRole('dialog', { name: 'Quick lookup' });
    fireEvent.click(within(dialog).getByRole('tab', { name: /Notes/i }));

    const searchInput = within(dialog).getByRole('searchbox', { name: 'Search Campaign' });
    fireEvent.change(searchInput, { target: { value: attachedPanel.title } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(useAppStore.getState().ui.selection).toEqual([FIRST_PIN.id]);
    expect(screen.getByRole('region', { name: `Read ${attachedPanel.title}` })).toBeTruthy();
    expect(screen.queryByLabelText('Note title')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));
    expect(screen.getByLabelText('Note title')).toHaveProperty('value', attachedPanel.title);
    fireEvent.change(screen.getByLabelText('Note title'), { target: { value: 'Edited from lookup' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    expect(screen.getByRole('region', { name: 'Read Edited from lookup' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'New Note' }));
    fireEvent.change(screen.getByLabelText('Note title'), { target: { value: 'Fresh note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    expect(screen.getByRole('region', { name: 'Read Fresh note' })).toBeTruthy();
  });
});

describe('Dynamic Inspector, Pin Directory, Event Links, and Map Controls HUD', () => {
  it('filters Pins in the Map Pin Directory when no Pin is selected and selects a Pin on click', () => {
    const { fake } = renderWorkspace();
    const inspector = within(screen.getByLabelText('Inspector'));

    expect(inspector.getByText('Pin details will appear here.')).toBeTruthy();

    // The icon key teaches the four Pin shapes now that colour no longer does.
    const legend = inspector.getByRole('list', { name: 'Pin types' });
    expect(within(legend).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Location',
      'NPC',
      'Quest',
      'Secret',
    ]);

    // Filter by searchbox inside the directory
    const filterBox = inspector.getByRole('searchbox', { name: 'Filter Pins' });
    fireEvent.change(filterBox, { target: { value: FIRST_PIN.name } });

    const pinButton = inspector.getByRole('button', { name: new RegExp(`Select ${FIRST_PIN.name}`, 'i') });
    fireEvent.click(pinButton);

    expect(useAppStore.getState().ui.selection).toEqual([FIRST_PIN.id]);
    expect(fake.spies.focusPin).toHaveBeenLastCalledWith(FIRST_PIN.id);
  });

  it('edits category, player visibility, and name directly in the Inspector and navigates Event Links', () => {
    renderWorkspace();
    act(() => {
      useAppStore.getState().selectPin(FIRST_PIN.id);
    });

    const inspector = within(screen.getByLabelText('Inspector'));
    expect(inspector.getByRole('heading', { name: FIRST_PIN.name })).toBeTruthy();

    // Change category directly via category chip
    expect(inspector.getByRole('button', { name: 'Set category to Secret' })).toBeTruthy();
    expect(inspector.queryByRole('button', { name: 'Set category to Note' })).toBeNull();
    const nextCategory = FIRST_PIN.category === 'quest' ? 'Secret' : 'Quest';
    const expectedCategoryCode = FIRST_PIN.category === 'quest' ? 'note' : 'quest';
    fireEvent.click(inspector.getByRole('button', { name: `Set category to ${nextCategory}` }));
    expect(
      useAppStore.getState().campaign?.markers.find((m) => m.id === FIRST_PIN.id)?.category,
    ).toBe(expectedCategoryCode);

    // Toggle player visibility directly in Inspector
    const wasVisible = FIRST_PIN.playerVisible === true;
    fireEvent.click(inspector.getByRole('button', { name: /Toggle player visibility/i }));
    expect(
      useAppStore.getState().campaign?.markers.find((m) => m.id === FIRST_PIN.id)?.playerVisible,
    ).toBe(!wasVisible);

    // Navigate an Event Link from FIRST_PIN to its linked target Pin
    const link = must(
      F0.journalLinks.find((entry) => entry.fromId === FIRST_PIN.id || entry.toId === FIRST_PIN.id),
      'Event Link on FIRST_PIN',
    );
    const targetId = link.fromId === FIRST_PIN.id ? link.toId : link.fromId;
    const targetPin = must(F0.markers.find((m) => m.id === targetId), 'linked target Pin');

    fireEvent.click(inspector.getByRole('button', { name: new RegExp(`Go to ${targetPin.name}`, 'i') }));
    expect(useAppStore.getState().ui.selection).toEqual([targetPin.id]);
  });

  it('renames the selected Pin directly from the Inspector title with an edit button', () => {
    renderWorkspace();
    act(() => {
      useAppStore.getState().selectPin(FIRST_PIN.id);
    });

    const inspector = within(screen.getByLabelText('Inspector'));
    expect(inspector.getByRole('heading', { name: FIRST_PIN.name })).toBeTruthy();
    const editButton = inspector.getByRole('button', { name: 'Edit Pin name' });
    expect(editButton.querySelector('svg')).not.toBeNull();

    // Escape cancels without changing the Pin or dirtying the Campaign.
    fireEvent.click(editButton);
    let input = inspector.getByRole('textbox', { name: 'Pin name' });
    expect(input).toHaveProperty('value', FIRST_PIN.name);
    fireEvent.change(input, { target: { value: 'Discarded Name' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(inspector.getByRole('heading', { name: FIRST_PIN.name })).toBeTruthy();
    expect(
      useAppStore.getState().campaign?.markers.find((marker) => marker.id === FIRST_PIN.id)?.name,
    ).toBe(FIRST_PIN.name);
    expect(useAppStore.getState().status.dirty).toBe(false);

    // Enter commits a trimmed name through the undoable Pin command.
    fireEvent.click(inspector.getByRole('button', { name: 'Edit Pin name' }));
    input = inspector.getByRole('textbox', { name: 'Pin name' });
    fireEvent.change(input, { target: { value: '  Renamed Pin  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(inspector.getByRole('heading', { name: 'Renamed Pin' })).toBeTruthy();
    const renamed = useAppStore.getState().campaign?.markers.find((marker) => marker.id === FIRST_PIN.id);
    expect(renamed?.name).toBe('Renamed Pin');
    expect(renamed?.category).toBe(FIRST_PIN.category);
    expect(useAppStore.getState().status.dirty).toBe(true);

    act(() => {
      useAppStore.getState().undoCommand();
    });
    expect(inspector.getByRole('heading', { name: FIRST_PIN.name })).toBeTruthy();

    // A blank title cannot be saved; Cancel restores the original heading.
    fireEvent.click(inspector.getByRole('button', { name: 'Edit Pin name' }));
    input = inspector.getByRole('textbox', { name: 'Pin name' });
    fireEvent.change(input, { target: { value: '   ' } });
    expect(inspector.getByRole('button', { name: 'Save Pin name' })).toHaveProperty('disabled', true);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(inspector.getByRole('textbox', { name: 'Pin name' })).toBeTruthy();
    fireEvent.click(inspector.getByRole('button', { name: 'Cancel Pin name edit' }));
    expect(inspector.getByRole('heading', { name: FIRST_PIN.name })).toBeTruthy();
  });

  it('collapses and expands the Inspector dock, and drives Viewport HUD zoom and reset controls', () => {
    const { fake, container } = renderWorkspace();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(fake.spies.zoomIn).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(fake.spies.zoomOut).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Reset Map view' }));
    expect(fake.spies.resetView).toHaveBeenCalledTimes(1);

    // Settled view callback updates the zoom readout via DOM ref
    const settledListener = fake.spies.onViewSettled.mock.calls[0]?.[0];
    expect(settledListener).toBeDefined();
    act(() => {
      settledListener?.(1.4);
    });
    expect(screen.getByTestId('map-zoom-readout').textContent).toBe('140%');

    // Collapse & expand Inspector dock
    const toggleBtn = screen.getByRole('button', { name: 'Collapse Inspector' });
    fireEvent.click(toggleBtn);
    expect(screen.queryByLabelText('Inspector')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Expand Inspector' }));
    expect(screen.getByLabelText('Inspector')).toBeTruthy();

    // Terminology invariant: zero user-facing "marker" occurrences anywhere
    expect(container.textContent).not.toMatch(/\bmarker\b/i);
    for (const element of container.querySelectorAll('[aria-label]')) {
      expect(element.getAttribute('aria-label') ?? '').not.toMatch(/\bmarker\b/i);
    }
  });
});
