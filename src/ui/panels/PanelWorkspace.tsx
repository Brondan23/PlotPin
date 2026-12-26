/**
 * Pin note workspace (pp-00021; panels in the document model).
 *
 * Lists the notes bound to the inspected Pin, creates notes, attaches,
 * detaches or deletes them through `panelIds`, and opens the editor. Every
 * mutation is a domain command, so create/edit/bind/delete share one undo stack
 * and the unified autosave. Deletion is confirm-gated and undoable until a save
 * succeeds (INV-4).
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import {
  useAppStore,
  type Marker,
  type Panel,
  type PanelAssetPort,
  type Uuid,
} from '../../store/index.js';
import { PanelDeleteDialog } from './PanelDeleteDialog.js';
import { PanelEditor } from './PanelEditor.js';
import { PanelReader } from './PanelReader.js';
import { usePanelDelete } from './usePanelDelete.js';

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
  const attached = pin.panelIds
    .map((panelId) => allPanels.find((panel) => panel.id === panelId))
    .filter((panel): panel is Panel => panel !== undefined);
  const {
    panel: pendingDeletePanel,
    request: requestDelete,
    cancel: cancelDelete,
    confirm: confirmPanelDelete,
  } = usePanelDelete(attached);
  const [activePanelId, setActivePanelId] = useState<Uuid | null>(null);
  const [editingPanelId, setEditingPanelId] = useState<Uuid | null>(null);
  const [attachChoice, setAttachChoice] = useState('');
  const newPanelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setActivePanelId(null);
    setEditingPanelId(null);
    setAttachChoice('');
    cancelDelete();
  }, [pin.id, cancelDelete]);

  useEffect(() => {
    if (focusToken > 0) newPanelRef.current?.focus();
  }, [focusToken]);

  useEffect(() => {
    if (openPanelRequest === null) return;
    if (!pin.panelIds.includes(openPanelRequest.panelId)) return;
    setActivePanelId(openPanelRequest.panelId);
    setEditingPanelId(null);
  }, [openPanelRequest, pin.id, pin.panelIds]);

  const attachedIds = new Set(attached.map((panel) => panel.id));
  const unattached = allPanels.filter((panel) => !attachedIds.has(panel.id));
  const activePanel =
    activePanelId === null
      ? null
      : attached.find((panel) => panel.id === activePanelId) ?? null;

  const detach = (panelId: Uuid): void => {
    useAppStore.getState().dispatch({ type: 'detachPanelFromPin', pinId: pin.id, panelId });
    if (activePanelId === panelId) {
      setActivePanelId(null);
      setEditingPanelId(null);
    }
  };

  const confirmDelete = (): void => {
    const panelId = confirmPanelDelete();
    if (panelId !== null && activePanelId === panelId) {
      setActivePanelId(null);
      setEditingPanelId(null);
    }
  };

  const closeActivePanel = (): void => {
    setActivePanelId(null);
    setEditingPanelId(null);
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
              setEditingPanelId(panelId);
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
                  setEditingPanelId(null);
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
              <button
                type="button"
                className="panel-list-action panel-list-delete"
                aria-label={`Delete ${panel.title}`}
                onClick={() => {
                  requestDelete(panel.id);
                }}
              >
                Delete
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
              setEditingPanelId(null);
            }}
          >
            Attach
          </button>
        </div>
      ) : null}

      {activePanel !== null ? (
        <div className="panel-editor-region">
          {editingPanelId === activePanel.id ? (
            <PanelEditor key={activePanel.id} panel={activePanel} assetPort={assetPort} />
          ) : (
            <PanelReader
              key={activePanel.id}
              panel={activePanel}
              assetPort={assetPort}
              onEdit={() => {
                setEditingPanelId(activePanel.id);
              }}
            />
          )}
          <div className="panel-editor-footer">
            <button
              type="button"
              className="panel-action-button"
              onClick={closeActivePanel}
            >
              Close note
            </button>
            <button
              type="button"
              className="panel-delete-button"
              onClick={() => {
                requestDelete(activePanel.id);
              }}
            >
              Delete note…
            </button>
          </div>
        </div>
      ) : null}

      {pendingDeletePanel !== null ? (
        <PanelDeleteDialog
          panel={pendingDeletePanel}
          onConfirm={confirmDelete}
          onCancel={cancelDelete}
        />
      ) : null}
    </section>
  );
}
