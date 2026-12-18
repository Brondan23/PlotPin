/**
 * The Campaign command vocabulary (Tech Spec v1.1 §5.3 INV-4, Architecture Doc §5.5).
 *
 * Every mutation of the Campaign is a command: `applyCommand` returns the next
 * document together with the exact inverse. The store pushes that inverse onto
 * the GM undo stack, marks the Campaign dirty and arms the autosave. A command
 * never edits a document in place, and nothing here reads a clock or generates
 * an id — a caller supplies both when it creates a Pin (`newPin`).
 *
 * Pin edits (`movePin`, `updatePin`) share one inverse, `restorePin`: the Pin as
 * it was before the edit, put back field for field. That is what keeps an absent
 * `playerVisible` absent after an undo (S7) and restores an exact position.
 *
 * Pure domain: imports nothing above `domain/`.
 */
import type {
  CampaignDoc,
  IsoTimestamp,
  Marker,
  MarkerCategory,
  Point,
  Uuid,
} from './campaign.js';
import { applyDeletionCommand, CommandError, type DeletionCommand } from './deletion.js';

/** Fields of a Pin a GM may edit. Unlisted fields keep their values. */
export interface PinPatch {
  readonly name?: string;
  readonly category?: MarkerCategory;
  /** S7: written only when the GM sets it; an untouched Pin stays as loaded. */
  readonly playerVisible?: boolean;
}

export type PinCommand =
  /** Append a Pin the caller built with `newPin`. Its inverse is the deletion. */
  | { readonly type: 'addPin'; readonly pin: Marker }
  /** Move one Pin to an image-pixel position. */
  | { readonly type: 'movePin'; readonly pinId: Uuid; readonly to: Point }
  /** Change a Pin's name, category or player visibility. */
  | { readonly type: 'updatePin'; readonly pinId: Uuid; readonly patch: PinPatch }
  /**
   * Replace a Pin with this exact revision. Never dispatched by the UI: it is
   * the inverse of `movePin` and `updatePin`, so undo restores every field.
   */
  | { readonly type: 'restorePin'; readonly pin: Marker };

export type CampaignCommand = DeletionCommand | PinCommand;

/** The document after a command, and the command that reverses it on that document. */
export interface CommandOutcome {
  readonly doc: CampaignDoc;
  readonly inverse: CampaignCommand;
}

export { CommandError, type DeletionRecord, type DeletionTarget } from './deletion.js';

/** Everything a new Pin needs that the Map cannot supply. */
export interface PinIdentity {
  readonly id: Uuid;
  readonly now: IsoTimestamp;
}

/** A Pin as the GM places it, before identity and defaults are filled in. */
export interface PinDraft {
  readonly mapId: Uuid;
  readonly name: string;
  readonly category: MarkerCategory;
  readonly geometry: Point;
  /** Set only when the GM makes the Pin visible; a hidden Pin leaves the field absent (S7). */
  readonly playerVisible?: boolean;
}

/** A fresh, unvisited Pin. Absent `playerVisible` reads as hidden (S7). */
export function newPin(draft: PinDraft, identity: PinIdentity): Marker {
  return {
    id: identity.id,
    mapId: draft.mapId,
    name: draft.name,
    category: draft.category,
    geometry: { type: 'point', x: draft.geometry.x, y: draft.geometry.y },
    ...(draft.playerVisible === true ? { playerVisible: true } : {}),
    visitedAt: null,
    panelIds: [],
    journalEntryIds: [],
    createdAt: identity.now,
    updatedAt: identity.now,
  };
}

/** Apply `command` and return its inverse. Throws `CommandError` on a stale command. */
export function applyCommand(doc: CampaignDoc, command: CampaignCommand): CommandOutcome {
  switch (command.type) {
    case 'delete':
    case 'restore':
      return applyDeletionCommand(doc, command);
    case 'addPin':
      return addPin(doc, command.pin);
    case 'movePin':
      return movePin(doc, command.pinId, command.to);
    case 'updatePin':
      return updatePin(doc, command.pinId, command.patch);
    case 'restorePin':
      return replacePin(doc, command.pin);
  }
}

function addPin(doc: CampaignDoc, pin: Marker): CommandOutcome {
  if (doc.markers.some((marker) => marker.id === pin.id)) {
    throw new CommandError(`cannot add Pin ${pin.id}: a Pin with that id is already in the Campaign`);
  }
  return {
    doc: { ...doc, markers: [...doc.markers, pin] },
    inverse: { type: 'delete', target: { entity: 'pin', id: pin.id } },
  };
}

function movePin(doc: CampaignDoc, pinId: Uuid, to: Point): CommandOutcome {
  const current = pinById(doc, pinId);
  const geometry: Marker['geometry'] = { type: 'point', x: to.x, y: to.y };
  return replacePin(doc, { ...current, geometry });
}

function updatePin(doc: CampaignDoc, pinId: Uuid, patch: PinPatch): CommandOutcome {
  const current = pinById(doc, pinId);
  return replacePin(doc, { ...current, ...patch });
}

/** Put `pin` in place of the Pin with its id; the inverse holds the revision it replaced. */
function replacePin(doc: CampaignDoc, pin: Marker): CommandOutcome {
  const current = pinById(doc, pin.id);
  return {
    doc: { ...doc, markers: doc.markers.map((marker) => (marker.id === pin.id ? pin : marker)) },
    inverse: { type: 'restorePin', pin: current },
  };
}

function pinById(doc: CampaignDoc, pinId: Uuid): Marker {
  const pin = doc.markers.find((marker) => marker.id === pinId);
  if (pin === undefined) {
    throw new CommandError(`cannot edit Pin ${pinId}: it is not in the Campaign`);
  }
  return pin;
}
