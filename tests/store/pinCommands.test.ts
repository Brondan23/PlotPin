/**
 * Pin authoring through the store (pp-00019): dispatch cases DC1–DC11
 * (docs/design/persistence-testing.md §4.25).
 *
 * Components dispatch commands and never touch the document. The store applies
 * the command, pushes the inverse on the one GM undo stack (shared with soft
 * deletion), mirrors that stack in `undo`, marks the Campaign dirty and arms the
 * 2 s idle autosave, which saves through the INV-4-aware save view.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateF0, serializeF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';
import { useAppStore } from '../../src/store/index.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';
import { resetStore } from '../support/resetStore.js';

const DIR = '/campaigns/barovia';
const F0 = generateF0();
const FIRST_PIN = must(F0.markers[0], 'Pin');
const SECOND_PIN = must(F0.markers[1], 'Pin');
const NO_LOCK = { state: 'none' } as const;

beforeEach(resetStore);
afterEach(() => {
  vi.useRealTimers();
});

async function openCampaign() {
  const storage = createInMemoryStorageClient();
  storage.queueLoad({ kind: 'loaded', json: serializeF0(F0), warnings: [], lock: NO_LOCK });
  const kind = await useAppStore.getState().openCampaign(DIR, storage);
  expect(kind).toBe('hydrated');
  return storage;
}

/** Let the armed autosave debounce elapse and its save finish. */
async function settleAutosave(): Promise<void> {
  await vi.advanceTimersByTimeAsync(2000);
}

