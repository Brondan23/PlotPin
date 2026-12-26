import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import {
  useAppStore,
  type CampaignDirEntry,
  type SessionStorage,
} from '../store/index.js';
import {
  IconAlert,
  IconArrowUp,
  IconChevronRight,
  IconCompassPin,
  IconFolder,
  IconFolderOpen,
  IconMap,
  IconPanelDoc,
  IconRefresh,
} from './icons.js';

/** The folder above `dir`, or `null` at a filesystem root. Handles `/` and `\`. */
function parentDirectory(dir: string): string | null {
  const trimmed = dir.length > 1 ? dir.replace(/[\\/]+$/, '') : dir;
  if (trimmed === '' || trimmed === '/' || trimmed === '\\' || /^[A-Za-z]:[\\/]$/.test(trimmed)) {
    return null;
  }
  const slash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (slash < 0) return null;
  if (slash === 0) return trimmed[0] ?? null;
  const parent = trimmed.slice(0, slash);
  if (/^[A-Za-z]:$/.test(parent)) {
    return `${parent}${trimmed[slash] ?? '\\'}`;
  }
  return parent;
}

/** Join a child folder name onto `dir` with the separator `dir` already uses. */
function childDirectory(dir: string, name: string): string {
  if (dir.endsWith('/') || dir.endsWith('\\')) return `${dir}${name}`;
  const separator = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return `${dir}${separator}${name}`;
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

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
  onHydrated,
}: {
  readonly storage: SessionStorage;
  readonly showHeading?: boolean;
  readonly onHydrated?: () => void;
}): ReactElement {
  const [currentDir, setCurrentDir] = useState<string | null>(null);
  const [entries, setEntries] = useState<readonly CampaignDirEntry[]>([]);
  const [browsing, setBrowsing] = useState(true);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [openingDir, setOpeningDir] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const loadDirectory = useCallback(
    async (dir: string): Promise<void> => {
      const request = requestRef.current + 1;
      requestRef.current = request;
      setBrowsing(true);
      setBrowseError(null);
      try {
        const listed = await storage.listCampaignDir(dir);
        if (requestRef.current !== request) return;
        setCurrentDir(dir);
        setEntries(listed);
      } catch (cause: unknown) {
        if (requestRef.current !== request) return;
        setCurrentDir(dir);
        setEntries([]);
        setBrowseError(errorMessage(cause));
      } finally {
        if (requestRef.current === request) setBrowsing(false);
      }
    },
    [storage],
  );

  const startAtHome = useCallback(async (): Promise<void> => {
    const request = requestRef.current + 1;
    requestRef.current = request;
    setBrowsing(true);
    setBrowseError(null);
    try {
      const home = await storage.homeDir();
      if (requestRef.current !== request) return;
      await loadDirectory(home);
    } catch (cause: unknown) {
      if (requestRef.current !== request) return;
      setCurrentDir(null);
      setEntries([]);
      setBrowseError(errorMessage(cause));
      setBrowsing(false);
    }
  }, [storage, loadDirectory]);

  useEffect(() => {
    setOpenError(null);
    void startAtHome();
    return () => {
      requestRef.current += 1;
    };
  }, [startAtHome]);

  const openCampaignDir = async (dir: string): Promise<void> => {
    if (openingDir !== null) return;
    setOpeningDir(dir);
    setOpenError(null);
    try {
      const store = useAppStore.getState();
      // Switching Campaigns replaces the hydrated document, so pending edits
      // must reach disk first. A failed flush keeps the current Campaign open.
      if (store.campaign !== null && store.status.recovery.kind === 'none' && store.status.dirty) {
        const saved = await store.flushAutosave();
        if (!saved) {
          setOpenError(
            'PlotPin could not save your current Campaign before switching. Your edits are still open here — check the Campaign folder and try again.',
          );
          return;
        }
      }
      const kind = await useAppStore.getState().openCampaign(dir, storage);
      if (kind === 'hydrated') {
        onHydrated?.();
      } else {
        setOpenError(
          `The Campaign could not be opened (${kind}). Details are on the recovery surface.`,
        );
      }
    } catch (cause: unknown) {
      setOpenError(errorMessage(cause));
    } finally {
      setOpeningDir(null);
    }
  };

  const busy = openingDir !== null;
  const parent = currentDir === null ? null : parentDirectory(currentDir);
  const campaigns = entries.filter((entry) => entry.isCampaign);
  const folders = entries.filter((entry) => !entry.isCampaign);

  const retryBrowse = (): void => {
    if (currentDir === null) void startAtHome();
    else void loadDirectory(currentDir);
  };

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
            if (parent !== null) void loadDirectory(parent);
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
            if (currentDir !== null) void loadDirectory(currentDir);
          }}
        >
          <IconRefresh size={14} />
        </button>
      </div>

      {browseError !== null ? (
        <div className="open-campaign-error chooser-error" role="alert">
          <IconAlert size={15} />
          <span className="chooser-error-text">{browseError}</span>
          <button type="button" className="chooser-retry" onClick={retryBrowse}>
            Try again
          </button>
        </div>
      ) : browsing ? (
        <p className="chooser-status" aria-live="polite">
          Reading folder…
        </p>
      ) : currentDir === null ? null : (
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
                        void openCampaignDir(dir);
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
                        void loadDirectory(childDirectory(currentDir, entry.name));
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
              No subfolders here. Go up to another folder to look for your Campaign.
            </p>
          ) : null}
        </>
      )}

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
