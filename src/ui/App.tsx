import { useCallback, useMemo, useEffect, useRef, useState, type ReactElement } from 'react';
import {
  createPanelAssetPort,
  useAppStore,
  type Marker,
  type SessionStorage,
  type Uuid,
} from '../store/index.js';
import type { RasterSource } from '../viewport/RasterSource.js';
import { Inspector } from './Inspector.js';
import { MapViewport } from './MapViewport.js';
import { OpenCampaignPanel } from './OpenCampaignPanel.js';
import { PinAuthoring, type Authoring } from './PinAuthoring.js';
import { RecoverySurface } from './RecoverySurface.js';
import type { PinGestures } from './hooks/usePinGestures.js';
import './App.css';

const NO_MARKERS: readonly Marker[] = [];

function mapSurfaceMessage(hasCampaign: boolean): string {
  return hasCampaign ? 'Choose a Map to begin.' : 'No Campaign open yet.';
}

/** True while the GM is typing, so Ctrl/Cmd+Z stays the field's own undo. */
function isEditingField(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest('input, textarea, select, [contenteditable="true"]') !== null;
}

/**
 * Minimal Stage 1 shell. The Map surface is the live Viewport Seam; the
 * inspector echoes the Pin selected on it. Both stay read-only until Pin
 * authoring (pp-00019) lands.
 *
 * A recovery, Safe Mode or load-stop state replaces the workspace entirely: the
 * normal surfaces must never appear over a Campaign that did not hydrate.
 */