describe('Pin commands through the store', () => {
  it('DC1 addPin appends the Pin, selects it, records the inverse, marks dirty and arms one autosave', async () => {
    vi.useFakeTimers();
    const storage = await openCampaign();
    useAppStore.getState().attachStorage(storage);

    const pinId = useAppStore.getState().addPin({
      mapId: must(F0.maps[0], 'Map').id,
      name: 'New Pin',
      category: 'quest',
      geometry: { x: 100, y: 200 },
    });

    const state = useAppStore.getState();
    const added = state.campaign?.markers.find((marker) => marker.id === pinId);
    expect(added?.name).toBe('New Pin');
    expect(added?.playerVisible).toBeUndefined();
    expect(state.ui.selection).toEqual([pinId]);
    expect(state.undo.past).toEqual([
      { type: 'delete', target: { entity: 'pin', id: pinId } },
    ]);
    expect(state.status.dirty).toBe(true);
    expect(storage.calls).toEqual([]);

    await settleAutosave();
    expect(storage.calls).toHaveLength(1);
    expect(storage.calls[0]?.json).toContain('New Pin');
    expect(useAppStore.getState().status.dirty).toBe(false);
  });

  it('DC2 moving a Pin is undoable and redoable through the mirrored stack', async () => {
    await openCampaign();

    useAppStore.getState().dispatch({ type: 'movePin', pinId: FIRST_PIN.id, to: { x: 321, y: 654 } });
    expect(must(useAppStore.getState().campaign?.markers[0], 'Pin').geometry).toEqual({
      type: 'point',
      x: 321,
      y: 654,
    });
    expect(useAppStore.getState().undo.future).toEqual([]);

    useAppStore.getState().undoCommand();
    expect(must(useAppStore.getState().campaign?.markers[0], 'Pin').geometry).toEqual(FIRST_PIN.geometry);
    expect(useAppStore.getState().undo.past).toEqual([]);

    useAppStore.getState().redoCommand();
    expect(must(useAppStore.getState().campaign?.markers[0], 'Pin').geometry).toEqual({
      type: 'point',
      x: 321,
      y: 654,
    });
  });

  it('DC3 a new edit clears the redo stack and rename plus visibility survive a save', async () => {
    const storage = await openCampaign();
    useAppStore.getState().attachStorage(storage);

    useAppStore.getState().dispatch({ type: 'movePin', pinId: FIRST_PIN.id, to: { x: 1, y: 2 } });
    useAppStore.getState().undoCommand();
    expect(useAppStore.getState().undo.future).toHaveLength(1);

    useAppStore.getState().dispatch({ type: 'updatePin', pinId: SECOND_PIN.id, patch: { name: 'The Old Mill' } });
    expect(useAppStore.getState().undo.future).toEqual([]);

    useAppStore.getState().dispatch({ type: 'updatePin', pinId: SECOND_PIN.id, patch: { playerVisible: true } });
    expect(await useAppStore.getState().saveNow(DIR, storage)).toBe('saved');
    const saved = storage.calls[0]?.json;
    expect(saved).toContain('The Old Mill');
    const persisted = JSON.parse(saved ?? '{}') as typeof F0;
    expect(must(persisted.markers.find((m) => m.id === SECOND_PIN.id), 'Pin').playerVisible).toBe(true);
  });

  it('DC4 undo after a delete but before any save restores the Pin and its Event Links', async () => {
    const storage = await openCampaign();
    useAppStore.getState().attachStorage(storage);

    useAppStore.getState().requestDelete({ entity: 'pin', id: FIRST_PIN.id });
    expect(storage.calls).toEqual([]);

    useAppStore.getState().undoCommand();

    expect(useAppStore.getState().campaign).toEqual(F0);
    expect(useAppStore.getState().undo.past).toEqual([]);
    // The undone deletion waits on the redo stack, pending confirmation again.
    expect(useAppStore.getState().undo.future).toEqual([
      { type: 'delete', target: { entity: 'pin', id: FIRST_PIN.id } },
    ]);
    expect(useAppStore.getState().deletionSession?.pending).toEqual([]);
  });

  it('DC5 edits and deletions undo in the order they happened', async () => {
    await openCampaign();

    useAppStore.getState().dispatch({ type: 'updatePin', pinId: SECOND_PIN.id, patch: { name: 'Renamed' } });
    useAppStore.getState().requestDelete({ entity: 'pin', id: FIRST_PIN.id });
    expect(useAppStore.getState().undo.past).toHaveLength(2);

    useAppStore.getState().undoCommand();
    expect(useAppStore.getState().campaign?.markers.some((m) => m.id === FIRST_PIN.id)).toBe(true);
    expect(must(useAppStore.getState().campaign?.markers.find((m) => m.id === SECOND_PIN.id), 'Pin').name).toBe('Renamed');

    useAppStore.getState().undoCommand();
    expect(useAppStore.getState().campaign).toEqual(F0);
  });

  it('DC6 a failed autosave keeps the Campaign dirty and retries after the debounce', async () => {
    vi.useFakeTimers();
    const storage = await openCampaign();
    useAppStore.getState().attachStorage(storage);
    storage.failWith({ kind: 'Transport', detail: 'ipc closed' }, 1);

    useAppStore.getState().dispatch({ type: 'updatePin', pinId: FIRST_PIN.id, patch: { name: 'Unsaved' } });
    await settleAutosave();

    expect(storage.calls).toHaveLength(1);
    expect(useAppStore.getState().status.dirty).toBe(true);

    await settleAutosave();
    expect(storage.calls).toHaveLength(2);
    expect(useAppStore.getState().status.dirty).toBe(false);
  });

  it('DC7 nothing happens and nothing saves while no Campaign is hydrated', async () => {
    vi.useFakeTimers();
    const storage = createInMemoryStorageClient();
    useAppStore.getState().attachStorage(storage);
    const before = useAppStore.getState();

    useAppStore.getState().addPin({ mapId: must(F0.maps[0], 'Map').id, name: 'Nowhere', category: 'note', geometry: { x: 1, y: 1 } });
    useAppStore.getState().dispatch({ type: 'movePin', pinId: FIRST_PIN.id, to: { x: 1, y: 1 } });
    useAppStore.getState().undoCommand();
    await settleAutosave();

    expect(useAppStore.getState().campaign).toBe(before.campaign);
    expect(useAppStore.getState().undo).toBe(before.undo);
    expect(useAppStore.getState().status.dirty).toBe(false);
    expect(storage.calls).toEqual([]);
  });

  it('DC8 selecting a Pin or switching Maps never arms an autosave', async () => {
    vi.useFakeTimers();
    const storage = await openCampaign();
    useAppStore.getState().attachStorage(storage);

    useAppStore.getState().selectPin(FIRST_PIN.id);
    const otherMap = F0.maps[1];
    if (otherMap !== undefined) useAppStore.getState().setActiveMap(otherMap.id);
    await settleAutosave();

    expect(storage.calls).toEqual([]);
  });

  it('DC9 an edit made during an autosave keeps the Campaign dirty until the next save lands', async () => {
    vi.useFakeTimers();
    const storage = await openCampaign();
    useAppStore.getState().attachStorage(storage);

    useAppStore.getState().dispatch({ type: 'updatePin', pinId: FIRST_PIN.id, patch: { name: 'First edit' } });
    await settleAutosave();
    expect(useAppStore.getState().status.dirty).toBe(false);

    useAppStore.getState().dispatch({ type: 'updatePin', pinId: FIRST_PIN.id, patch: { name: 'Second edit' } });
    const releaseSave = storage.hold();
    await settleAutosave();
    useAppStore.getState().dispatch({ type: 'updatePin', pinId: SECOND_PIN.id, patch: { name: 'Mid-save edit' } });
    releaseSave();
    await vi.advanceTimersByTimeAsync(0);

    expect(useAppStore.getState().status.dirty).toBe(true);
    expect(storage.calls).toHaveLength(2);
  });

  it('DC10 a saved deletion retires that Pin\'s earlier history and leaves the rest undoable', async () => {
    const storage = await openCampaign();
    useAppStore.getState().attachStorage(storage);

    useAppStore.getState().dispatch({ type: 'movePin', pinId: SECOND_PIN.id, to: { x: 7, y: 8 } });
    useAppStore.getState().dispatch({ type: 'movePin', pinId: FIRST_PIN.id, to: { x: 9, y: 10 } });
    useAppStore.getState().requestDelete({ entity: 'pin', id: FIRST_PIN.id });
    useAppStore.getState().confirmPendingDeletions();
    expect(await useAppStore.getState().saveNow(DIR, storage)).toBe('saved');

    // The gone Pin's move and delete inverses are unapplicable; the other move stays.
    expect(useAppStore.getState().undo.past).toHaveLength(1);

    // Undo must not throw on the gone Pin and must still undo the surviving edit.
    expect(() => {
      useAppStore.getState().undoCommand();
    }).not.toThrow();
    expect(must(useAppStore.getState().campaign?.markers.find((m) => m.id === SECOND_PIN.id), 'Pin').geometry)
      .toEqual(SECOND_PIN.geometry);
    expect(useAppStore.getState().campaign?.markers.some((m) => m.id === FIRST_PIN.id)).toBe(false);
    expect(useAppStore.getState().undo.past).toEqual([]);
  });

  it('DC12 confirmDelete is the dialog path: undo before save restores, a save hardens it', async () => {
    const storage = await openCampaign();
    useAppStore.getState().attachStorage(storage);

    useAppStore.getState().confirmDelete({ entity: 'pin', id: FIRST_PIN.id });
    expect(useAppStore.getState().deletionSession?.confirmedPending).toHaveLength(1);
    expect(useAppStore.getState().status.dirty).toBe(true);
    expect(useAppStore.getState().campaign?.markers.some((m) => m.id === FIRST_PIN.id)).toBe(false);

    useAppStore.getState().undoCommand();
    expect(useAppStore.getState().campaign?.markers.some((m) => m.id === FIRST_PIN.id)).toBe(true);
    expect(useAppStore.getState().deletionSession?.confirmedPending).toEqual([]);

    useAppStore.getState().confirmDelete({ entity: 'pin', id: FIRST_PIN.id });
    expect(await useAppStore.getState().saveNow(DIR, storage)).toBe('saved');
    expect(useAppStore.getState().undo.past).toEqual([]);
    expect(useAppStore.getState().deletionSession?.confirmedPending).toEqual([]);
  });

  it('DC11 a saved add-then-delete leaves no history entry that could throw on undo', async () => {
    const storage = await openCampaign();
    useAppStore.getState().attachStorage(storage);
    const pinId = must(
      useAppStore.getState().addPin({
        mapId: must(F0.maps[0], 'Map').id,
        name: 'Doomed',
        category: 'note',
        geometry: { x: 5, y: 6 },
      }) ?? undefined,
      'Pin',
    );
    expect(await useAppStore.getState().saveNow(DIR, storage)).toBe('saved');

    useAppStore.getState().requestDelete({ entity: 'pin', id: pinId });
    useAppStore.getState().confirmPendingDeletions();
    expect(await useAppStore.getState().saveNow(DIR, storage)).toBe('saved');

    // Both the add's inverse and the delete's inverse are gone with the Pin.
    expect(useAppStore.getState().undo.past).toEqual([]);
    expect(() => {
      useAppStore.getState().undoCommand();
    }).not.toThrow();
    expect(useAppStore.getState().campaign?.markers.some((m) => m.id === pinId)).toBe(false);
  });
});
