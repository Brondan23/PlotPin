import type { ReactElement } from 'react';
import type { CampaignDirEntry } from '../store/index.js';
import { childDirectory } from './folderPath.js';
import {
  IconChevronRight,
  IconCompassPin,
  IconFolder,
} from './icons.js';

/**
 * Presentational listing for one browsed folder: Campaign candidates open on
 * click, other subfolders navigate on click, and an empty folder explains how
 * to continue (or notes the top of the folder tree when Up is unavailable).
 */
export function CampaignChooserListing({
  currentDir,
  entries,
  parent,
  openingDir,
  onBrowse,
  onOpenCampaign,
}: {
  readonly currentDir: string;
  readonly entries: readonly CampaignDirEntry[];
  readonly parent: string | null;
  readonly openingDir: string | null;
  readonly onBrowse: (dir: string) => void;
  readonly onOpenCampaign: (dir: string) => void;
}): ReactElement {
  const busy = openingDir !== null;
  const campaigns = entries.filter((entry) => entry.isCampaign);
  const folders = entries.filter((entry) => !entry.isCampaign);

  return (
    <>
      {campaigns.length > 0 ? (
        <div className="chooser-section">
          <h3 className="chooser-section-title">Campaigns in this folder</h3>
          <div className="chooser-campaign-list">
            {campaigns.map((entry) => {
              const displayName = entry.campaignName ?? entry.name;
              const dir = childDirectory(currentDir, entry.name);
              const opening = openingDir === dir;
              return (
                <button
                  key={entry.name}
                  type="button"
                  className="chooser-campaign"
                  aria-label={`Open Campaign ${displayName}`}
                  disabled={busy}
                  onClick={() => {
                    onOpenCampaign(dir);
                  }}
                >
                  <span className="chooser-campaign-emblem" aria-hidden="true">
                    <IconCompassPin size={18} />
                  </span>
                  <span className="chooser-campaign-text">
                    <span className="chooser-campaign-name">{displayName}</span>
                    <span className="chooser-campaign-folder">
                      {entry.campaignName !== null && entry.campaignName !== entry.name
                        ? entry.name
                        : 'Campaign folder'}
                    </span>
                  </span>
                  <span className="chooser-campaign-action">
                    {opening ? 'Opening…' : 'Open'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {folders.length > 0 ? (
        <div className="chooser-section">
          <h3 className="chooser-section-title">
            {campaigns.length > 0 ? 'More folders' : 'Folders'}
          </h3>
          {campaigns.length === 0 ? (
            <p className="chooser-note">
              No Campaign folders at this level — open a folder to keep looking.
            </p>
          ) : null}
          <ul className="chooser-folder-list">
            {folders.map((entry) => (
              <li key={entry.name}>
                <button
                  type="button"
                  className="chooser-folder"
                  aria-label={`Browse ${entry.name}`}
                  disabled={busy}
                  onClick={() => {
                    onBrowse(childDirectory(currentDir, entry.name));
                  }}
                >
                  <IconFolder size={15} />
                  <span className="chooser-folder-name">{entry.name}</span>
                  <IconChevronRight size={14} className="chooser-folder-chevron" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {campaigns.length === 0 && folders.length === 0 ? (
        <p className="chooser-empty">
          {parent === null
            ? 'No subfolders here. This is the top of the folder tree.'
            : 'No subfolders here. Go up to another folder to look for your Campaign.'}
        </p>
      ) : null}
    </>
  );
}