export function App({
  storage,
  rasterSource,
  onQuit,
}: {
  storage: SessionStorage;
  rasterSource: RasterSource;
  onQuit: () => void;
}): ReactElement {
  const hasCampaign = useAppStore((state) => state.campaign !== null);
  const maps = useAppStore((state) => state.campaign?.maps ?? null);
  const markers = useAppStore((state) => state.campaign?.markers ?? NO_MARKERS);
  const activeMapId = useAppStore((state) => state.ui.activeMapId);
  const [browsedPinId, setBrowsedPinId] = useState<Uuid | null>(null);
  const [authoring, setAuthoring] = useState<Authoring | null>(null);
  const [panelFocusToken, setPanelFocusToken] = useState(0);
  const addPinRef = useRef<(() => void) | null>(null);
  const assetPort = useMemo(
    () =>
      createPanelAssetPort({
        storage,
        getDir: () => useAppStore.getState().status.dir,
      }),
    [storage],
  );
  // Forget the cursor and any open Pin overlay when the active Map changes: they
  // belong to the Map that was on screen.
  useEffect(() => {
    setBrowsedPinId(null);
    setAuthoring(null);
  }, [activeMapId]);
  // The store autosaves through this client; detached again on unmount.
  useEffect(() => useAppStore.getState().attachStorage(storage), [storage]);
  // One GM undo stack: Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z or Ctrl+Y redoes.
  useEffect(() => {
    const onHistoryKey = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (isEditingField(event.target)) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      const store = useAppStore.getState();
      if (store.deletionSession === null) return;
      event.preventDefault();
      if (key === 'y' || event.shiftKey) store.redoCommand();
      else store.undoCommand();
    };
    window.addEventListener('keydown', onHistoryKey);
    return () => {
      window.removeEventListener('keydown', onHistoryKey);
    };
  }, []);
  const gestures = useMemo<PinGestures>(
    () => ({
      onCreateAt: (position, anchor) => {
        if (activeMapId === null) return;
        setAuthoring({ kind: 'create', mapId: activeMapId, position, anchor });
      },
      onMovePin: (pinId, to) => {
        useAppStore.getState().dispatch({ type: 'movePin', pinId, to });
      },
      onOpenMenu: (pin, at) => {
        setAuthoring({ kind: 'menu', pinId: pin.id, anchor: at });
      },
      onDeletePin: (pin) => {
        setAuthoring({ kind: 'delete', pinId: pin.id });
      },
    }),
    [activeMapId],
  );
  const campaign = useAppStore((state) => state.campaign);
  const activeMap = useAppStore(
    (state) => state.campaign?.maps.find((map) => map.id === state.ui.activeMapId) ?? null,
  );
  const displayedMapId = activeMap?.id ?? null;
  const activeMapMarkers = useMemo(
    () => displayedMapId === null ? NO_MARKERS : markers.filter((marker) => marker.mapId === displayedMapId),
    [markers, displayedMapId],
  );
  const campaignDir = useAppStore((state) => state.status.dir);
  const hasRecovery = useAppStore((state) => state.status.recovery.kind !== 'none');
  const selectedPin = useAppStore(
    (state) =>
      state.campaign?.markers.find((marker) => marker.id === state.ui.selection[0]) ?? null,
  );
  const onSelectPin = useCallback((pinId: Uuid | null) => {
    useAppStore.getState().selectPin(pinId);
  }, []);
  const onBrowsePinChange = useCallback((pinId: Uuid | null) => {
    setBrowsedPinId(pinId);
  }, []);
  const onOpenPanels = useCallback((pinId: Uuid) => {
    useAppStore.getState().selectPin(pinId);
    setBrowsedPinId(null);
    setPanelFocusToken((value) => value + 1);
  }, []);
  const browsedPin = useAppStore(
    (state) =>
      browsedPinId === null
        ? null
        : state.campaign?.markers.find((marker) => marker.id === browsedPinId) ?? null,
  );
  const inspectorPin = browsedPin !== null ? browsedPin : selectedPin;
  const canUndo = useAppStore((state) => state.undo.past.length > 0);
  const canRedo = useAppStore((state) => state.undo.future.length > 0);
  const saving = useAppStore((state) => state.status.saving);
  const dirty = useAppStore((state) => state.status.dirty);

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <h1 className="brand-name">PlotPin</h1>
          <p className="brand-tagline">Your campaign, pinned.</p>
        </div>
        {maps !== null && maps.length > 0 ? (
          <>
            <div className="map-switch-group">
              <label className="map-switch">
                <span className="map-switch-label">Map</span>
                <select
                  className="map-switch-select"
                  value={activeMapId ?? ''}
                  onChange={(event) => {
                    useAppStore.getState().setActiveMap(event.target.value);
                  }}
                >
                  {maps.map((map) => (
                    <option key={map.id} value={map.id}>
                      {map.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {activeMapId !== null && (
              <button
                type="button"
                className="top-bar-button"
                onClick={() => {
                  addPinRef.current?.();
                }}
              >
                Add Pin
              </button>
            )}
          </>
        ) : null}
        <div className="history-actions" role="group" aria-label="Edit history">
          <button
            type="button"
            className="top-bar-button"
            disabled={!canUndo}
            onClick={() => {
              useAppStore.getState().undoCommand();
            }}
          >
            Undo
          </button>
          <button
            type="button"
            className="top-bar-button"
            disabled={!canRedo}
            onClick={() => {
              useAppStore.getState().redoCommand();
            }}
          >
            Redo
          </button>
        </div>
        <span className="build-label">Scaffold</span>
      </header>

      {saving === 'failed' ? (
        <div className="save-banner save-banner-failed" role="alert">
          Could not save your changes to the Campaign folder. Your latest edits are still open here.
        </div>
      ) : dirty ? (
        <div className="save-banner" role="status">
          Unsaved changes
        </div>
      ) : null}

      {hasRecovery ? (
        <main className="workspace workspace-recovery">
          <RecoverySurface storage={storage} onQuit={onQuit} />
        </main>
      ) : (
        <main className="workspace">
          <MapViewport
            rasterSource={rasterSource}
            map={activeMap}
            markers={activeMapMarkers}
            basePath={campaignDir}
            placeholder={mapSurfaceMessage(hasCampaign)}
            selectedPinId={selectedPin?.id ?? null}
            onSelectPin={onSelectPin}
            onCursorChange={onBrowsePinChange}
            gestures={gestures}
            addPinRef={addPinRef}
          >
            <PinAuthoring
              campaign={campaign}
              authoring={authoring}
              onChange={setAuthoring}
              onOpenPanels={onOpenPanels}
            />
          </MapViewport>

          <aside className="inspector" aria-label="Inspector">
            {hasCampaign ? (
              <Inspector pin={inspectorPin} assetPort={assetPort} focusToken={panelFocusToken} />
            ) : (
              <OpenCampaignPanel storage={storage} />
            )}
          </aside>
        </main>
      )}
    </div>
  );
}
