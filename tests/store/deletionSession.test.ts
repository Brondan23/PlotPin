/**
 * Deletion session cases DS1–DS8 (docs/design/persistence-testing.md).
 *
 * INV-4's session half: a deletion is undoable until the user confirms it *and* a
 * save of the post-delete state succeeds. A failed save never hardens it.
 */
import { describe, expect, it } from 'vitest';
import { generateF0 } from '../fixtures/generateF0.js';
import {
  confirmDeletions,
  documentForSave,
  markSaveFailed,
  markSaveSucceeded,
  redo,
  requestDelete,
  startDeletionSession,
  undo,
} from '../../src/store/deletionSession.js';

function session() {
  const doc = generateF0();
  const pin = doc.markers[0];
  const panel = doc.panels[0];
  if (pin === undefined || panel === undefined) throw new Error('F0 shape');
  return { doc, pin, panel };
}

describe('deletion session (INV-4)', () => {
  it('DS1 a soft deletion is undoable and restores the document exactly', () => {
    const { doc, pin } = session();
    let state = startDeletionSession(doc);

    state = requestDelete(state, { entity: 'pin', id: pin.id });
    expect(state.doc).not.toEqual(doc);
    expect(state.dirty).toBe(false);

    state = undo(state);
    expect(state.doc).toEqual(doc);
    expect(state.pending).toEqual([]);
  });

  it('DS2 a confirmed deletion arms a save and is finalized by a successful save', () => {
    const { doc, pin } = session();
    let state = startDeletionSession(doc);

    state = requestDelete(state, { entity: 'pin', id: pin.id });
    state = confirmDeletions(state);
    expect(state.dirty).toBe(true);

    state = markSaveSucceeded(state, state.doc);
    expect(state.dirty).toBe(false);
    expect(state.pending).toEqual([]);
    expect(state.undo).toEqual([]);

    const afterUndo = undo(state);
    expect(afterUndo.doc).toEqual(state.doc);
  });

  it('DS3 a failed save keeps the deletion undoable', () => {
    const { doc, pin } = session();
    let state = startDeletionSession(doc);

    state = requestDelete(state, { entity: 'pin', id: pin.id });
    state = confirmDeletions(state);
    state = markSaveFailed(state);
    expect(state.dirty).toBe(true);

    state = undo(state);
    expect(state.doc).toEqual(doc);
  });

  it('DS4 undo after confirmation cancels the pending hard delete', () => {
    const { doc, pin } = session();
    let state = startDeletionSession(doc);

    state = requestDelete(state, { entity: 'pin', id: pin.id });
    state = confirmDeletions(state);
    state = undo(state);

    expect(state.doc).toEqual(doc);
    expect(state.pending).toEqual([]);
    expect(state.dirty).toBe(false);

    state = markSaveSucceeded(state, state.doc);
    expect(state.undo).toEqual([]);
  });

  it('DS5 a save of unrelated edits never hardens an unconfirmed deletion', () => {
    const { doc, pin } = session();
    let state = startDeletionSession(doc);

    state = requestDelete(state, { entity: 'pin', id: pin.id });
    state = markSaveSucceeded(state, documentForSave(state));

    expect(state.pending).toHaveLength(1);
    const afterUndo = undo(state);
    expect(afterUndo.doc).toEqual(doc);
  });

  it('DS6 a fresh deletion needs a fresh confirmation', () => {
    const { doc, pin, panel } = session();
    let state = startDeletionSession(doc);

    state = requestDelete(state, { entity: 'pin', id: pin.id });
    state = confirmDeletions(state);
    state = requestDelete(state, { entity: 'panel', id: panel.id });

    expect(state.confirmed).toBe(false);
    expect(state.dirty).toBe(false);
    expect(state.pending).toHaveLength(2);

    state = confirmDeletions(state);
    expect(state.pending).toHaveLength(2);
  });

  it('DS7 redo re-deletes and requires confirmation again', () => {
    const { doc, pin } = session();
    let state = startDeletionSession(doc);

    state = requestDelete(state, { entity: 'pin', id: pin.id });
    state = confirmDeletions(state);
    state = undo(state);
    state = redo(state);

    expect(state.doc.markers.some((marker) => marker.id === pin.id)).toBe(false);
    expect(state.confirmed).toBe(false);
    expect(state.pending).toHaveLength(1);
  });

  it('DS8 finalizing one confirmed set leaves later deletions pending', () => {
    const { doc, pin, panel } = session();
    let state = startDeletionSession(doc);

    state = requestDelete(state, { entity: 'pin', id: pin.id });
    state = confirmDeletions(state);
    state = markSaveSucceeded(state, state.doc);

    state = requestDelete(state, { entity: 'panel', id: panel.id });
    expect(state.pending).toHaveLength(1);
    state = confirmDeletions(state);
    state = markSaveSucceeded(state, state.doc);

    expect(state.undo).toEqual([]);
  });

  it('DS9 an unconfirmed deletion is never written by an unrelated save', () => {
    const { doc, pin } = session();
    let state = startDeletionSession(doc);

    state = requestDelete(state, { entity: 'pin', id: pin.id });
    expect(documentForSave(state)).toEqual(doc);

    state = confirmDeletions(state);
    expect(documentForSave(state)).toEqual(state.doc);
  });

  it('DS10 restoring the save view keeps edits made after the deletion', () => {
    const { doc, pin } = session();
    let state = startDeletionSession(doc);

    state = requestDelete(state, { entity: 'pin', id: pin.id });
    const renamed = { ...state.doc, meta: { ...state.doc.meta, name: 'Renamed Campaign' } };
    state = { ...state, doc: renamed };

    const savable = documentForSave(state);
    expect(savable.meta.name).toBe('Renamed Campaign');
    expect(savable.markers).toEqual(doc.markers);
  });

  it('DS11 a save that began before confirmation cannot harden the deletion', () => {
    const { doc, pin } = session();
    let state = startDeletionSession(doc);

    state = requestDelete(state, { entity: 'pin', id: pin.id });
    const preConfirmSave = documentForSave(state);
    state = confirmDeletions(state);

    state = markSaveSucceeded(state, preConfirmSave);

    expect(state.pending).toHaveLength(1);
    expect(state.confirmed).toBe(true);
    expect(state.dirty).toBe(true);
  });

  it('DS12 the undo history is capped at 100 entries', () => {
    const doc = generateF0();
    const base = doc.markers[0];
    if (base === undefined) throw new Error('F0 shape');
    const markers = Array.from({ length: 101 }, (_, index) => ({
      ...base,
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    }));
    let state = startDeletionSession({ ...doc, markers });

    for (const marker of markers) {
      state = requestDelete(state, { entity: 'pin', id: marker.id });
    }

    expect(state.undo).toHaveLength(100);
  });

  it('DS13 a structurally identical save document still hardens the deletion', () => {
    const { doc, pin } = session();
    let state = startDeletionSession(doc);

    state = requestDelete(state, { entity: 'pin', id: pin.id });
    state = confirmDeletions(state);
    state = markSaveSucceeded(state, structuredClone(state.doc));

    expect(state.pending).toEqual([]);
    expect(state.confirmed).toBe(false);
  });
});
