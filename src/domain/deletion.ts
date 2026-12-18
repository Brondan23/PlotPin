/**
 * Soft-delete commands and their inverses (Tech Spec v1.1 INV-4).
 *
 * A deletion is a domain command like any other: `applyCommand` returns the next
 * document plus the inverse command that restores it exactly. The store keeps the
 * inverse on the undo stack; nothing is removed from disk until the caller confirms
 * and a save succeeds (store/deletionSession.ts).
 *
 * Cascades are part of the command, not the caller: deleting a Pin also removes the
 * Event Links that referenced it, and deleting a panel removes every `panelIds`
 * reference, so the document never becomes referentially invalid (S3).
 *
 * Pure domain: imports types only.
 *
 * `commands.ts` is the unified entry point; `applyDeletionCommand` is its
 * delete/restore half, also usable on its own.
 */
import type {
  CampaignDoc,
  JournalLink,
  Marker,
  Panel,
  Uuid,
} from './campaign.js';

export type DeletionTarget =
  | { readonly entity: 'pin'; readonly id: Uuid }
  | { readonly entity: 'panel'; readonly id: Uuid };

/** Everything needed to restore a deleted Pin exactly where it was. */
export interface PinDeletion {
  readonly kind: 'pin';
  readonly marker: Marker;
  readonly markerIndex: number;
  readonly links: readonly IndexedLink[];
}

/** Everything needed to restore a deleted panel, its links and its references. */
export interface PanelDeletion {
  readonly kind: 'panel';
  readonly panel: Panel;
  readonly panelIndex: number;
  readonly links: readonly IndexedLink[];
  readonly panelRefs: readonly PanelRef[];
}

export interface IndexedLink {
  readonly link: JournalLink;
  readonly index: number;
}

export interface PanelRef {
  readonly markerId: Uuid;
  readonly panelId: Uuid;
  readonly index: number;
}

export type DeletionRecord = PinDeletion | PanelDeletion;

/**
 * The undoable deletion vocabulary.
 *
 * `delete` is the user command; `restore` is what the undo stack holds. Applying a
 * `restore` returns the matching `delete` as its inverse, so undo and redo compose
 * without a second code path.
 */
export type DeletionCommand =
  | { readonly type: 'delete'; readonly target: DeletionTarget }
  | { readonly type: 'restore'; readonly record: DeletionRecord };

export interface DeletionOutcome {
  readonly doc: CampaignDoc;
  /** The command that reverses `command` on `doc`. */
  readonly inverse: DeletionCommand;
}

/** A command named an entity that is not in the document. */
export class CommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandError';
  }
}

/**
 * Apply a deletion command and return its inverse. The full command vocabulary
 * (including Pins) enters through `applyCommand` in `commands.ts`.
 */
export function applyDeletionCommand(doc: CampaignDoc, command: DeletionCommand): DeletionOutcome {
  switch (command.type) {
    case 'delete':
      return applyDelete(doc, command.target);
    case 'restore':
      return applyRestore(doc, command.record);
  }
}

function applyDelete(doc: CampaignDoc, target: DeletionTarget): DeletionOutcome {
  return target.entity === 'pin' ? deletePin(doc, target.id) : deletePanel(doc, target.id);
}

function deletePin(doc: CampaignDoc, pinId: Uuid): DeletionOutcome {
  const markerIndex = doc.markers.findIndex((marker) => marker.id === pinId);
  const marker = doc.markers[markerIndex];
  if (marker === undefined) {
    throw new CommandError(`cannot delete Pin ${pinId}: it is not in the Campaign`);
  }

  const links = doc.journalLinks
    .map((link, index) => ({ link, index }))
    .filter(({ link }) => link.fromId === pinId || link.toId === pinId);

  const removal = new Set(links.map(({ index }) => index));
  return {
    doc: {
      ...doc,
      markers: doc.markers.filter((_, index) => index !== markerIndex),
      journalLinks: doc.journalLinks.filter((_, index) => !removal.has(index)),
    },
    inverse: {
      type: 'restore',
      record: { kind: 'pin', marker, markerIndex, links },
    },
  };
}

