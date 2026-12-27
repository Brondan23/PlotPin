// @vitest-environment jsdom
/**
 * Note editor acceptance cases PN1–PN12 (pp-00021).
 *
 * Drives the real App shell from the Pin menu into the note workspace: create
 * and edit with the 500 ms coalesced command, unified dirty state and autosave,
 * close-time flush, read-only view, row-local open/close toggle, sanitized preview,
 * asset attach through the Storage Seam, Pin↔note binding and confirm-gated
 * deletion (INV-4).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDeletionSession } from '../../../src/store/deletionSession.js';
import { useAppStore, type Marker, type Panel } from '../../../src/store/index.js';
import * as mapSurface from '../../../src/viewport/leafletMapSurface.js';
import type { RasterSource } from '../../../src/viewport/RasterSource.js';
import { App } from '../../../src/ui/App.js';
import { PANEL_EDIT_DEBOUNCE_MS } from '../../../src/ui/panels/PanelEditor.js';
import { generateF0 } from '../../fixtures/generateF0.js';
import { must } from '../../fixtures/shared.js';
import { fakeMapSurface } from '../../support/fakeMapSurface.js';
import { createInMemoryStorageClient, type InMemoryStorageClient } from '../../support/InMemoryStorageClient.js';
import { resetStore } from '../../support/resetStore.js';

const F0 = generateF0();
const ACTIVE_MAP = must(F0.maps[0], 'Map');
const PIN = must(F0.markers.find((marker) => marker.mapId === ACTIVE_MAP.id), 'Pin');
const ATTACHED_PANEL = must(
  F0.panels.find((panel) => PIN.panelIds.includes(panel.id)),
  'attached note',
);
const UNATTACHED_PANEL = must(
  F0.panels.find((panel) => !PIN.panelIds.includes(panel.id)),
  'unattached note',
);
const DIR = '/campaigns/barovia';
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_BASE64 = 'iVBORw0KGgo=';

const rasterSource: RasterSource = { kind: 'single-image', load: () => new Promise(() => undefined) };

function renderCampaign(storage: InMemoryStorageClient = createInMemoryStorageClient()) {
  const state = useAppStore.getState();
  useAppStore.setState({
    campaign: F0,
    deletionSession: startDeletionSession(F0),
    ui: { ...state.ui, activeMapId: ACTIVE_MAP.id, selection: [], lookup: { open: false, query: '' } },
    status: { ...state.status, dir: DIR, dirty: false, saving: 'idle', lastSavedAt: null },
  });
  const fake = fakeMapSurface([PIN]);
  vi.spyOn(mapSurface, 'createLeafletMapSurface').mockImplementation(fake.createSurface);
  render(<App storage={storage} rasterSource={rasterSource} onQuit={() => undefined} />);
  return { fake, storage };
}

function registeredListener<Listener>(calls: readonly (readonly [Listener, ...unknown[]])[]): Listener {
  const listener = calls[0]?.[0];
  if (listener === undefined) throw new Error('the seam was never asked for this gesture');
  return listener;
}

function openNotes(fake: ReturnType<typeof fakeMapSurface>, pin: Marker = PIN): void {
  act(() => {
    registeredListener(fake.spies.onContextMenu.mock.calls)(pin, { x: 40, y: 40 });
  });
  fireEvent.click(screen.getByRole('menuitem', { name: 'Open notes' }));
}

function latestPanel(): Panel | undefined {
  const panels = useAppStore.getState().campaign?.panels ?? [];
  return panels[panels.length - 1];
}

function panelById(panelId: string): Panel | undefined {
  return useAppStore.getState().campaign?.panels.find((panel) => panel.id === panelId);
}

function pinById(pinId: string): Marker | undefined {
  return useAppStore.getState().campaign?.markers.find((marker) => marker.id === pinId);
}

beforeEach(resetStore);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Note editor', () => {
  it('PN1 opens notes from the Pin menu, creates a note, coalesces edits and autosaves', async () => {
    vi.useFakeTimers();
    const { fake, storage } = renderCampaign();

    openNotes(fake);

    expect(useAppStore.getState().ui.selection).toEqual([PIN.id]);
    const workspace = within(screen.getByLabelText('Notes'));
    const newNote = workspace.getByRole('button', { name: 'New Note' });
    expect(document.activeElement).toBe(newNote);

    fireEvent.click(newNote);
    const created = must(latestPanel(), 'new note');
    expect(created.title).toBe('Untitled Note');
    expect('playerVisible' in created).toBe(false);
    expect(must(pinById(PIN.id), 'Pin').panelIds).toContain(created.id);
    expect(useAppStore.getState().status.dirty).toBe(true);
    expect(useAppStore.getState().undo.past).toHaveLength(1);

    const title = screen.getByLabelText('Note title');
    const body = screen.getByLabelText('Note body');
    fireEvent.change(title, { target: { value: 'Bandit Ambush' } });
    fireEvent.change(body, { target: { value: '## Ambush\n\n**Six** bandits.' } });

    // Before the 500 ms debounce settles, the Campaign still has the old revision.
    expect(panelById(created.id)?.title).toBe('Untitled Note');
    expect(useAppStore.getState().undo.past).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(PANEL_EDIT_DEBOUNCE_MS);
    });

    const edited = must(panelById(created.id), 'edited note');
    expect(edited.title).toBe('Bandit Ambush');
    expect(edited.bodyMarkdown).toBe('## Ambush\n\n**Six** bandits.');
    expect(useAppStore.getState().undo.past).toHaveLength(2);
    expect(useAppStore.getState().status.dirty).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(storage.calls).toHaveLength(1);
    const saved = storage.calls[0]?.json ?? '';
    expect(saved).toContain('Bandit Ambush');
    expect(saved).toContain('**Six** bandits.');
    expect(useAppStore.getState().status.dirty).toBe(false);
  });

  it('PN2 closing the editor flushes a pending edit immediately', () => {
    vi.useFakeTimers();
    const { fake } = renderCampaign();
    openNotes(fake);
    fireEvent.click(screen.getByRole('button', { name: 'New Note' }));
    const created = must(latestPanel(), 'new note');

    fireEvent.change(screen.getByLabelText('Note body'), {
      target: { value: 'Typed just before closing' },
    });
    expect(panelById(created.id)?.bodyMarkdown).toBe('');

    fireEvent.click(screen.getByRole('button', { name: `Close ${created.title}` }));

    expect(panelById(created.id)?.bodyMarkdown).toBe('Typed just before closing');
    expect(useAppStore.getState().undo.past).toHaveLength(2);
    expect(screen.queryByLabelText('Note body')).toBeNull();
  });

  it('PN3 preview renders sanitized CommonMark from the live draft', () => {
    vi.useFakeTimers();
    const { fake } = renderCampaign();
    openNotes(fake);
    fireEvent.click(screen.getByRole('button', { name: `Open ${ATTACHED_PANEL.title}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));

    const unsafe =
      '# Safe heading\n\n**bold** and *em*\n\n<script>window.pwned = true</script>\n\n' +
      '[bad](javascript:alert(1))\n\n![tracker](https://evil.example/x.png)';
    fireEvent.change(screen.getByLabelText('Note body'), { target: { value: unsafe } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));

    const preview = screen.getByLabelText('Note preview');
    expect(preview.querySelector('h1')?.textContent).toBe('Safe heading');
    expect(preview.querySelector('strong')?.textContent).toBe('bold');
    expect(preview.querySelector('em')?.textContent).toBe('em');
    expect(preview.querySelector('script')).toBeNull();
    expect(preview.querySelector('img')).toBeNull();
    expect(preview.querySelector('a')).toBeNull();
    expect(preview.innerHTML).not.toMatch(/script|javascript:|evil\.example/i);
    // The draft is still local until the debounce settles.
    expect(panelById(ATTACHED_PANEL.id)?.bodyMarkdown).toBe(ATTACHED_PANEL.bodyMarkdown);
  });

  it('PN4 attaching an image copies it through storage and references the asset in the note', async () => {
    const storage = createInMemoryStorageClient();
    const attachedPath = 'assets/map-ab12cd34ef56.png';
    const { fake } = renderCampaign(storage);
    openNotes(fake);
    fireEvent.click(screen.getByRole('button', { name: 'New Note' }));
    const created = must(latestPanel(), 'new note');

    storage.queueAttach({ path: attachedPath });
    storage.queueAsset({ mediaType: 'image/png', bytes: PNG_BYTES });
    const file = new File([PNG_BYTES], 'map.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Attach image'), { target: { files: [file] } });

    await waitFor(() => {
      expect(panelById(created.id)?.assetPaths).toEqual([attachedPath]);
    });

    const updated = must(panelById(created.id), 'updated note');
    expect(updated.bodyMarkdown).toBe(`![map](${attachedPath})`);
    expect(storage.attachCalls).toEqual([
      { dir: DIR, fileName: 'map.png', dataBase64: PNG_BASE64 },
    ]);
    // One command updated both the body reference and assetPaths.
    expect(useAppStore.getState().undo.past).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Note preview').querySelector('img')?.getAttribute('src')).toBe(
        `data:image/png;base64,${PNG_BASE64}`,
      );
    });
    expect(storage.assetCalls).toEqual([{ dir: DIR, path: attachedPath }]);
  });

  it('PN5 a rejected attachment shows an alert and leaves the note untouched', async () => {
    const storage = createInMemoryStorageClient();
    const { fake } = renderCampaign(storage);
    openNotes(fake);
    fireEvent.click(screen.getByRole('button', { name: 'New Note' }));
    const created = must(latestPanel(), 'new note');

    storage.queueAttach({ kind: 'InvalidPath', detail: 'unsupported asset type: map.gif' });
    const file = new File([PNG_BYTES], 'map.gif', { type: 'image/gif' });
    fireEvent.change(screen.getByLabelText('Attach image'), { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('unsupported asset type');
    });
    expect(panelById(created.id)?.assetPaths).toEqual([]);
    expect(panelById(created.id)?.bodyMarkdown).toBe('');
    expect(useAppStore.getState().undo.past).toHaveLength(1);
  });

  it('PN6 attaches an existing note to the Pin and detaches it through undoable commands', () => {
    const { fake } = renderCampaign();
    openNotes(fake);

    fireEvent.change(screen.getByLabelText('Attach existing note'), {
      target: { value: UNATTACHED_PANEL.id },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Attach' }));

    expect(must(pinById(PIN.id), 'Pin').panelIds).toContain(UNATTACHED_PANEL.id);
    expect(useAppStore.getState().undo.past).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: `Detach ${UNATTACHED_PANEL.title}` }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: `Detach ${UNATTACHED_PANEL.title}` }));
    expect(must(pinById(PIN.id), 'Pin').panelIds).not.toContain(UNATTACHED_PANEL.id);
    // Detaching keeps the note in the Campaign.
    expect(panelById(UNATTACHED_PANEL.id)).toBeDefined();
    expect(useAppStore.getState().undo.past).toHaveLength(2);

    act(() => {
      useAppStore.getState().undoCommand();
    });
    expect(must(pinById(PIN.id), 'Pin').panelIds).toContain(UNATTACHED_PANEL.id);
  });

  it('PN8 deletes a note directly from the Pin Notes list after confirmation', () => {
    const { fake } = renderCampaign();
    openNotes(fake);

    fireEvent.click(screen.getByRole('button', { name: `Delete ${ATTACHED_PANEL.title}` }));
    let dialog = screen.getByRole('alertdialog', { name: `Delete ${ATTACHED_PANEL.title}?` });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(panelById(ATTACHED_PANEL.id)).toBeDefined();
    expect(useAppStore.getState().status.dirty).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: `Delete ${ATTACHED_PANEL.title}` }));
    dialog = screen.getByRole('alertdialog', { name: `Delete ${ATTACHED_PANEL.title}?` });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Note' }));

    expect(panelById(ATTACHED_PANEL.id)).toBeUndefined();
    expect(must(pinById(PIN.id), 'Pin').panelIds).not.toContain(ATTACHED_PANEL.id);
    expect(useAppStore.getState().status.dirty).toBe(true);

    act(() => {
      useAppStore.getState().undoCommand();
    });
    expect(panelById(ATTACHED_PANEL.id)).toEqual(ATTACHED_PANEL);
    expect(must(pinById(PIN.id), 'Pin').panelIds).toContain(ATTACHED_PANEL.id);
  });

  it('PN10 opens an attached note read-only and switches to the existing editor via its Edit button', () => {
    const { fake } = renderCampaign();
    openNotes(fake);
    fireEvent.click(screen.getByRole('button', { name: `Open ${ATTACHED_PANEL.title}` }));

    const reader = within(screen.getByRole('region', { name: `Read ${ATTACHED_PANEL.title}` }));
    expect(reader.getByRole('heading', { name: ATTACHED_PANEL.title })).toBeTruthy();
    const editButton = reader.getByRole('button', { name: 'Edit note' });
    expect(reader.queryByLabelText('Note title')).toBeNull();
    expect(reader.queryByLabelText('Note body')).toBeNull();
    expect(reader.getByText(ATTACHED_PANEL.bodyMarkdown)).toBeTruthy();

    fireEvent.click(editButton);

    expect(screen.getByLabelText('Note title')).toHaveProperty('value', ATTACHED_PANEL.title);
    expect(screen.getByLabelText('Note body')).toHaveProperty('value', ATTACHED_PANEL.bodyMarkdown);
    expect(screen.getByRole('button', { name: 'Preview' })).toBeTruthy();
    expect(screen.getByLabelText('Attach image')).toBeTruthy();
    expect(screen.queryByRole('region', { name: `Read ${ATTACHED_PANEL.title}` })).toBeNull();
  });

  it('PN12 opens a note directly under the Notes-list entry that was clicked', () => {
    const { fake } = renderCampaign();
    openNotes(fake);
    fireEvent.change(screen.getByLabelText('Attach existing note'), {
      target: { value: UNATTACHED_PANEL.id },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Attach' }));
    fireEvent.click(screen.getByRole('button', { name: `Close ${UNATTACHED_PANEL.title}` }));

    const workspace = screen.getByLabelText('Notes');
    const items = within(workspace).getAllByRole('listitem');
    const firstItem = must(
      items.find((item) => within(item).queryByText(ATTACHED_PANEL.title) !== null),
      'first note row',
    );
    const secondItem = must(
      items.find((item) => within(item).queryByText(UNATTACHED_PANEL.title) !== null),
      'second note row',
    );
    const openButton = within(firstItem).getByRole('button', { name: `Open ${ATTACHED_PANEL.title}` });

    fireEvent.click(openButton);

    const reader = within(firstItem).getByRole('region', { name: `Read ${ATTACHED_PANEL.title}` });
    expect(firstItem.contains(reader)).toBe(true);
    expect(secondItem.contains(reader)).toBe(false);
    expect(
      openButton.compareDocumentPosition(reader) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      reader.compareDocumentPosition(secondItem) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('PN11 toggles an attached note between Open and Close in the Notes list without footer buttons', () => {
    const { fake } = renderCampaign();
    openNotes(fake);

    fireEvent.click(screen.getByRole('button', { name: `Open ${ATTACHED_PANEL.title}` }));

    const closeButton = screen.getByRole('button', { name: `Close ${ATTACHED_PANEL.title}` });
    expect(screen.queryByRole('button', { name: `Open ${ATTACHED_PANEL.title}` })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close note' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete note…' })).toBeNull();
    expect(screen.getByRole('region', { name: `Read ${ATTACHED_PANEL.title}` })).toBeTruthy();

    fireEvent.click(closeButton);

    expect(screen.queryByRole('region', { name: `Read ${ATTACHED_PANEL.title}` })).toBeNull();
    expect(screen.getByRole('button', { name: `Open ${ATTACHED_PANEL.title}` })).toBeTruthy();
    expect(screen.queryByRole('button', { name: `Close ${ATTACHED_PANEL.title}` })).toBeNull();
  });

  it('shows resolved images in the read-only note view', async () => {
    const storage = createInMemoryStorageClient();
    const imagePath = 'assets/map-ab12cd34ef56.png';
    const { fake } = renderCampaign(storage);
    const campaign = useAppStore.getState().campaign;
    if (campaign === null) throw new Error('expected the Campaign to be hydrated');
    const withImage = {
      ...campaign,
      panels: campaign.panels.map((panel) =>
        panel.id === ATTACHED_PANEL.id
          ? { ...panel, bodyMarkdown: `![map](${imagePath})`, assetPaths: [imagePath] }
          : panel,
      ),
    };
    act(() => {
      useAppStore.setState({
        campaign: withImage,
        deletionSession: startDeletionSession(withImage),
      });
    });
    storage.queueAsset({ mediaType: 'image/png', bytes: PNG_BYTES });

    openNotes(fake);
    fireEvent.click(screen.getByRole('button', { name: `Open ${ATTACHED_PANEL.title}` }));

    await waitFor(() => {
      expect(screen.getByLabelText('Note content').querySelector('img')?.getAttribute('src')).toBe(
        `data:image/png;base64,${PNG_BASE64}`,
      );
    });
    expect(storage.assetCalls).toEqual([{ dir: DIR, path: imagePath }]);
  });

  it('PN7 note deletion is confirm-gated, cascades panelIds and undoes exactly', () => {
    const { fake } = renderCampaign();
    openNotes(fake);
    fireEvent.click(screen.getByRole('button', { name: `Open ${ATTACHED_PANEL.title}` }));

    fireEvent.click(screen.getByRole('button', { name: `Delete ${ATTACHED_PANEL.title}` }));
    const dialog = screen.getByRole('alertdialog', { name: `Delete ${ATTACHED_PANEL.title}?` });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(panelById(ATTACHED_PANEL.id)).toBeDefined();
    expect(useAppStore.getState().status.dirty).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: `Delete ${ATTACHED_PANEL.title}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Note' }));

    expect(panelById(ATTACHED_PANEL.id)).toBeUndefined();
    expect(must(pinById(PIN.id), 'Pin').panelIds).not.toContain(ATTACHED_PANEL.id);
    expect(useAppStore.getState().status.dirty).toBe(true);

    act(() => {
      useAppStore.getState().undoCommand();
    });
    expect(panelById(ATTACHED_PANEL.id)).toEqual(ATTACHED_PANEL);
    const referencingPins = F0.markers.filter((marker) => marker.panelIds.includes(ATTACHED_PANEL.id));
    for (const original of referencingPins) {
      expect(must(pinById(original.id), 'Pin').panelIds).toEqual(original.panelIds);
    }
  });
});
