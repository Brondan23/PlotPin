/**
 * Pin note workspace (pp-00021; panels in the document model).
 *
 * Lists the notes bound to the inspected Pin, creates notes, attaches,
 * detaches or deletes them through `panelIds`, and opens an attached note
 * read-only until the GM chooses Edit. New and edited notes stay local drafts
 * until Save note; saved edits, bindings and deletion are domain commands, so
 * they share one undo stack and the unified autosave. Deletion is confirm-gated
 * and undoable until a save succeeds (INV-4).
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

type OpenPanelState =
  | { readonly kind: 'panel'; readonly panelId: Uuid; readonly editing: boolean }
  | { readonly kind: 'new' };

function openPanelFor(
  state: OpenPanelState | null,
  panelId: Uuid,
): Extract<OpenPanelState, { readonly kind: 'panel' }> | null {
  return state?.kind === 'panel' && state.panelId === panelId ? state : null;
}

export interface OpenPanelRequest {
  readonly panelId: Uuid;
  readonly token: number;
}

export interface PanelWorkspaceProps {
  readonly pin: Marker;
  readonly assetPort: PanelAssetPort;
  /** Bumped when the Pin menu's "Open notes" asks the workspace to take focus. */
  readonly focusToken: number;
  /** Quick Lookup can open one attached note directly in the read-only view. */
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
  const [openPanelState, setOpenPanelState] = useState<OpenPanelState | null>(null);
  const [attachChoice, setAttachChoice] = useState('');
  const newPanelRef = useRef<HTMLButtonElement>(null);
  const handledOpenRequestRef = useRef<number | null>(null);

  useEffect(() => {
    setOpenPanelState(null);
    setAttachChoice('');
    cancelDelete();
  }, [pin.id, cancelDelete]);

  useEffect(() => {
    if (focusToken > 0) newPanelRef.current?.focus();
  }, [focusToken]);

  useEffect(() => {
    if (openPanelRequest === null) return;
    // Consume each request once: saving a new Note changes pin.panelIds and
    // must not replay the request over the note that was just saved.
    if (handledOpenRequestRef.current === openPanelRequest.token) return;
    if (!pin.panelIds.includes(openPanelRequest.panelId)) return;
    handledOpenRequestRef.current = openPanelRequest.token;
    setOpenPanelState({ kind: 'panel', panelId: openPanelRequest.panelId, editing: false });
  }, [openPanelRequest, pin.id, pin.panelIds]);

  const attachedIds = new Set(attached.map((panel) => panel.id));
  const unattached = allPanels.filter((panel) => !attachedIds.has(panel.id));
  const showPanel = (panelId: Uuid): void => {
    setOpenPanelState({ kind: 'panel', panelId, editing: false });
  };

  const detach = (panelId: Uuid): void => {
    useAppStore.getState().dispatch({ type: 'detachPanelFromPin', pinId: pin.id, panelId });
    if (openPanelFor(openPanelState, panelId) !== null) setOpenPanelState(null);
  };

  const confirmDelete = (): void => {
    const panelId = confirmPanelDelete();
    if (panelId !== null && openPanelFor(openPanelState, panelId) !== null) {
      setOpenPanelState(null);
    }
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
            setOpenPanelState({ kind: 'new' });
            setAttachChoice('');
          }}
        >
          New Note
        </button>
      </div>

      {attached.length === 0 && openPanelState?.kind !== 'new' ? (
        <p className="surface-hint">No notes attached to this Pin yet.</p>
      ) : (
        <ul className="panel-list">
          {attached.map((panel) => {
            const openForPanel = openPanelFor(openPanelState, panel.id);
            const isOpen = openForPanel !== null;
            const isEditing = openForPanel?.editing === true;
            const toggleLabel = isOpen ? 'Close' : 'Open';
            return (
              <li key={panel.id} className="panel-list-item">
                <div className="panel-list-row">
                  <span className="panel-list-title">{panel.title}</span>
                  <button
                    type="button"
                    className="panel-list-action"
                    aria-label={`${toggleLabel} ${panel.title}`}
                    onClick={() => {
                      if (isOpen) setOpenPanelState(null);
                      else showPanel(panel.id);
                    }}
                  >
                    {toggleLabel}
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
                </div>
                {isOpen ? (
                  <div className="panel-open-region">
                    {isEditing ? (
                      <PanelEditor
                        panel={panel}
                        pinId={pin.id}
                        assetPort={assetPort}
                        onSaved={showPanel}
                        onCancel={() => {
                          showPanel(panel.id);
                        }}
                      />
                    ) : (
                      <PanelReader
                        panel={panel}
                        assetPort={assetPort}
                        onEdit={() => {
                          setOpenPanelState({ kind: 'panel', panelId: panel.id, editing: true });
                        }}
                      />
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
          {openPanelState?.kind === 'new' ? (
            <li className="panel-list-item">
              <div className="panel-list-row">
                <span className="panel-list-title">New note</span>
              </div>
              <div className="panel-open-region">
                <PanelEditor
                  pinId={pin.id}
                  assetPort={assetPort}
                  onSaved={showPanel}
                  onCancel={() => {
                    setOpenPanelState(null);
                  }}
                />
              </div>
            </li>
          ) : null}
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
              showPanel(panelId);
            }}
          >
            Attach
          </button>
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
