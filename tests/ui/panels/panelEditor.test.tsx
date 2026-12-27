// @vitest-environment jsdom
/**
 * Note editor acceptance cases PN1–PN16 (pp-00021).
 *
 * Drives the real App shell from the Pin menu into the note workspace: local
 * drafts committed by Save note into the unified dirty state and autosave,
 * cancel/discard behavior, read-only view, row-local open/close toggle,
 * sanitized preview, staged image attach through the Storage Seam on Save,
 * Pin↔note binding and confirm-gated deletion (INV-4).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDeletionSession } from '../../../src/store/deletionSession.js';
import { useAppStore, type Marker, type Panel } from '../../../src/store/index.js';
import * as mapSurface from '../../../src/viewport/leafletMapSurface.js';
import type { RasterSource } from '../../../src/viewport/RasterSource.js';
import { App } from '../../../src/ui/App.js';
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
  it('PN1 opens notes from the Pin menu, creates a new note draft and saves it into the autosave pipeline', async () => {
    vi.useFakeTimers();
    const { fake, storage } = renderCampaign();

    openNotes(fake);

    expect(useAppStore.getState().ui.selection).toEqual([PIN.id]);
    const workspace = within(screen.getByLabelText('Notes'));
    const newNote = workspace.getByRole('button', { name: 'New Note' });
    expect(document.activeElement).toBe(newNote);

    const panelsBefore = useAppStore.getState().campaign?.panels.length ?? 0;
    fireEvent.click(newNote);

    // The new note is a local draft: nothing enters the Campaign, undo or autosave.
    expect(useAppStore.getState().campaign?.panels.length).toBe(panelsBefore);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(useAppStore.getState().undo.past).toHaveLength(0);
    expect(screen.getByLabelText('Note title')).toHaveProperty('value', 'Untitled Note');

    const title = screen.getByLabelText('Note title');
    const body = screen.getByLabelText('Note body');
    const save = screen.getByRole('button', { name: 'Save note' });
    fireEvent.change(title, { target: { value: '   ' } });
    expect(save).toHaveProperty('disabled', true);
    fireEvent.change(title, { target: { value: '  Bandit Ambush  ' } });
    expect(save).toHaveProperty('disabled', false);
    fireEvent.change(body, { target: { value: '## Ambush\n\n**Six** bandits.' } });

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(useAppStore.getState().campaign?.panels.length).toBe(panelsBefore);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(useAppStore.getState().undo.past).toHaveLength(0);
    expect(storage.calls).toHaveLength(0);

    fireEvent.click(save);

    const created = must(latestPanel(), 'new note');
    expect(created.title).toBe('Bandit Ambush');
    expect(created.bodyMarkdown).toBe('## Ambush\n\n**Six** bandits.');
    expect('playerVisible' in created).toBe(false);
    expect(must(pinById(PIN.id), 'Pin').panelIds).toContain(created.id);
    expect(useAppStore.getState().status.dirty).toBe(true);
    expect(useAppStore.getState().undo.past).toHaveLength(1);
    expect(screen.queryByLabelText('Note body')).toBeNull();
    expect(screen.getByRole('region', { name: 'Read Bandit Ambush' })).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(storage.calls).toHaveLength(1);
    const saved = storage.calls[0]?.json ?? '';
    expect(saved).toContain('Bandit Ambush');
    expect(saved).toContain('**Six** bandits.');
    expect(useAppStore.getState().status.dirty).toBe(false);
  });

  it('PN2 closing the editor discards a pending edit without dirtying the Campaign', () => {
    vi.useFakeTimers();
    const { fake, storage } = renderCampaign();
    openNotes(fake);
    fireEvent.click(screen.getByRole('button', { name: `Open ${ATTACHED_PANEL.title}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));

    fireEvent.change(screen.getByLabelText('Note body'), {
      target: { value: 'Typed just before closing' },
    });
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(panelById(ATTACHED_PANEL.id)).toEqual(ATTACHED_PANEL);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(useAppStore.getState().undo.past).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: `Close ${ATTACHED_PANEL.title}` }));

    expect(screen.queryByLabelText('Note body')).toBeNull();
    expect(panelById(ATTACHED_PANEL.id)).toEqual(ATTACHED_PANEL);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(storage.calls).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: `Open ${ATTACHED_PANEL.title}` }));
    expect(screen.getByText(ATTACHED_PANEL.bodyMarkdown)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));
    fireEvent.change(screen.getByLabelText('Note body'), { target: { value: 'Cancelled edit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(panelById(ATTACHED_PANEL.id)).toEqual(ATTACHED_PANEL);
    expect(screen.getByRole('region', { name: `Read ${ATTACHED_PANEL.title}` })).toBeTruthy();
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
    // Preview renders the local draft; the Campaign keeps the saved revision.
    expect(panelById(ATTACHED_PANEL.id)?.bodyMarkdown).toBe(ATTACHED_PANEL.bodyMarkdown);
  });

  it('PN4 attaching an image stages its reference in the draft and saves it with the note', async () => {
    const storage = createInMemoryStorageClient();
    const attachedPath = 'assets/map-ab12cd34ef56.png';
    const { fake } = renderCampaign(storage);
    openNotes(fake);
    fireEvent.click(screen.getByRole('button', { name: 'New Note' }));
    const panelsBefore = useAppStore.getState().campaign?.panels.length ?? 0;

    storage.queueAttach({ path: attachedPath });
    const file = new File([PNG_BYTES], 'map.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Attach image'), { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLTextAreaElement>('Note body').value).toMatch(
        /^!\[map\]\(assets\/staged-\d+\.png\)$/,
      );
    });
    // Staging is local only: no asset copy, no Campaign command, no autosave.
    expect(storage.attachCalls).toHaveLength(0);
    expect(storage.assetCalls).toHaveLength(0);
    expect(useAppStore.getState().campaign?.panels.length).toBe(panelsBefore);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(useAppStore.getState().undo.past).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Note preview').querySelector('img')?.getAttribute('src')).toBe(
        `data:image/png;base64,${PNG_BASE64}`,
      );
    });
    expect(storage.attachCalls).toHaveLength(0);
    expect(storage.assetCalls).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => {
      expect(latestPanel()?.title).toBe('Untitled Note');
    });

    const created = must(latestPanel(), 'new note');
    expect(created.assetPaths).toEqual([attachedPath]);
    expect(created.bodyMarkdown).toBe(`![map](${attachedPath})`);
    expect(storage.attachCalls).toEqual([
      { dir: DIR, fileName: 'map.png', dataBase64: PNG_BASE64 },
    ]);
    // One command created the note with both its body reference and assetPaths.
    expect(useAppStore.getState().undo.past).toHaveLength(1);
    expect(useAppStore.getState().status.dirty).toBe(true);
  });

  it('PN5 a rejected attachment shows an alert and leaves the new note draft untouched', async () => {
    const storage = createInMemoryStorageClient();
    const { fake } = renderCampaign(storage);
    openNotes(fake);
    fireEvent.click(screen.getByRole('button', { name: 'New Note' }));
    const panelsBefore = useAppStore.getState().campaign?.panels.length ?? 0;

    storage.queueAttach({ kind: 'InvalidPath', detail: 'unsupported asset type: map.gif' });
    const file = new File([PNG_BYTES], 'map.gif', { type: 'image/gif' });
    fireEvent.change(screen.getByLabelText('Attach image'), { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLTextAreaElement>('Note body').value).toMatch(
        /assets\/staged-\d+\.png/,
      );
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(storage.attachCalls).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('unsupported asset type');
    });
    expect(storage.attachCalls).toEqual([
      { dir: DIR, fileName: 'map.gif', dataBase64: PNG_BASE64 },
    ]);
    expect(screen.getByLabelText('Note title')).toHaveProperty('value', 'Untitled Note');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Note body').value).toBe('');
    expect(screen.getByRole('button', { name: 'Save note' })).toHaveProperty('disabled', false);
    expect(useAppStore.getState().campaign?.panels.length).toBe(panelsBefore);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(useAppStore.getState().undo.past).toHaveLength(0);
  });

  it('PN16 a failed staged image preserves earlier copies and retries only remaining images', async () => {
    const storage = createInMemoryStorageClient();
    const firstPath = 'assets/first-111111111111.png';
    const thirdPath = 'assets/third-333333333333.png';
    const { fake } = renderCampaign(storage);
    openNotes(fake);
    fireEvent.click(screen.getByRole('button', { name: 'New Note' }));
    const panelsBefore = useAppStore.getState().campaign?.panels.length ?? 0;

    const pick = (name: string, type: string): void => {
      const file = new File([PNG_BYTES], name, { type });
      fireEvent.change(screen.getByLabelText('Attach image'), { target: { files: [file] } });
    };
    pick('first.png', 'image/png');
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLTextAreaElement>('Note body').value).toContain(
        'assets/staged-1.png',
      );
    });
    pick('broken.gif', 'image/gif');
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLTextAreaElement>('Note body').value).toContain(
        'assets/staged-2.png',
      );
    });
    pick('third.png', 'image/png');
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLTextAreaElement>('Note body').value).toContain(
        'assets/staged-3.png',
      );
    });

    storage.queueAttach({ path: firstPath });
    storage.queueAttach({ kind: 'InvalidPath', detail: 'unsupported asset type: broken.gif' });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('unsupported asset type');
    });

    expect(storage.attachCalls).toHaveLength(2);
    expect(screen.getByLabelText<HTMLTextAreaElement>('Note body').value).toBe(
      `![first](${firstPath})\n\n![third](assets/staged-3.png)`,
    );
    expect(useAppStore.getState().campaign?.panels.length).toBe(panelsBefore);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(useAppStore.getState().undo.past).toHaveLength(0);

    storage.queueAttach({ path: thirdPath });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => {
      expect(latestPanel()?.title).toBe('Untitled Note');
    });

    const created = must(latestPanel(), 'new note');
    expect(storage.attachCalls.map((call) => call.fileName)).toEqual([
      'first.png',
      'broken.gif',
      'third.png',
    ]);
    expect(created.assetPaths).toEqual([firstPath, thirdPath]);
    expect(created.bodyMarkdown).toBe(`![first](${firstPath})\n\n![third](${thirdPath})`);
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
    expect(screen.getByRole('button', { name: 'Save note' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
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

  it('PN13 keeps existing note edits as a draft until Save note commits and autosaves', async () => {
    vi.useFakeTimers();
    const { fake, storage } = renderCampaign();
    openNotes(fake);
    fireEvent.click(screen.getByRole('button', { name: `Open ${ATTACHED_PANEL.title}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));

    // Saving an unchanged note returns to the reader without a command.
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    expect(screen.getByRole('region', { name: `Read ${ATTACHED_PANEL.title}` })).toBeTruthy();
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(useAppStore.getState().undo.past).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));
    fireEvent.change(screen.getByLabelText('Note title'), {
      target: { value: '  Renamed Note  ' },
    });
    fireEvent.change(screen.getByLabelText('Note body'), { target: { value: 'New body' } });
    act(() => {
      vi.advanceTimersByTime(2500);
    });

    expect(panelById(ATTACHED_PANEL.id)).toEqual(ATTACHED_PANEL);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(useAppStore.getState().undo.past).toHaveLength(0);
    expect(storage.calls).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));

    const updated = must(panelById(ATTACHED_PANEL.id), 'updated note');
    expect(updated.title).toBe('Renamed Note');
    expect(updated.bodyMarkdown).toBe('New body');
    expect(updated.assetPaths).toEqual(ATTACHED_PANEL.assetPaths);
    expect(useAppStore.getState().undo.past).toHaveLength(1);
    expect(useAppStore.getState().status.dirty).toBe(true);
    expect(screen.queryByLabelText('Note body')).toBeNull();
    expect(screen.getByRole('region', { name: 'Read Renamed Note' })).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(storage.calls).toHaveLength(1);
    const saved = storage.calls[0]?.json ?? '';
    expect(saved).toContain('Renamed Note');
    expect(saved).toContain('New body');
    expect(useAppStore.getState().status.dirty).toBe(false);

    act(() => {
      useAppStore.getState().undoCommand();
    });
    expect(panelById(ATTACHED_PANEL.id)).toEqual(ATTACHED_PANEL);
  });

  it('PN14 cancels a new note draft without creating a note', () => {
    const { fake } = renderCampaign();
    openNotes(fake);
    const panelsBefore = useAppStore.getState().campaign?.panels.length ?? 0;

    fireEvent.click(screen.getByRole('button', { name: 'New Note' }));
    fireEvent.change(screen.getByLabelText('Note title'), { target: { value: 'Discard Me' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByLabelText('Note title')).toBeNull();
    expect(useAppStore.getState().campaign?.panels.length).toBe(panelsBefore);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(useAppStore.getState().undo.past).toHaveLength(0);
  });

  it('PN15 discarding a note draft with a staged image writes no asset', async () => {
    const storage = createInMemoryStorageClient();
    const { fake } = renderCampaign(storage);
    openNotes(fake);
    const panelsBefore = useAppStore.getState().campaign?.panels.length ?? 0;

    fireEvent.click(screen.getByRole('button', { name: 'New Note' }));
    const file = new File([PNG_BYTES], 'map.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Attach image'), { target: { files: [file] } });
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLTextAreaElement>('Note body').value).toMatch(
        /assets\/staged-\d+\.png/,
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByLabelText('Note title')).toBeNull();
    expect(storage.attachCalls).toHaveLength(0);
    expect(storage.assetCalls).toHaveLength(0);
    expect(useAppStore.getState().campaign?.panels.length).toBe(panelsBefore);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(useAppStore.getState().undo.past).toHaveLength(0);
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
