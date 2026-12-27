import { useCallback, useMemo, useEffect, useRef, useState, type ReactElement } from 'react';
import {
  createPanelAssetPort,
  useAppStore,
  type Marker,
  type Panel,
  type SessionStorage,
  type Uuid,
} from '../store/index.js';
import type { RasterSource } from '../viewport/RasterSource.js';
import { CampaignMenu } from './CampaignMenu.js';
import { Inspector } from './Inspector.js';
import { MapControlsHud } from './MapControlsHud.js';
import { MapViewport } from './MapViewport.js';
import { OpenCampaignDialog } from './OpenCampaignDialog.js';
import { OpenCampaignPanel } from './OpenCampaignPanel.js';
import { PinAuthoring, type Authoring } from './PinAuthoring.js';
import { QuickLookupModal } from './QuickLookupModal.js';
import { RecoverySurface } from './RecoverySurface.js';
import { ShortcutsDialog } from './ShortcutsDialog.js';
import { StatusBar } from './StatusBar.js';
import type { PinGestures } from './hooks/usePinGestures.js';
import type { OpenPanelRequest } from './panels/PanelWorkspace.js';
import {
  IconChevronDown,
  IconCompassPin,
  IconMap,
  IconPanelRight,
  IconPlus,
  IconRedo,
  IconSearch,
  IconUndo,
} from './icons.js';
import './App.css';

const NO_MARKERS: readonly Marker[] = [];

function mapSurfaceMessage(hasCampaign: boolean): string {
  return hasCampaign ? 'Choose a Map to begin.' : 'No Campaign open yet.';
}

/** True while the GM is typing, so single-key shortcuts and Ctrl/Cmd+Z stay field-local. */
function isEditingField(target: EventTarget | null): boolean {
  return (
    target instanceof Element
    && target.closest('input, textarea, select, [contenteditable="true"]') !== null
  );
}

