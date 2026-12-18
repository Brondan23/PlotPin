/**
 * Pin authoring overlays (pp-00019): the inline editor, the Pin menu and the
 * delete confirmation, drawn over the Map at the point the GM acted on.
 *
 * The overlays own only what is on screen (which one is open, its draft text).
 * Every change to the Campaign goes through the store's commands; a cancel
 * changes nothing. Escape closes an overlay and is stopped there, so it does not
 * also reach the Map's Pin cursor.
 */
import { useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import {
  useAppStore,
  type CampaignDoc,
  type Marker,
  type MarkerCategory,
  type Point,
  type PinPatch,
  type Uuid,
} from '../store/index.js';
import { categoryLabel } from './pinLabels.js';
import { useViewportSurface } from './MapViewport.js';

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

/** A keydown handler that closes an overlay on Escape and stops the event there. */
function onEscape(close: () => void) {
  return (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
}

export function PinAuthoring({ campaign, authoring, onChange }: PinAuthoringProps): ReactElement | null {
  if (campaign === null || authoring === null) return null;
  const close = (): void => {
    onChange(null);
    returnFocusToMap();
  };

  // Anchor follows the active Map/view so overlays stay anchored even after pan/zoom.
  const { surfaceRef } = useViewportSurface();

  let anchor: Point | null = null;
  if (authoring.kind === 'create') {
    const container = surfaceRef.current?.imagePointToContainer(authoring.position);
    if (container !== undefined) anchor = container;
  } else if (authoring.kind === 'menu' || authoring.kind === 'rename') {
    const pin = campaign.markers.find((marker) => marker.id === authoring.pinId);
    if (pin !== undefined) {
      const container = surfaceRef.current?.imagePointToContainer(pin.geometry);
      if (container !== undefined) anchor = container;
    }
  }
  // The overlay is only rendered when a Map is active; fall back to the origin
  // when no anchor can be computed so the rest of the JSX stays type-safe.
  const anchorPoint: Point = anchor ?? { x: 0, y: 0 };

  if (authoring.kind === 'create') {
    return (
      <PinEditor
        anchor={anchorPoint}
        name=""
        category="location"
        playerVisible={false}
        onCommit={(draft) => {
          useAppStore.getState().addPin({
            mapId: authoring.mapId,
            name: draft.name,
            category: draft.category,
            playerVisible: draft.playerVisible,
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
          anchor={anchorPoint}
          name={pin.name}
          category={pin.category}
          playerVisible={pin.playerVisible === true}
          onCommit={(draft) => {
            const patch = changedFields(pin, draft);
            if (patch !== null) {
              useAppStore.getState().dispatch({ type: 'updatePin', pinId: pin.id, patch });
            }
            close();
          }}
          onCancel={close}
        />
      );
    case 'menu':
      return (
        <PinMenu
          anchor={anchorPoint}
          pin={pin}
          onRename={() => {
            onChange({ kind: 'rename', pinId: pin.id, anchor: anchorPoint });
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
            useAppStore.getState().confirmDelete({ entity: 'pin', id: pin.id });
            close();
          }}
          onCancel={close}
        />
      );
  }
}

/** The editor's fields that differ from the Pin, or null when nothing changed. */
function changedFields(pin: Marker, draft: EditorDraft): PinPatch | null {
  const patch: { name?: string; category?: MarkerCategory; playerVisible?: boolean } = {};
  if (draft.name !== pin.name) patch.name = draft.name;
  if (draft.category !== pin.category) patch.category = draft.category;
  if (draft.playerVisible !== (pin.playerVisible === true)) patch.playerVisible = draft.playerVisible;
  return Object.keys(patch).length === 0 ? null : patch;
}

/** What the editor holds when the GM commits it. */
interface EditorDraft {
  readonly name: string;
  readonly category: MarkerCategory;
  readonly playerVisible: boolean;
}

interface PinEditorProps {
  readonly anchor: Point;
  readonly name: string;
  readonly category: MarkerCategory;
  readonly playerVisible: boolean;
  readonly onCommit: (draft: EditorDraft) => void;
  readonly onCancel: () => void;
}

/** Name, category and player visibility for a new or renamed Pin. Enter or Save commits, Escape cancels. */
function PinEditor({ anchor, name, category, playerVisible, onCommit, onCancel }: PinEditorProps): ReactElement {
  const [draftName, setDraftName] = useState(name);
  const [draftCategory, setDraftCategory] = useState(category);
  const [draftVisible, setDraftVisible] = useState(playerVisible);
  const trimmed = draftName.trim();
  const escape = onEscape(onCancel);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Enter' && trimmed !== '') {
      event.preventDefault();
      event.stopPropagation();
      onCommit({ name: trimmed, category: draftCategory, playerVisible: draftVisible });
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      // treat as commit (Enter) – save changes and close
      event.preventDefault();
      event.stopPropagation();
      onCommit({ name: trimmed, category: draftCategory, playerVisible: draftVisible });
      return;
    }
    escape(event);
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
      <label className="pin-editor-field pin-editor-check">
        <input
          type="checkbox"
          checked={draftVisible}
          onChange={(event) => {
            setDraftVisible(event.target.checked);
          }}
        />
        <span>Visible to players</span>
      </label>
      <div className="pin-editor-actions">
        <button
          type="button"
          className="pin-editor-save"
          disabled={trimmed === ''}
          onClick={() => {
            if (trimmed === '') return;
            onCommit({ name: trimmed, category: draftCategory, playerVisible: draftVisible });
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
}

interface PinMenuProps {
  readonly anchor: Point;
  readonly pin: Marker;
  readonly onRename: () => void;
  readonly onToggleVisibility: () => void;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}

/**
 * Actions on one Pin. Focus moves to the first action on open, so Escape reaches
 * this menu rather than the Map. "Open panels" is a placeholder until panel
 * editing lands (pp-00021).
 */
function PinMenu({ anchor, pin, onRename, onToggleVisibility, onDelete, onClose }: PinMenuProps): ReactElement {
  const [panelNote, setPanelNote] = useState<string | null>(null);
  const visibilityAction = pin.playerVisible === true ? 'Hide from players' : 'Show to players';

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    // Normalize key name/code so both "Delete" and German "Entf"/"Backspace" work.
    const keyName = event.key || event.code;
    const normalizedKey = keyName.toLowerCase();

    if (normalizedKey === 'escape') {
      onEscape(onClose)(event);
      return;
    }
    if (normalizedKey === 'delete' || normalizedKey === 'del') {
      event.preventDefault();
      event.stopPropagation();
      onDelete();
      return;
    }
    if (normalizedKey === 'backspace') {
      event.preventDefault();
      event.stopPropagation();
      onDelete();
      return;
    }
    if (normalizedKey === 'arrowdown' || normalizedKey === 'arrowup' || normalizedKey === 'home' || normalizedKey === 'end') {
      event.preventDefault();
      event.stopPropagation();
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
      if (items.length === 0) return;
      const current = items.findIndex((item) => item === document.activeElement);
      const base = current === -1 ? 0 : current;
      const next = normalizedKey === 'home'
        ? 0
        : normalizedKey === 'end'
          ? items.length - 1
          : normalizedKey === 'arrowdown'
            ? (base + 1) % items.length
            : (base - 1 + items.length) % items.length;
      items[next]?.focus();
      return;
    }
    // let other keys bubble (e.g. typing in a focused input inside the menu would be unusual)
  };

  return (
    <div
      className="pin-menu"
      role="menu"
      aria-label={`${pin.name} actions`}
      style={{ left: anchor.x, top: anchor.y }}
      onKeyDown={onKeyDown}
    >
      <button type="button" role="menuitem" className="pin-menu-item" autoFocus onClick={onRename}>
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
          setPanelNote('Panel editing is not available yet.');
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
 * Attached panels are kept in the Campaign. Cancel has focus, so Enter does not delete.
 */
function PinDeleteDialog({ campaign, pin, onConfirm, onCancel }: PinDeleteDialogProps): ReactElement {
  const panels = campaign.panels.filter((panel) => pin.panelIds.includes(panel.id));
  const links = campaign.journalLinks.filter((link) => link.fromId === pin.id || link.toId === pin.id);
  const nameOf = (id: Uuid): string =>
    campaign.markers.find((marker) => marker.id === id)?.name
    ?? campaign.panels.find((panel) => panel.id === id)?.title
    ?? 'Unknown';

  return (
    <div
      className="pin-delete-dialog"
      role="alertdialog"
      aria-label={`Delete ${pin.name}?`}
      onKeyDown={onEscape(onCancel)}
    >
      <h2 className="pin-delete-title">Delete &ldquo;{pin.name}&rdquo;?</h2>
      <p className="surface-hint">You can undo this until the next save.</p>
      <h3 className="pin-delete-heading">Attached panels</h3>
      {panels.length === 0 ? (
        <p className="surface-hint">None</p>
      ) : (
        <>
          <ul className="pin-delete-list">
            {panels.map((panel) => (
              <li key={panel.id}>{panel.title}</li>
            ))}
          </ul>
          <p className="surface-hint">Panels stay in the Campaign.</p>
        </>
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
        <button type="button" autoFocus onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
