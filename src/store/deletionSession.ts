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
  type CampaignCommand,
  type DeletionTarget,
} from '../domain/commands.js';
import { serializeCampaignDoc } from '../domain/serialize.js';

export interface DeletionSessionState {
  /** Current document with soft-deleted entities absent. */
  readonly doc: CampaignDoc;
  /** Inverse commands of every GM command, oldest first. */
  readonly undo: readonly CampaignCommand[];
  readonly redo: readonly CampaignCommand[];
  /** Deletions not yet confirmed: session-only, restored in the save view. */
  readonly pending: readonly CampaignCommand[];
  /** Confirmed deletions waiting for a save of the post-delete view. */
  readonly confirmedPending: readonly CampaignCommand[];
  /** True only when a confirmed deletion is waiting for a save. */
  readonly dirty: boolean;
}

/** Upper bound on the inverse history, so a long session cannot grow without limit. */
const MAX_UNDO = 100;

/** Push one inverse onto a capped stack, dropping the oldest entry past the cap. */
function pushCapped(
  stack: readonly CampaignCommand[],
  command: CampaignCommand,
): readonly CampaignCommand[] {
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
  return dispatchCommand(state, { type: 'delete', target });
}

/**
 * Apply one GM command and push its inverse on the undo stack.
 *
 * A deletion also becomes pending: it stays session-only until the user
 * confirms it. Every other command needs no confirmation — nothing is deleted —
 * so it only clears the redo stack like any new edit.
 */
export function dispatchCommand(
  state: DeletionSessionState,
  command: CampaignCommand,
): DeletionSessionState {
  const { doc, inverse } = applyCommand(state.doc, command);
  return {
    doc,
    undo: pushCapped(state.undo, inverse),
    redo: [],
    pending: command.type === 'delete' ? [...state.pending, inverse] : state.pending,
    confirmedPending: state.confirmedPending,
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

/** Re-apply the most recently undone command; a undone deletion becomes pending again. */
export function redo(state: DeletionSessionState): DeletionSessionState {
  const command = state.redo[state.redo.length - 1];
  if (command === undefined) return state;

  const { doc, inverse } = applyCommand(state.doc, command);
  return {
    doc,
    undo: pushCapped(state.undo, inverse),
    redo: state.redo.slice(0, -1),
    pending: command.type === 'delete' ? [...state.pending, inverse] : state.pending,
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

/** The entity ids a command reads or writes. */
function entitiesOf(command: CampaignCommand): readonly string[] {
  switch (command.type) {
    case 'delete':
      return [command.target.id];
    case 'restore':
      return [command.record.kind === 'pin' ? command.record.marker.id : command.record.panel.id];
    case 'addPin':
      return [command.pin.id];
    case 'movePin':
      return [command.pinId];
    case 'updatePin':
      return [command.pinId];
    case 'restorePin':
      return [command.pin.id];
    case 'addPanel':
      return command.attachToPinId === undefined
        ? [command.panel.id]
        : [command.panel.id, command.attachToPinId];
    case 'updatePanel':
      return [command.panelId];
    case 'restorePanel':
      return [command.panel.id];
    case 'attachPanelToPin':
    case 'detachPanelFromPin':
      return [command.pinId, command.panelId];
  }
}

/**
 * A save of the confirmed post-delete view succeeded: those deletions are now hard.
 *
 * `savedJson` is the exact text the storage seam wrote. It is compared with the
 * current save view on every call, so a save that began before a confirmation (or
 * that wrote stale bytes) cannot harden an inverse it did not persist. Later,
 * still-unconfirmed deletions stay pending and undoable.
 *
 * Hardening also retires every other history entry on the deleted entities: an
 * earlier move or add of a Pin that is now permanently gone can never be undone,
 * and leaving it on the stack would make the next undo throw and wedge the stack.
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
  const gone = new Set(state.confirmedPending.flatMap(entitiesOf));
  const applicable = (command: CampaignCommand): boolean =>
    !hardened.has(command) && !entitiesOf(command).some((id) => gone.has(id));
  return {
    ...state,
    undo: state.undo.filter(applicable),
    redo: state.redo.filter(applicable),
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