/**
 * PlotPin studio shell: campaign menu, Map viewport HUD, collapsible Inspector
 * dock, Quick Lookup palette, keyboard reference and status bar.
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
  const campaign = useAppStore((state) => state.campaign);
  const activeMap = useAppStore(
    (state) => state.campaign?.maps.find((map) => map.id === state.ui.activeMapId) ?? null,
  );
  const [browsedPinId, setBrowsedPinId] = useState<Uuid | null>(null);
  const [authoring, setAuthoring] = useState<Authoring | null>(null);
  const [panelFocusToken, setPanelFocusToken] = useState(0);
  const [panelOpenRequest, setPanelOpenRequest] = useState<OpenPanelRequest | null>(null);
  const panelRequestTokenRef = useRef(0);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const addPinRef = useRef<(() => void) | null>(null);
  const resetViewRef = useRef<(() => void) | null>(null);
  const assetPort = useMemo(
    () =>
      createPanelAssetPort({
        storage,
        getDir: () => useAppStore.getState().status.dir,
      }),
    [storage],
  );

  // Forget the cursor, any open Pin overlay and any panel focus request when the
  // active Map changes: they belong to the Map that was on screen.
  useEffect(() => {
    setBrowsedPinId(null);
    setAuthoring(null);
  }, [activeMapId]);

  // The store autosaves through this client; detached again on unmount.
  useEffect(() => useAppStore.getState().attachStorage(storage), [storage]);

  const openQuickLookup = useCallback(() => {
    const store = useAppStore.getState();
    if (store.campaign === null || store.status.recovery.kind !== 'none') return;
    setCampaignModalOpen(false);
    setShortcutsOpen(false);
    store.setLookupOpen(true);
  }, []);

  const openCampaignModal = useCallback(() => {
    useAppStore.getState().setLookupOpen(false);
    setShortcutsOpen(false);
    setCampaignModalOpen(true);
  }, []);

  const openShortcuts = useCallback(() => {
    useAppStore.getState().setLookupOpen(false);
    setCampaignModalOpen(false);
    setShortcutsOpen(true);
  }, []);

  const saveNow = useCallback(() => {
    const store = useAppStore.getState();
    if (store.campaign === null || store.status.dir === null) return;
    void store.saveNow(store.status.dir, storage);
  }, [storage]);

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

  // Studio shortcuts: Ctrl/Cmd+S save, Ctrl/Cmd+K Quick Lookup, Ctrl/Cmd+O open
  // Campaign, `?` shortcuts reference. Field-local typing keeps `?` literal.
  useEffect(() => {
    const onStudioKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === 's') {
          const store = useAppStore.getState();
          if (store.campaign === null || store.status.dir === null) return;
          event.preventDefault();
          saveNow();
          return;
        }
        if (key === 'k') {
          const store = useAppStore.getState();
          if (store.campaign === null || store.status.recovery.kind !== 'none') return;
          event.preventDefault();
          openQuickLookup();
          return;
        }
        if (key === 'o') {
          event.preventDefault();
          openCampaignModal();
        }
        return;
      }
      if (event.altKey || event.key !== '?' || isEditingField(event.target)) return;
      event.preventDefault();
      openShortcuts();
    };
    window.addEventListener('keydown', onStudioKey);
    return () => {
      window.removeEventListener('keydown', onStudioKey);
    };
  }, [openCampaignModal, openQuickLookup, openShortcuts, saveNow]);

  const onSelectPin = useCallback((pinId: Uuid | null) => {
    setPanelOpenRequest(null);
    useAppStore.getState().selectPin(pinId);
  }, []);

  const onBrowsePinChange = useCallback((pinId: Uuid | null) => {
    setBrowsedPinId(pinId);
  }, []);

  const onOpenPanels = useCallback((pinId: Uuid) => {
    useAppStore.getState().selectPin(pinId);
    setBrowsedPinId(null);
    setPanelOpenRequest(null);
    setInspectorCollapsed(false);
    setPanelFocusToken((value) => value + 1);
  }, []);

  /**
   * Select a Pin and make sure it is on screen: switch Maps when needed, clear
   * any browsed preview, reveal the Inspector and drop stale panel requests.
   */
  const jumpToPin = useCallback((pin: Marker) => {
    const store = useAppStore.getState();
    setBrowsedPinId(null);
    setAuthoring(null);
    setPanelOpenRequest(null);
    setInspectorCollapsed(false);
    if (store.campaign?.maps.some((map) => map.id === pin.mapId) === true) {
      store.setActiveMap(pin.mapId);
    }
    store.selectPin(pin.id);
  }, []);

  const onPickPanel = useCallback(
    (panel: Panel, ownerPin: Marker | null) => {
      if (ownerPin === null) return;
      jumpToPin(ownerPin);
      panelRequestTokenRef.current += 1;
      setPanelOpenRequest({ panelId: panel.id, token: panelRequestTokenRef.current });
    },
    [jumpToPin],
  );

  const onPickMap = useCallback((mapId: Uuid) => {
    const store = useAppStore.getState();
    setPanelOpenRequest(null);
    setBrowsedPinId(null);
    setAuthoring(null);
    store.setActiveMap(mapId);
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

  const displayedMapId = activeMap?.id ?? null;
  const activeMapMarkers = useMemo(
    () =>
      displayedMapId === null
        ? NO_MARKERS
        : markers.filter((marker) => marker.mapId === displayedMapId),
    [markers, displayedMapId],
  );
  const campaignDir = useAppStore((state) => state.status.dir);
  const hasRecovery = useAppStore((state) => state.status.recovery.kind !== 'none');

  // A recovery surface replaces the workspace: dismiss any open lookup so the
  // previous Campaign's searchable entries can never sit over it.
  useEffect(() => {
    if (hasRecovery) useAppStore.getState().setLookupOpen(false);
  }, [hasRecovery]);
  const selectedPin = useAppStore(
    (state) =>
      state.campaign?.markers.find((marker) => marker.id === state.ui.selection[0]) ?? null,
  );
  const browsedPin = useAppStore((state) =>
    browsedPinId === null
      ? null
      : state.campaign?.markers.find((marker) => marker.id === browsedPinId) ?? null,
  );
  const inspectorPin = browsedPin !== null ? browsedPin : selectedPin;
  const canUndo = useAppStore((state) => state.undo.past.length > 0);
  const canRedo = useAppStore((state) => state.undo.future.length > 0);
  const saving = useAppStore((state) => state.status.saving);
  const dirty = useAppStore((state) => state.status.dirty);
  const lastSavedAt = useAppStore((state) => state.status.lastSavedAt);
  const dockHidden = hasCampaign && inspectorCollapsed && !hasRecovery;

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <span className="brand-emblem" aria-hidden="true">
            <IconCompassPin size={22} />
          </span>
          <div className="brand-text">
            <h1 className="brand-name">PlotPin</h1>
            <p className="brand-tagline">Your campaign, pinned.</p>
          </div>
        </div>

        <div className="top-bar-nav">
          {!hasRecovery && maps !== null && maps.length > 0 ? (
            <>
              <label className="map-switch">
                <IconMap size={14} />
                <span className="map-switch-label">Map</span>
                <span className="map-switch-control">
                  <select
                    className="map-switch-select"
                    value={activeMapId ?? ''}
                    onChange={(event) => {
                      setPanelOpenRequest(null);
                      setBrowsedPinId(null);
                      setAuthoring(null);
                      useAppStore.getState().setActiveMap(event.target.value);
                    }}
                  >
                    {maps.map((map) => (
                      <option key={map.id} value={map.id}>
                        {map.name}
                      </option>
                    ))}
                  </select>
                  <IconChevronDown size={12} className="map-switch-chevron" />
                </span>
              </label>
              {activeMapId !== null ? (
                <button
                  type="button"
                  className="top-bar-button top-bar-primary"
                  onClick={() => {
                    addPinRef.current?.();
                  }}
                >
                  <IconPlus size={14} />
                  <span>Add Pin</span>
                </button>
              ) : null}
            </>
          ) : null}

          {hasCampaign && !hasRecovery ? (
            <button
              type="button"
              className="top-bar-button top-bar-lookup"
              aria-label="Quick lookup"
              title="Quick lookup (Ctrl+K)"
              onClick={openQuickLookup}
            >
              <IconSearch size={14} />
              <span>Quick lookup</span>
              <kbd className="top-bar-kbd" aria-hidden="true">
                Ctrl K
              </kbd>
            </button>
          ) : null}
        </div>

        <div className="top-bar-actions">
          <div className="history-actions" role="group" aria-label="Edit history">
            <button
              type="button"
              className="icon-action-btn icon-action-labelled"
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              disabled={!canUndo}
              onClick={() => {
                useAppStore.getState().undoCommand();
              }}
            >
              <IconUndo size={15} />
              <span>Undo</span>
            </button>
            <button
              type="button"
              className="icon-action-btn icon-action-labelled"
              aria-label="Redo"
              title="Redo (Ctrl+Shift+Z)"
              disabled={!canRedo}
              onClick={() => {
                useAppStore.getState().redoCommand();
              }}
            >
              <IconRedo size={15} />
              <span>Redo</span>
            </button>
          </div>

          {hasCampaign && !hasRecovery ? (
            <button
              type="button"
              className={`icon-action-btn${inspectorCollapsed ? '' : ' is-active'}`}
              aria-label={inspectorCollapsed ? 'Expand Inspector' : 'Collapse Inspector'}
              aria-pressed={!inspectorCollapsed}
              title={inspectorCollapsed ? 'Expand Inspector' : 'Collapse Inspector'}
              onClick={() => {
                setInspectorCollapsed((collapsed) => !collapsed);
              }}
            >
              <IconPanelRight size={16} />
            </button>
          ) : null}

          <CampaignMenu
            hasCampaign={hasCampaign && !hasRecovery}
            hasActiveMap={activeMapId !== null && !hasRecovery}
            canSaveNow={
              hasCampaign && !hasRecovery && campaignDir !== null && dirty && saving !== 'saving'
            }
            onOpenCampaignModal={openCampaignModal}
            onSaveNow={saveNow}
            onOpenLookup={openQuickLookup}
            onAddPinAtCentre={() => {
              addPinRef.current?.();
            }}
            onResetMapView={() => {
              resetViewRef.current?.();
            }}
            onOpenShortcuts={openShortcuts}
            onQuit={onQuit}
          />
        </div>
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
        <main className={`workspace${dockHidden ? ' workspace-dock-collapsed' : ''}`}>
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
            <MapControlsHud
              activeMap={activeMap}
              pinCount={activeMapMarkers.length}
              resetViewRef={resetViewRef}
            />
            <PinAuthoring
              campaign={campaign}
              authoring={authoring}
              onChange={setAuthoring}
              onOpenPanels={onOpenPanels}
            />
          </MapViewport>

          {!hasCampaign ? (
            <aside className="inspector inspector-welcome" aria-label="Inspector">
              <OpenCampaignPanel storage={storage} resumeRemembered />
            </aside>
          ) : !inspectorCollapsed ? (
            <aside className="inspector" aria-label="Inspector">
              <Inspector
                pin={inspectorPin}
                assetPort={assetPort}
                focusToken={panelFocusToken}
                openPanelRequest={panelOpenRequest}
                onNavigateToPin={jumpToPin}
              />
            </aside>
          ) : null}
        </main>
      )}

      {!hasRecovery ? (
        <StatusBar
          campaign={campaign}
          activeMap={activeMap}
          activeMapMarkers={activeMapMarkers}
          dirty={dirty}
          saving={saving}
          lastSavedAt={lastSavedAt}
          onOpenLookup={openQuickLookup}
          onOpenShortcuts={openShortcuts}
        />
      ) : null}

      {!hasRecovery ? (
        <QuickLookupModal
          campaign={campaign}
          activeMapId={activeMapId}
          onPickPin={jumpToPin}
          onPickPanel={onPickPanel}
          onPickMap={onPickMap}
        />
      ) : null}
      <ShortcutsDialog
        open={shortcutsOpen}
        onClose={() => {
          setShortcutsOpen(false);
        }}
      />
      <OpenCampaignDialog
        open={campaignModalOpen}
        storage={storage}
        onClose={() => {
          setCampaignModalOpen(false);
        }}
      />
    </div>
  );
}
