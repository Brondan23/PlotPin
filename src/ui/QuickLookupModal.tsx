/**
 * Quick Lookup command palette (Architecture Doc §5.7, Goal G2: ≤ 3 interactions).
 *
 * Searches Pins, Notes (title + markdown excerpt), and Maps across the hydrated
 * Campaign with prefix/substring ranking, 1-edit fuzzy tolerance for queries of
 * 4+ characters, an active-Map boost and a recency boost for the selected Pin
 * (and Notes attached to it). Selecting an entry navigates straight to the
 * Map, Pin, or Note and closes the palette. Note rows also expose a
 * confirm-gated delete action that keeps the palette open.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
} from 'react';
import {
  useAppStore,
  type CampaignDoc,
  type CampaignMap,
  type Marker,
  type Panel,
  type Uuid,
} from '../store/index.js';
import { categoryLabel, pinVisibilityLabel } from './pinLabels.js';
import { trapDialogTab } from './dialogKeys.js';
import { IconClose, IconMap, IconPanelDoc, IconSearch, IconTrash, PinRingGlyph } from './icons.js';
import { PanelDeleteDialog } from './panels/PanelDeleteDialog.js';
import { usePanelDelete } from './panels/usePanelDelete.js';

const NO_PANELS: readonly Panel[] = [];

type LookupScope = 'all' | 'pins' | 'panels' | 'maps';

type LookupHit =
  | {
      readonly kind: 'pin';
      readonly id: string;
      readonly pin: Marker;
      readonly mapName: string;
      readonly score: number;
    }
  | {
      readonly kind: 'panel';
      readonly id: string;
      readonly panel: Panel;
      readonly ownerPin: Marker | null;
      readonly mapName: string | null;
      readonly excerpt: string;
      readonly score: number;
    }
  | {
      readonly kind: 'map';
      readonly id: string;
      readonly map: CampaignMap;
      readonly pinCount: number;
      readonly score: number;
    };

export interface QuickLookupModalProps {
  readonly campaign: CampaignDoc | null;
  readonly activeMapId: Uuid | null;
  readonly onPickPin: (pin: Marker) => void;
  readonly onPickPanel: (panel: Panel, ownerPin: Marker | null) => void;
  readonly onPickMap: (mapId: Uuid) => void;
}

/** True when `word` is within Levenshtein edit distance 1 of `needle`. */
function withinOneEdit(word: string, needle: string): boolean {
  if (Math.abs(word.length - needle.length) > 1) return false;
  let edits = 0;
  let i = 0;
  let j = 0;
  while (i < word.length && j < needle.length) {
    if (word[i] === needle[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (word.length > needle.length) i += 1;
      else if (needle.length > word.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  if (i < word.length || j < needle.length) edits += 1;
  return edits <= 1;
}

/** Score a candidate title/body against the normalized query; 0 means no match. */
function scoreCandidate(primary: string, secondary: string, query: string): number {
  if (query.length === 0) return 10;
  const lowerPrimary = primary.toLowerCase();
  const lowerSecondary = secondary.toLowerCase();
  if (lowerPrimary === query) return 120;
  if (lowerPrimary.startsWith(query)) return 100;
  const words = lowerPrimary.split(/[\s\-_.,:/]+/).filter((part) => part.length > 0);
  if (words.some((word) => word.startsWith(query))) return 85;
  if (lowerPrimary.includes(query)) return 70;
  if (lowerSecondary.includes(query)) return 45;
  if (query.length >= 4 && words.some((word) => withinOneEdit(word.slice(0, query.length + 1), query))) {
    return 30;
  }
  return 0;
}

function plainExcerpt(markdown: string): string {
  const cleaned = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length <= 76 ? cleaned : `${cleaned.slice(0, 75)}…`;
}

export function QuickLookupModal({
  campaign,
  activeMapId,
  onPickPin,
  onPickPanel,
  onPickMap,
}: QuickLookupModalProps): ReactElement | null {
  const open = useAppStore((state) => state.ui.lookup.open);
  const query = useAppStore((state) => state.ui.lookup.query);
  const selectedPinId = useAppStore((state) => state.ui.selection[0] ?? null);
  const [scope, setScope] = useState<LookupScope>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const {
    panel: pendingDeletePanel,
    request: requestDelete,
    cancel: cancelDelete,
    confirm: confirmPanelDelete,
  } = usePanelDelete(campaign?.panels ?? NO_PANELS);

  useEffect(() => {
    if (open) {
      setScope('all');
      setActiveIndex(0);
      cancelDelete();
    }
  }, [open, cancelDelete]);

  const close = (): void => {
    useAppStore.getState().setLookupOpen(false);
  };

  const results = useMemo<readonly LookupHit[]>(() => {
    if (!open || campaign === null) return [];
    const normalized = query.trim().toLowerCase();
    const mapNames = new Map(campaign.maps.map((map) => [map.id, map.name]));
    const hits: LookupHit[] = [];

    if (scope === 'all' || scope === 'pins') {
      for (const pin of campaign.markers) {
        const mapName = mapNames.get(pin.mapId) ?? 'Map';
        const base = scoreCandidate(pin.name, `${categoryLabel(pin.category)} ${mapName}`, normalized);
        if (base > 0) {
          const boost =
            (pin.mapId === activeMapId ? 6 : 0) + (pin.id === selectedPinId ? 8 : 0);
          hits.push({
            kind: 'pin',
            id: `pin:${pin.id}`,
            pin,
            mapName,
            score: base + boost + 3,
          });
        }
      }
    }

    if (scope === 'all' || scope === 'panels') {
      for (const panel of campaign.panels) {
        const ownerPin = campaign.markers.find((pin) => pin.panelIds.includes(panel.id)) ?? null;
        const mapName = ownerPin === null ? null : (mapNames.get(ownerPin.mapId) ?? null);
        const base = scoreCandidate(panel.title, panel.bodyMarkdown, normalized);
        if (base > 0) {
          const boost =
            (ownerPin?.mapId === activeMapId ? 4 : 0)
            + (ownerPin !== null && ownerPin.id === selectedPinId ? 8 : 0);
          hits.push({
            kind: 'panel',
            id: `panel:${panel.id}`,
            panel,
            ownerPin,
            mapName,
            excerpt: plainExcerpt(panel.bodyMarkdown),
            score: base + boost + 1,
          });
        }
      }
    }

    if (scope === 'all' || scope === 'maps') {
      for (const map of campaign.maps) {
        const base = scoreCandidate(map.name, `${String(map.imageWidth)}x${String(map.imageHeight)}`, normalized);
        if (base > 0) {
          const pinCount = campaign.markers.filter((pin) => pin.mapId === map.id).length;
          hits.push({
            kind: 'map',
            id: `map:${map.id}`,
            map,
            pinCount,
            score: base + (map.id === activeMapId ? 2 : 0),
          });
        }
      }
    }

    return hits.sort((left, right) => right.score - left.score).slice(0, 40);
  }, [open, campaign, query, scope, activeMapId, selectedPinId]);

  const clampedIndex = results.length === 0 ? 0 : Math.min(activeIndex, results.length - 1);

  if (!open || campaign === null) return null;

  const confirmDeleteDialog = (): void => {
    confirmPanelDelete();
    searchInputRef.current?.focus();
  };
  const dismissDeleteDialog = (): void => {
    cancelDelete();
    searchInputRef.current?.focus();
  };

  const commitHit = (hit: LookupHit): void => {
    close();
    if (hit.kind === 'pin') {
      onPickPin(hit.pin);
    } else if (hit.kind === 'panel') {
      onPickPanel(hit.panel, hit.ownerPin);
    } else {
      onPickMap(hit.map.id);
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    trapDialogTab(event);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'ArrowDown') {
      if (results.length === 0) return;
      event.preventDefault();
      setActiveIndex((clampedIndex + 1) % results.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      if (results.length === 0) return;
      event.preventDefault();
      setActiveIndex((clampedIndex - 1 + results.length) % results.length);
      return;
    }
    if (event.key === 'Enter') {
      // Let focused buttons (tabs, note delete, close) activate themselves.
      if (event.target instanceof HTMLButtonElement) return;
      const target = results[clampedIndex];
      if (target === undefined) return;
      event.preventDefault();
      commitHit(target);
    }
  };

  const scopes: readonly { readonly id: LookupScope; readonly label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'pins', label: `Pins (${String(campaign.markers.length)})` },
    { id: 'panels', label: `Notes (${String(campaign.panels.length)})` },
    { id: 'maps', label: `Maps (${String(campaign.maps.length)})` },
  ];

  return (
    <div
      className="modal-backdrop lookup-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className="lookup-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Quick lookup"
        onKeyDown={onKeyDown}
      >
        <div className="lookup-input-bar">
          <IconSearch size={17} className="lookup-search-icon" />
          <input
            ref={searchInputRef}
            type="search"
            className="lookup-input"
            aria-label="Search Campaign"
            placeholder="Search Pins, Notes, or Maps…"
            autoFocus
            value={query}
            onChange={(event) => {
              useAppStore.getState().setLookupQuery(event.target.value);
              setActiveIndex(0);
            }}
          />
          <button
            type="button"
            className="icon-action-btn"
            aria-label="Close lookup"
            onClick={close}
          >
            <IconClose size={15} />
          </button>
        </div>

        <div className="lookup-tabs" role="tablist" aria-label="Lookup categories">
          {scopes.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={scope === tab.id}
              className={`lookup-tab${scope === tab.id ? ' is-active' : ''}`}
              onClick={() => {
                setScope(tab.id);
                setActiveIndex(0);
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="lookup-results">
          {results.length === 0 ? (
            <div className="lookup-empty">
              <p>No Pins, Notes, or Maps match &ldquo;{query.trim()}&rdquo;.</p>
              <span>Try a different term or switch category tabs above.</span>
            </div>
          ) : (
            <ul className="lookup-list">
              {results.map((hit, index) => {
                const isSelected = index === clampedIndex;
                if (hit.kind === 'pin') {
                  return (
                    <li key={hit.id}>
                      <button
                        type="button"
                        className={`lookup-row${isSelected ? ' is-selected' : ''}`}
                        onMouseEnter={() => {
                          setActiveIndex(index);
                        }}
                        onClick={() => {
                          commitHit(hit);
                        }}
                      >
                        <PinRingGlyph
                          category={hit.pin.category}
                          playerVisible={hit.pin.playerVisible}
                          size={18}
                        />
                        <div className="lookup-row-main">
                          <span className="lookup-row-title">{hit.pin.name}</span>
                          <span className="lookup-row-sub">
                            {categoryLabel(hit.pin.category)} · {pinVisibilityLabel(hit.pin)}
                          </span>
                        </div>
                        <span className="lookup-row-badge">{hit.mapName}</span>
                      </button>
                    </li>
                  );
                }
                if (hit.kind === 'panel') {
                  return (
                    <li key={hit.id} className="lookup-row-wrap">
                      <button
                        type="button"
                        className={`lookup-row${isSelected ? ' is-selected' : ''}`}
                        onMouseEnter={() => {
                          setActiveIndex(index);
                        }}
                        onClick={() => {
                          commitHit(hit);
                        }}
                      >
                        <span className="lookup-kind-icon lookup-kind-panel">
                          <IconPanelDoc size={15} />
                        </span>
                        <div className="lookup-row-main">
                          <span className="lookup-row-title">{hit.panel.title}</span>
                          <span className="lookup-row-sub">
                            {hit.ownerPin !== null
                              ? `Attached to ${hit.ownerPin.name}`
                              : 'Unattached Note'}
                            {hit.excerpt.length > 0 ? ` — ${hit.excerpt}` : ''}
                          </span>
                        </div>
                        <span className="lookup-row-badge">{hit.mapName ?? 'Note'}</span>
                      </button>
                      <button
                        type="button"
                        className="lookup-row-delete"
                        aria-label={`Delete ${hit.panel.title}`}
                        title="Delete note"
                        onClick={() => {
                          requestDelete(hit.panel.id);
                        }}
                      >
                        <IconTrash size={14} />
                      </button>
                    </li>
                  );
                }
                return (
                  <li key={hit.id}>
                    <button
                      type="button"
                      className={`lookup-row${isSelected ? ' is-selected' : ''}`}
                      onMouseEnter={() => {
                        setActiveIndex(index);
                      }}
                      onClick={() => {
                        commitHit(hit);
                      }}
                    >
                      <span className="lookup-kind-icon lookup-kind-map">
                        <IconMap size={15} />
                      </span>
                      <div className="lookup-row-main">
                        <span className="lookup-row-title">{hit.map.name}</span>
                        <span className="lookup-row-sub">
                          {hit.map.imageWidth} × {hit.map.imageHeight} px · {hit.pinCount}{' '}
                          {hit.pinCount === 1 ? 'Pin' : 'Pins'}
                        </span>
                      </div>
                      <span className="lookup-row-badge">Map</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="lookup-footer">
          <span>
            <kbd className="kbd-pill">↑</kbd> <kbd className="kbd-pill">↓</kbd> Navigate
          </span>
          <span>
            <kbd className="kbd-pill">Enter</kbd> Jump to selection
          </span>
          <span>
            <kbd className="kbd-pill">Esc</kbd> Close
          </span>
        </div>
      </div>
      {pendingDeletePanel !== null ? (
        <div className="lookup-confirm-layer">
          <PanelDeleteDialog
            panel={pendingDeletePanel}
            onConfirm={confirmDeleteDialog}
            onCancel={dismissDeleteDialog}
          />
        </div>
      ) : null}
    </div>
  );
}
