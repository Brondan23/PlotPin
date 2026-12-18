/**
 * Pin authoring overlays (pp-00019): the inline editor, the Pin menu and the
 * delete confirmation, drawn over the Map at the point the GM acted on.
 *
 * The overlays own only what is on screen (which one is open, its draft text).
 * Every change to the Campaign goes through the store's commands; a cancel
 * changes nothing. Escape and Enter are handled here and stopped, so they do
 * not also reach the Map's Pin cursor.
 */
import { useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import {
  useAppStore,
  type CampaignDoc,
  type Marker,
  type MarkerCategory,
  type Point,
  type Uuid,
} from '../store/index.js';
import { categoryLabel } from './pinLabels.js';

const CATEGORIES: readonly MarkerCategory[] = ['location', 'npc', 'quest', 'note'];

/** The one overlay open at a time, and the Map point it is anchored to. */
export type Authoring =
  | { readonly kind: 'create'; readonly mapId: Uuid; readonly position: Point; readonly anchor: Point }
  | { readonly kind: 'rename'; readonly pinId: Uuid; readonly anchor: Point }
  | { readonly kind: 'menu'; readonly pinId: Uuid; readonly anchor: Point }
  | { readonly kind: 'delete'; readonly pinId: Uuid };

interface PinAuthoringProps {
  readonly campaign: CampaignDoc | null;
  readonly authoring: Authoring | null;
  readonly onChange: (next: Authoring | null) => void;
}

/** Give the keyboard back to the Map's Pin browser after an overlay closes. */
function returnFocusToMap(): void {
  document.querySelector<HTMLElement>('.map-pin-proxy')?.focus();
}

export function PinAuthoring({ campaign, authoring, onChange }: PinAuthoringProps): ReactElement | null {
  if (campaign === null || authoring === null) return null;
  const close = (): void => {
    onChange(null);
    returnFocusToMap();
  };

  if (authoring.kind === 'create') {
    return (
      <PinEditor
        anchor={authoring.anchor}
        name=""
        category="location"
        onCommit={(name, category) => {
          useAppStore.getState().addPin({
            mapId: authoring.mapId,
            name,
            category,
            geometry: authoring.position,
          });
          close();
        }}
        onCancel={close}
      />
    );
  }

  const pin = campaign.markers.find((marker) => marker.id === authoring.pinId);
  if (pin === undefined) return null;

  switch (authoring.kind) {
    case 'rename':
      return (
        <PinEditor
          anchor={authoring.anchor}
          name={pin.name}
          category={pin.category}
          onCommit={(name, category) => {
            if (name !== pin.name || category !== pin.category) {
              useAppStore.getState().dispatch({ type: 'updatePin', pinId: pin.id, patch: { name, category } });
            }
            close();
          }}
          onCancel={close}
        />
      );
    case 'menu':
      return (
        <PinMenu
          anchor={authoring.anchor}
          pin={pin}
          panelCount={campaign.panels.filter((panel) => pin.panelIds.includes(panel.id)).length}
          onRename={() => {
            onChange({ kind: 'rename', pinId: pin.id, anchor: authoring.anchor });
          }}
          onToggleVisibility={() => {
            useAppStore.getState().dispatch({
              type: 'updatePin',
              pinId: pin.id,
              patch: { playerVisible: pin.playerVisible !== true },
            });
            close();
          }}
          onDelete={() => {
            onChange({ kind: 'delete', pinId: pin.id });
          }}
          onClose={close}
        />
      );
    case 'delete':
      return (
        <PinDeleteDialog
          campaign={campaign}
          pin={pin}
          onConfirm={() => {
            const store = useAppStore.getState();
            store.requestDelete({ entity: 'pin', id: pin.id });
            store.confirmPendingDeletions();
            close();
          }}
          onCancel={close}
        />
      );
  }
}

interface PinEditorProps {
  readonly anchor: Point;
  readonly name: string;
  readonly category: MarkerCategory;
  readonly onCommit: (name: string, category: MarkerCategory) => void;
  readonly onCancel: () => void;
}

/** Name and category for a new or renamed Pin. Enter commits, Escape cancels. */
function PinEditor({ anchor, name, category, onCommit, onCancel }: PinEditorProps): ReactElement {
  const [draftName, setDraftName] = useState(name);
  const [draftCategory, setDraftCategory] = useState(category);
  const trimmed = draftName.trim();

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === 'Enter' && trimmed !== '') {
      event.preventDefault();
      event.stopPropagation();
      onCommit(trimmed, draftCategory);
    }
  };

  return (
    <div
      className="pin-editor"
      role="dialog"
      aria-label="Pin details"
      style={{ left: anchor.x, top: anchor.y }}
      onKeyDown={onKeyDown}
    >
      <label className="pin-editor-field">
        <span>Name</span>
        <input
          className="pin-editor-input"
          autoFocus
          value={draftName}
          onChange={(event) => {
            setDraftName(event.target.value);
          }}
        />
      </label>
      <label className="pin-editor-field">
        <span>Category</span>
        <select
          className="pin-editor-select"
          value={draftCategory}
          onChange={(event) => {
            setDraftCategory(event.target.value as MarkerCategory);
          }}
        >
          {CATEGORIES.map((option) => (
            <option key={option} value={option}>
              {categoryLabel(option)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

interface PinMenuProps {
  readonly anchor: Point;
  readonly pin: Marker;
  readonly panelCount: number;
  readonly onRename: () => void;
  readonly onToggleVisibility: () => void;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}

/** Actions on one Pin. "Open panels" is a placeholder until panel editing lands (pp-00021). */
function PinMenu({ anchor, pin, panelCount, onRename, onToggleVisibility, onDelete, onClose }: PinMenuProps): ReactElement {
  const [panelNote, setPanelNote] = useState<string | null>(null);
  const visibilityAction = pin.playerVisible === true ? 'Hide from players' : 'Show to players';

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };

  return (
    <div
      className="pin-menu"
      role="menu"
      aria-label={`${pin.name} actions`}
      style={{ left: anchor.x, top: anchor.y }}
      onKeyDown={onKeyDown}
    >
      <button type="button" role="menuitem" className="pin-menu-item" onClick={onRename}>
        Rename or recategorize
      </button>
      <button type="button" role="menuitem" className="pin-menu-item" onClick={onToggleVisibility}>
        {visibilityAction}
      </button>
      <button
        type="button"
        role="menuitem"
        className="pin-menu-item"
        onClick={() => {
          setPanelNote(`${String(panelCount)} panel${panelCount === 1 ? '' : 's'} attached. Panel editing arrives with pp-00021.`);
        }}
      >
        Open panels
      </button>
      {panelNote !== null ? <p className="pin-menu-note">{panelNote}</p> : null}
      <button type="button" role="menuitem" className="pin-menu-item pin-menu-danger" onClick={onDelete}>
        Delete…
      </button>
    </div>
  );
}

interface PinDeleteDialogProps {
  readonly campaign: CampaignDoc;
  readonly pin: Marker;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/**
 * Confirm a Pin deletion and list what goes with it. Confirming soft-deletes the
 * Pin and its Event Links; they stay undoable until a save writes the result.
 */
function PinDeleteDialog({ campaign, pin, onConfirm, onCancel }: PinDeleteDialogProps): ReactElement {
  const panels = campaign.panels.filter((panel) => pin.panelIds.includes(panel.id));
  const links = campaign.journalLinks.filter((link) => link.fromId === pin.id || link.toId === pin.id);
  const nameOf = (id: Uuid): string =>
    campaign.markers.find((marker) => marker.id === id)?.name
    ?? campaign.panels.find((panel) => panel.id === id)?.title
    ?? 'Unknown';

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  };

  return (
    <div className="pin-delete-dialog" role="alertdialog" aria-label={`Delete ${pin.name}?`} onKeyDown={onKeyDown}>
      <h2 className="pin-delete-title">Delete &ldquo;{pin.name}&rdquo;?</h2>
      <p className="surface-hint">You can undo this until the next save.</p>
      <h3 className="pin-delete-heading">Attached panels</h3>
      {panels.length === 0 ? (
        <p className="surface-hint">None</p>
      ) : (
        <ul className="pin-delete-list">
          {panels.map((panel) => (
            <li key={panel.id}>{panel.title}</li>
          ))}
        </ul>
      )}
      <h3 className="pin-delete-heading">Event Links</h3>
      {links.length === 0 ? (
        <p className="surface-hint">None</p>
      ) : (
        <ul className="pin-delete-list">
          {links.map((link) => (
            <li key={link.id}>
              {nameOf(link.fromId)} · {link.label} · {nameOf(link.toId)}
            </li>
          ))}
        </ul>
      )}
      <div className="pin-delete-actions">
        <button type="button" className="pin-delete-confirm" onClick={onConfirm}>
          Delete Pin
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
