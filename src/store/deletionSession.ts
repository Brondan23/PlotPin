/**
 * Session half of the INV-4 undo contract (store layer).
 *
 * A deletion only becomes permanent after the user confirms it *and* a save of the
 * post-delete state succeeds. Until then the inverse command sits on the undo stack,
 * so a failed save or an undo restores the entity exactly (identity, position, links
 * and panel references).
 *
 * This module is pure state: it never touches storage, timers or React. pp-00019
 * wires `dirty` to the autosave scheduler and the confirmation dialog.
 */
import type { CampaignDoc } from '../domain/campaign.js';
import {
  applyCommand,
  type DeletionCommand,
  type DeletionTarget,
} from '../domain/deletion.js';

export interface DeletionSessionState {
  /** Current document with soft-deleted entities absent. */
  readonly doc: CampaignDoc;
  /** Inverse commands, oldest first. */
  readonly undo: readonly DeletionCommand[];
  readonly redo: readonly DeletionCommand[];
  /** Inverses of deletions that confirmation + a successful save have not finalized. */
  readonly pending: readonly DeletionCommand[];
  /** The user confirmed the current pending set. */
  readonly confirmed: boolean;
  /** True only when a confirmed deletion is waiting for a save. */
  readonly dirty: boolean;
}

/** Upper bound on the inverse history, so a long session cannot grow without limit. */
export const MAX_UNDO = 100;

/** Push one inverse onto a capped stack, dropping the oldest entry past the cap. */
function pushCapped(
  stack: readonly DeletionCommand[],
  command: DeletionCommand,
): readonly DeletionCommand[] {
  return [...stack, command].slice(-MAX_UNDO);
}

/** Start a session on the currently hydrated document. */
export function startDeletionSession(doc: CampaignDoc): DeletionSessionState {
  return { doc, undo: [], redo: [], pending: [], confirmed: false, dirty: false };
}

/** Soft-delete a Pin or panel; undoable until confirmation and a successful save. */
export function requestDelete(
  state: DeletionSessionState,
  target: DeletionTarget,
): DeletionSessionState {
  const { doc, inverse } = applyCommand(state.doc, { type: 'delete', target });
  return {
    doc,
    undo: pushCapped(state.undo, inverse),
    redo: [],
    pending: [...state.pending, inverse],
    // A fresh soft deletion needs a fresh confirmation, even when an earlier set
    // had already been confirmed but not yet saved.
    confirmed: false,
    dirty: false,
  };
}

/** Undo the most recent deletion (allowed until a save finalizes it). */
export function undo(state: DeletionSessionState): DeletionSessionState {
  const command = state.undo[state.undo.length - 1];
  if (command === undefined) return state;

  const { doc, inverse } = applyCommand(state.doc, command);
  return {
    doc,
    undo: state.undo.slice(0, -1),
    redo: pushCapped(state.redo, inverse),
    pending: state.pending.filter((entry) => entry !== command),
    confirmed: false,
    dirty: false,
  };
}

/** Re-apply the most recently undone deletion as a new soft deletion. */
export function redo(state: DeletionSessionState): DeletionSessionState {
  const command = state.redo[state.redo.length - 1];
  if (command === undefined) return state;

  const { doc, inverse } = applyCommand(state.doc, command);
  return {
    doc,
    undo: pushCapped(state.undo, inverse),
    redo: state.redo.slice(0, -1),
    pending: [...state.pending, inverse],
    confirmed: false,
    dirty: false,
  };
}

/**
 * Mark the current pending deletions as confirmed.
 *
 * Only from this point on may the caller request a save: an unconfirmed deletion is
 * session-only and must never reach disk (INV-4).
 */
export function confirmDeletions(state: DeletionSessionState): DeletionSessionState {
  if (state.pending.length === 0) return state;
  return { ...state, confirmed: true, dirty: true };
}

/** Whether the saved document contains the confirmed post-delete state. */
function isConfirmationDocument(saved: CampaignDoc, current: CampaignDoc): boolean {
  // The normal path passes the exact reference returned by documentForSave.
  // A structurally identical copy is equally safe to finalize, so accept it too
  // rather than leaving the session dirty forever.
  return saved === current || JSON.stringify(saved) === JSON.stringify(current);
}

/** A save of the confirmed post-delete state succeeded: the deletion is now hard. */
export function markSaveSucceeded(
  state: DeletionSessionState,
  saved: CampaignDoc,
): DeletionSessionState {
  if (!state.confirmed) {
    // A save triggered by unrelated edits must not harden an unconfirmed deletion.
    return { ...state, dirty: false };
  }
  if (!isConfirmationDocument(saved, state.doc)) {
    // The save began before confirmation (or before a later edit), so it wrote a
    // document that still contained the entity. Keep the inverse: only a save of
    // the post-delete state may harden the deletion (INV-4).
    return { ...state, dirty: true };
  }

  const pending = new Set(state.pending);
  return {
    ...state,
    undo: state.undo.filter((command) => !pending.has(command)),
    pending: [],
    confirmed: false,
    dirty: false,
  };
}

/** A save failed: keep every inverse, stay dirty so the save can be retried. */
export function markSaveFailed(state: DeletionSessionState): DeletionSessionState {
  if (state.pending.length === 0) return { ...state, dirty: false };
  return { ...state, dirty: true };
}

/**
 * The document a save is allowed to write.
 *
 * A soft deletion lives in the session only until the user confirms it. An autosave
 * triggered by an unrelated edit must not persist it early, so until confirmation this
 * restores every pending inverse before returning the document (INV-4). Once
 * confirmed, the post-delete document is returned unchanged.
 *
 * The save pipeline must serialize this view, not `state.doc`. `store/campaignSaver.ts`
 * takes a `getCampaign` callback; wire it as `() => documentForSave(session)` and pass
 * the same document to `markSaveSucceeded(session, saved)` when that save succeeds.
 */
export function documentForSave(state: DeletionSessionState): CampaignDoc {
  if (state.confirmed) return state.doc;

  let doc = state.doc;
  for (const command of [...state.pending].reverse()) {
    doc = applyCommand(doc, command).doc;
  }
  return doc;
}
