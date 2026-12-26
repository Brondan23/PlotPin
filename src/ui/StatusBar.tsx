/**
 * Studio bottom status bar (Wireframe Iteration 4 `.statusbar`, 28 px).
 *
 * Summarizes the active Map, Pin visibility breakdown (echoing the reserved
 * hollow = hidden-from-players semantic), save state without adding a competing
 * `role="status"` node, and quick keyboard affordances.
 */
import type { ReactElement } from 'react';
import type { CampaignDoc, CampaignMap, Marker, SaveState } from '../store/index.js';
import { IconKeyboard, IconMap, IconSearch, PinRingGlyph } from './icons.js';

export interface StatusBarProps {
  readonly campaign: CampaignDoc | null;
  readonly activeMap: CampaignMap | null;
  readonly activeMapMarkers: readonly Marker[];
  readonly dirty: boolean;
  readonly saving: SaveState;
  readonly lastSavedAt: string | null;
  readonly onOpenLookup: () => void;
  readonly onOpenShortcuts: () => void;
}

function formatSavedTime(iso: string | null): string {
  if (iso === null) return 'Saved';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Saved';
  return `Saved ${parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export function StatusBar({
  campaign,
  activeMap,
  activeMapMarkers,
  dirty,
  saving,
  lastSavedAt,
  onOpenLookup,
  onOpenShortcuts,
}: StatusBarProps): ReactElement {
  const visibleCount = activeMapMarkers.filter((pin) => pin.playerVisible === true).length;
  const hiddenCount = activeMapMarkers.length - visibleCount;

  const saveLabel =
    saving === 'saving'
      ? 'Saving…'
      : saving === 'failed'
        ? 'Save failed'
        : dirty
          ? 'Autosave pending'
          : campaign !== null
            ? formatSavedTime(lastSavedAt)
            : 'Ready';

  const saveDotClass =
    saving === 'failed'
      ? 'status-dot-danger'
      : dirty || saving === 'saving'
        ? 'status-dot-warning'
        : campaign !== null
          ? 'status-dot-success'
          : 'status-dot-idle';

  return (
    <footer className="status-bar" aria-label="Workspace status">
      <div className="status-bar-left">
        <span className="status-item">
          <span className={`status-dot ${saveDotClass}`} aria-hidden="true" />
          <span>{saveLabel}</span>
        </span>

        {campaign !== null ? (
          <span className="status-item status-campaign-name" title={campaign.meta.name}>
            {campaign.meta.name}
          </span>
        ) : null}

        {activeMap !== null ? (
          <>
            <span className="status-sep" aria-hidden="true">·</span>
            <span className="status-item">
              <IconMap size={12} />
              <span>
                {activeMap.name} ({activeMap.imageWidth} × {activeMap.imageHeight} px)
              </span>
            </span>
            <span className="status-sep" aria-hidden="true">·</span>
            <span className="status-item status-pin-legend">
              <PinRingGlyph category="location" playerVisible={true} size={13} />
              <span>{visibleCount} visible</span>
              <span className="status-sep" aria-hidden="true">/</span>
              <PinRingGlyph category="note" playerVisible={false} size={13} />
              <span>{hiddenCount} hollow (hidden)</span>
            </span>
          </>
        ) : null}
      </div>

      <div className="status-bar-right">
        {campaign !== null ? (
          <button
            type="button"
            className="status-link-btn"
            onClick={onOpenLookup}
          >
            <IconSearch size={12} />
            <span>Ctrl+K Lookup</span>
          </button>
        ) : null}
        <button
          type="button"
          className="status-link-btn"
          onClick={onOpenShortcuts}
        >
          <IconKeyboard size={12} />
          <span>? Shortcuts</span>
        </button>
      </div>
    </footer>
  );
}