function deletePanel(doc: CampaignDoc, panelId: Uuid): DeletionOutcome {
  const panelIndex = doc.panels.findIndex((panel) => panel.id === panelId);
  const panel = doc.panels[panelIndex];
  if (panel === undefined) {
    throw new CommandError(`cannot delete panel ${panelId}: it is not in the Campaign`);
  }

  const links = doc.journalLinks
    .map((link, index) => ({ link, index }))
    .filter(({ link }) => link.fromId === panelId || link.toId === panelId);

  const panelRefs: PanelRef[] = [];
  const markers: Marker[] = [];
  for (const marker of doc.markers) {
    const kept: Uuid[] = [];
    marker.panelIds.forEach((id, index) => {
      if (id === panelId) {
        panelRefs.push({ markerId: marker.id, panelId, index });
      } else {
        kept.push(id);
      }
    });
    markers.push(kept.length === marker.panelIds.length ? marker : { ...marker, panelIds: kept });
  }

  const removal = new Set(links.map(({ index }) => index));
  return {
    doc: {
      ...doc,
      markers,
      panels: doc.panels.filter((_, index) => index !== panelIndex),
      journalLinks: doc.journalLinks.filter((_, index) => !removal.has(index)),
    },
    inverse: {
      type: 'restore',
      record: { kind: 'panel', panel, panelIndex, links, panelRefs },
    },
  };
}

function applyRestore(doc: CampaignDoc, record: DeletionRecord): DeletionOutcome {
  return record.kind === 'pin' ? restorePin(doc, record) : restorePanel(doc, record);
}

function restorePin(doc: CampaignDoc, record: PinDeletion): DeletionOutcome {
  if (doc.markers.some((marker) => marker.id === record.marker.id)) {
    throw new CommandError(`cannot restore Pin ${record.marker.id}: it is already present`);
  }

  return {
    doc: {
      ...doc,
      markers: insertAt(doc.markers, record.markerIndex, record.marker),
      journalLinks: restoreLinks(doc.journalLinks, record.links),
    },
    inverse: { type: 'delete', target: { entity: 'pin', id: record.marker.id } },
  };
}

function restorePanel(doc: CampaignDoc, record: PanelDeletion): DeletionOutcome {
  if (doc.panels.some((panel) => panel.id === record.panel.id)) {
    throw new CommandError(`cannot restore panel ${record.panel.id}: it is already present`);
  }

  const refsByMarker = new Map<Uuid, PanelRef[]>();
  for (const ref of record.panelRefs) {
    const refs = refsByMarker.get(ref.markerId) ?? [];
    refs.push(ref);
    refsByMarker.set(ref.markerId, refs);
  }

  const markers = doc.markers.map((marker) => {
    const refs = refsByMarker.get(marker.id);
    if (refs === undefined) return marker;
    let panelIds = [...marker.panelIds];
    for (const ref of [...refs].sort((a, b) => a.index - b.index)) {
      panelIds = insertAt(panelIds, ref.index, ref.panelId);
    }
    return { ...marker, panelIds };
  });

  return {
    doc: {
      ...doc,
      markers,
      panels: insertAt(doc.panels, record.panelIndex, record.panel),
      journalLinks: restoreLinks(doc.journalLinks, record.links),
    },
    inverse: { type: 'delete', target: { entity: 'panel', id: record.panel.id } },
  };
}

function restoreLinks(current: JournalLink[], removed: readonly IndexedLink[]): JournalLink[] {
  let links = [...current];
  for (const { link, index } of [...removed].sort((a, b) => a.index - b.index)) {
    links = insertAt(links, index, link);
  }
  return links;
}

function insertAt<T>(items: readonly T[], index: number, item: T): T[] {
  const next = [...items];
  next.splice(Math.min(index, next.length), 0, item);
  return next;
}
