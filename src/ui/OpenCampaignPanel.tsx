import type { ReactElement } from 'react';
import type { SessionStorage } from '../store/index.js';
import { CampaignChooserListing } from './CampaignChooserListing.js';
import { parentDirectory } from './folderPath.js';
import {
  IconAlert,
  IconArrowUp,
  IconFolderOpen,
  IconMap,
  IconPanelDoc,
  IconRefresh,
} from './icons.js';
import { useCampaignChooser } from './useCampaignChooser.js';

/**
 * Campaign Chooser (first-run dock card and modal switcher).
 *
 * Starts in the GM's home directory and lists browsable subfolders through the
 * storage seam. A folder that holds `campaign.json` is offered as a Campaign
 * card and opens with one click; other folders navigate on click. No path has
 * to be typed. Non-hydrated outcomes project into the recovery surface
 * automatically; only transport/list failures are surfaced here.
 */
export function OpenCampaignPanel({
  storage,
  showHeading = true,
  resumeRemembered = false,
  onHydrated,
}: {
  readonly storage: SessionStorage;
  readonly showHeading?: boolean;
  /** Startup welcome: open the last remembered Campaign before browsing home. */
  readonly resumeRemembered?: boolean;
  readonly onHydrated?: () => void;
}): ReactElement {
  const chooser = useCampaignChooser(storage, { onHydrated, resumeRemembered });
  const { currentDir, entries, browsing, browseError, openingDir, openError } = chooser;
  const busy = openingDir !== null;
  const parent = currentDir === null ? null : parentDirectory(currentDir);

  return (
    <section
      className="open-campaign"
      aria-labelledby={showHeading ? 'open-campaign-heading' : undefined}
      aria-label={showHeading ? undefined : 'Open Campaign folder'}
      aria-busy={browsing || busy}
    >
      {showHeading ? (
        <div className="open-campaign-hero">
          <span className="open-campaign-emblem">
            <IconFolderOpen size={20} />
          </span>
          <div>
            <h2 id="open-campaign-heading" className="inspector-title">
              Open a Campaign
            </h2>
            <p className="surface-hint">Choose a Campaign folder from your home directory.</p>
          </div>
        </div>
      ) : (
        <p className="surface-hint">Choose a Campaign folder from your home directory.</p>
      )}

      <div className="chooser-toolbar">
        <button
          type="button"
          className="chooser-tool-button"
          aria-label="Up one folder"
          title={parent ?? 'Top folder'}
          disabled={parent === null || browsing || busy}
          onClick={() => {
            if (parent !== null) void chooser.browse(parent);
          }}
        >
          <IconArrowUp size={14} />
        </button>
        <div className="chooser-location" title={currentDir ?? undefined}>
          <IconFolderOpen size={14} />
          <span className="chooser-path">{currentDir ?? 'Finding your home folder…'}</span>
        </div>
        <button
          type="button"
          className="chooser-tool-button"
          aria-label="Refresh folder"
          title="Refresh folder"
          disabled={currentDir === null || browsing || busy}
          onClick={() => {
            if (currentDir !== null) void chooser.browse(currentDir);
          }}
        >
          <IconRefresh size={14} />
        </button>
      </div>

      {browseError !== null ? (
        <div className="open-campaign-error chooser-error" role="alert">
          <IconAlert size={15} />
          <span className="chooser-error-text">{browseError}</span>
          <button
            type="button"
            className="chooser-retry"
            onClick={() => {
              void chooser.browse(currentDir);
            }}
          >
            Try again
          </button>
        </div>
      ) : browsing ? (
        <p className="chooser-status" aria-live="polite">
          {resumeRemembered ? 'Checking your last Campaign…' : 'Reading folder…'}
        </p>
      ) : openingDir !== null && currentDir === null ? (
        <p className="chooser-status" aria-live="polite">
          Opening your last Campaign…
        </p>
      ) : currentDir !== null ? (
        <CampaignChooserListing
          currentDir={currentDir}
          entries={entries}
          parent={parent}
          openingDir={openingDir}
          onBrowse={(dir) => {
            void chooser.browse(dir);
          }}
          onOpenCampaign={(dir) => {
            void chooser.openCampaign(dir);
          }}
        />
      ) : null}

      {openError !== null ? (
        <p className="open-campaign-error" role="alert">
          <IconAlert size={15} />
          <span>{openError}</span>
        </p>
      ) : null}

      <div className="open-campaign-guide">
        <div className="guide-row">
          <IconMap size={14} />
          <span>
            Campaign folders contain <code>campaign.json</code> and your Map image files.
          </span>
        </div>
        <div className="guide-row">
          <IconPanelDoc size={14} />
          <span>All edits autosave locally with atomic backup protection.</span>
        </div>
      </div>
    </section>
  );
}
