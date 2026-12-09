/**
 * Session half of the INV-4 undo contract (store layer).
 *
 * A deletion only becomes permanent after the user confirms it *and* a save of the
 * post-delete state succeeds. Until then the inverse command sits on the undo stack,
 * so a failed save or an undo restores the entity exactly (identity, position, links
 * and panel references).
 *
 * This module is pure state: it never touches storage, timers or React. The store
 * (`src/store/index.ts`) owns the session instance, derives `campaign` from it, and
 * wires `documentForSave`/`markSaveSucceeded` into the save path.
 */
import type { CampaignDoc } from '../domain/campaign.js';
import {
  applyCommand,
  type DeletionCommand,
  type DeletionTarget,
} from '../domain/deletion.js';
import { serializeCampaignDoc } from '../domain/serialize.js';

export interface DeletionSessionState {
  /** Current document with soft-deleted entities absent. */
  readonly doc: CampaignDoc;
  /** Inverse commands, oldest first. */
  readonly undo: readonly DeletionCommand[];
  readonly redo: readonly DeletionCommand[];
  /** Deleting but not yet confirmed: session-only, restored in the save view. */
  readonly pending: readonly DeletionCommand[];
  /** Confirmed deletions waiting for a save of the post-delete view. */
  readonly confirmedPending: readonly DeletionCommand[];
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
  return {
    doc,
    undo: [],
    redo: [],
    pending: [],
    confirmedPending: [],
    dirty: false,
  };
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
    confirmedPending: state.confirmedPending,
    // An earlier confirmed set is still waiting for its save.
    dirty: state.confirmedPending.length > 0,
  };
}

/** Undo the most recent deletion (allowed until a save finalizes it). */
export function undo(state: DeletionSessionState): DeletionSessionState {
  const command = state.undo[state.undo.length - 1];
  if (command === undefined) return state;

  const { doc, inverse } = applyCommand(state.doc, command);
  const confirmedPending = state.confirmedPending.filter((entry) => entry !== command);
  return {
    doc,
    undo: state.undo.slice(0, -1),
    redo: pushCapped(state.redo, inverse),
    pending: state.pending.filter((entry) => entry !== command),
    confirmedPending,
    dirty: confirmedPending.length > 0,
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
    confirmedPending: state.confirmedPending,
    dirty: state.confirmedPending.length > 0,
  };
}

/**
 * Mark every currently soft-deleted entity as confirmed.
 *
 * An earlier confirmed set stays confirmed when a later deletion arrives: only the
 * newly pending inverses move, so one in-flight save cannot be invalidated by an
 * unrelated fresh deletion.
 */
export function confirmDeletions(state: DeletionSessionState): DeletionSessionState {
  if (state.pending.length === 0) return state;
  return {
    ...state,
    pending: [],
    confirmedPending: [...state.confirmedPending, ...state.pending],
    dirty: true,
  };
}

/**
 * A save of the confirmed post-delete view succeeded: those deletions are now hard.
 *
 * `savedJson` is the exact text the storage seam wrote. It is compared with the
 * current save view on every call, so a save that began before a confirmation (or
 * that wrote stale bytes) cannot harden an inverse it did not persist. Later,
 * still-unconfirmed deletions stay pending and undoable.
 */
export function markSaveSucceeded(
  state: DeletionSessionState,
  savedJson: string,
): DeletionSessionState {
  const view = documentForSave(state);
  const serialized = serializeCampaignDoc(view);
  if (serialized.kind !== 'serialized' || serialized.json !== savedJson) {
    // Cannot prove the confirmed view reached disk; keep the inverses.
    return { ...state, dirty: state.confirmedPending.length > 0 };
  }

  const hardened = new Set(state.confirmedPending);
  return {
    ...state,
    undo: state.undo.filter((command) => !hardened.has(command)),
    confirmedPending: [],
    dirty: false,
  };
}

/** A save failed: keep every inverse, stay dirty while a confirmed set awaits one. */
export function markSaveFailed(state: DeletionSessionState): DeletionSessionState {
  return { ...state, dirty: state.confirmedPending.length > 0 };
}

/**
 * The document a save is allowed to write.
 *
 * Unconfirmed deletions are session-only: they are restored before returning the
 * document, so an autosave triggered by an unrelated edit cannot persist one early
 * (INV-4). Confirmed deletions stay absent — that is the view the user approved.
 *
 * The save pipeline must serialize this view, not `state.doc`. `store/campaignSaver.ts`
 * takes a `getCampaign` callback; wire it as `() => documentForSave(session)` and pass
 * the JSON it actually wrote to `markSaveSucceeded(session, savedJson)`.
 */
export function documentForSave(state: DeletionSessionState): CampaignDoc {
  let doc = state.doc;
  for (const command of [...state.pending].reverse()) {
    doc = applyCommand(doc, command).doc;
  }
  return doc;
}
