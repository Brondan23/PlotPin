/**
 * Pin note workspace (pp-00021; panels in the document model).
 *
 * Lists the notes bound to the inspected Pin, creates notes, attaches or
 * detaches existing notes through `panelIds`, and opens the editor. Every
 * mutation is a domain command, so create/edit/bind/delete share one undo stack
 * and the unified autosave. Deletion is confirm-gated and undoable until a save
 * succeeds (INV-4).
 */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import {
  useAppStore,
  type Marker,
  type Panel,
  type PanelAssetPort,
  type Uuid,
} from '../../store/index.js';
import { PanelEditor } from './PanelEditor.js';

const NO_PANELS: readonly Panel[] = [];

export interface OpenPanelRequest {
  readonly panelId: Uuid;
  readonly token: number;
}

export interface PanelWorkspaceProps {
  readonly pin: Marker;
  readonly assetPort: PanelAssetPort;
  /** Bumped when the Pin menu's "Open notes" asks the workspace to take focus. */
  readonly focusToken: number;
  /** Quick Lookup can open one attached note directly in the editor. */
  readonly openPanelRequest?: OpenPanelRequest | null;
}

export function PanelWorkspace({
  pin,
  assetPort,
  focusToken,
  openPanelRequest = null,
}: PanelWorkspaceProps): ReactElement {
  const allPanels = useAppStore((state) => state.campaign?.panels ?? NO_PANELS);
  const [activePanelId, setActivePanelId] = useState<Uuid | null>(null);
  const [attachChoice, setAttachChoice] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const newPanelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setActivePanelId(null);
    setAttachChoice('');
    setConfirmingDelete(false);
  }, [pin.id]);

  useEffect(() => {
    if (focusToken > 0) newPanelRef.current?.focus();
  }, [focusToken]);

  useEffect(() => {
    if (openPanelRequest === null) return;
    if (!pin.panelIds.includes(openPanelRequest.panelId)) return;
    setActivePanelId(openPanelRequest.panelId);
  }, [openPanelRequest, pin.id, pin.panelIds]);

  const attached = pin.panelIds
    .map((panelId) => allPanels.find((panel) => panel.id === panelId))
    .filter((panel): panel is Panel => panel !== undefined);
  const attachedIds = new Set(attached.map((panel) => panel.id));
  const unattached = allPanels.filter((panel) => !attachedIds.has(panel.id));
  const activePanel =
    activePanelId === null
      ? null
      : attached.find((panel) => panel.id === activePanelId) ?? null;

  const detach = (panelId: Uuid): void => {
    useAppStore.getState().dispatch({ type: 'detachPanelFromPin', pinId: pin.id, panelId });
    if (activePanelId === panelId) setActivePanelId(null);
  };

  return (
    <section className="panel-workspace" aria-label="Notes">
      <div className="panel-workspace-head">
        <h3 className="panel-workspace-title">Notes</h3>
        <button
          type="button"
          className="panel-new-button"
          ref={newPanelRef}
          onClick={() => {
            const panelId = useAppStore
              .getState()
              .addPanel({ title: 'Untitled Note', bodyMarkdown: '', assetPaths: [] }, pin.id);
            if (panelId !== null) {
              setActivePanelId(panelId);
              setAttachChoice('');
            }
          }}
        >
          New Note
        </button>
      </div>

      {attached.length === 0 ? (
        <p className="surface-hint">No notes attached to this Pin yet.</p>
      ) : (
        <ul className="panel-list">
          {attached.map((panel) => (
            <li key={panel.id} className="panel-list-item">
              <span className="panel-list-title">{panel.title}</span>
              <button
                type="button"
                className="panel-list-action"
                aria-label={`Open ${panel.title}`}
                onClick={() => {
                  setActivePanelId(panel.id);
                }}
              >
                Open
              </button>
              <button
                type="button"
                className="panel-list-action"
                aria-label={`Detach ${panel.title}`}
                onClick={() => {
                  detach(panel.id);
                }}
              >
                Detach
              </button>
            </li>
          ))}
        </ul>
      )}

      {unattached.length > 0 ? (
        <div className="panel-attach-existing">
          <label className="panel-editor-field">
            <span>Attach existing note</span>
            <select
              className="panel-editor-input"
              aria-label="Attach existing note"
              value={attachChoice}
              onChange={(event) => {
                setAttachChoice(event.target.value);
              }}
            >
              <option value="">Choose a note…</option>
              {unattached.map((panel) => (
                <option key={panel.id} value={panel.id}>
                  {panel.title}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="panel-action-button"
            disabled={attachChoice === ''}
            onClick={() => {
              if (attachChoice === '') return;
              const panelId = attachChoice;
              useAppStore
                .getState()
                .dispatch({ type: 'attachPanelToPin', pinId: pin.id, panelId });
              setAttachChoice('');
              setActivePanelId(panelId);
            }}
          >
            Attach
          </button>
        </div>
      ) : null}

      {activePanel !== null ? (
        <div className="panel-editor-region">
          <PanelEditor key={activePanel.id} panel={activePanel} assetPort={assetPort} />
          <div className="panel-editor-footer">
            <button
              type="button"
              className="panel-action-button"
              onClick={() => {
                setActivePanelId(null);
              }}
            >
              Close note
            </button>
            <button
              type="button"
              className="panel-delete-button"
              onClick={() => {
                setConfirmingDelete(true);
              }}
            >
              Delete note…
            </button>
          </div>
        </div>
      ) : null}

      {confirmingDelete && activePanel !== null ? (
        <PanelDeleteDialog
          panel={activePanel}
          onConfirm={() => {
            useAppStore.getState().confirmDelete({ entity: 'panel', id: activePanel.id });
            setConfirmingDelete(false);
            setActivePanelId(null);
          }}
          onCancel={() => {
            setConfirmingDelete(false);
          }}
        />
      ) : null}
    </section>
  );
}

function onEscape(close: () => void) {
  return (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
}

function PanelDeleteDialog({
  panel,
  onConfirm,
  onCancel,
}: {
  readonly panel: Panel;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}): ReactElement {
  return (
    <div
      className="panel-delete-dialog"
      role="alertdialog"
      aria-label={`Delete ${panel.title}?`}
      onKeyDown={onEscape(onCancel)}
    >
      <h3 className="panel-delete-title">Delete &ldquo;{panel.title}&rdquo;?</h3>
      <p className="surface-hint">
        The note is removed from the Campaign and from every Pin. You can undo until a save
        completes.
      </p>
      <div className="panel-delete-actions">
        <button type="button" className="panel-delete-button" onClick={onConfirm}>
          Delete Note
        </button>
        <button type="button" autoFocus onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
