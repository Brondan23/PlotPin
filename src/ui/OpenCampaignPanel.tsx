import { useState, useRef, type FormEvent, type ReactElement } from 'react';
import { useAppStore, type SessionStorage } from '../store/index.js';
import { IconAlert, IconFolderOpen, IconMap, IconPanelDoc } from './icons.js';

/**
 * Open a Campaign folder (first-run dock card and modal switcher).
 *
 * There is no native folder picker yet (the dialog plugin is not wired in), so
 * the GM enters the absolute path to the Campaign folder. Non-hydrated outcomes
 * project into the recovery surface automatically; only transport failures are
 * surfaced here.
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
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const open = async (): Promise<void> => {
    const dir = (inputRef.current?.value ?? path).trim();
    if (dir === '' || busy) return;
    setBusy(true);
    setError(null);
    try {
      const store = useAppStore.getState();
      // Switching Campaigns replaces the hydrated document, so pending edits
      // must reach disk first. A failed flush keeps the current Campaign open.
      if (store.campaign !== null && store.status.recovery.kind === 'none' && store.status.dirty) {
        const saved = await store.flushAutosave();
        if (!saved) {
          setError(
            'PlotPin could not save your current Campaign before switching. Your edits are still open here — check the Campaign folder and try again.',
          );
          return;
        }
      }
      const kind = await useAppStore.getState().openCampaign(dir, storage);
      if (kind === 'hydrated') {
        onHydrated?.();
      } else {
        setError(`The Campaign could not be opened (${kind}). Details are on the recovery surface.`);
      }
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void open();
  };

  return (
    <section
      className="open-campaign"
      aria-labelledby={showHeading ? 'open-campaign-heading' : undefined}
      aria-label={showHeading ? undefined : 'Open Campaign folder'}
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
            <p className="surface-hint">Enter the absolute path to a Campaign folder on disk.</p>
          </div>
        </div>
      ) : (
        <p className="surface-hint">Enter the absolute path to a Campaign folder on disk.</p>
      )}

      <form className="open-campaign-form" onSubmit={onSubmit}>
        <input
          className="open-campaign-input"
          type="text"
          aria-label="Campaign folder path"
          placeholder="/path/to/MyCampaign"
          value={path}
          onChange={(event) => {
            setPath(event.target.value);
          }}
          autoFocus
          ref={inputRef}
        />
        <button
          className="open-campaign-button"
          type="submit"
          disabled={busy || (path.trim() === '' && inputRef.current?.value.trim() === '')}
        >
          <IconFolderOpen size={15} />
          <span>{busy ? 'Opening…' : 'Open'}</span>
        </button>
      </form>

      {error !== null ? (
        <p className="open-campaign-error" role="alert">
          <IconAlert size={15} />
          <span>{error}</span>
        </p>
      ) : null}

      <div className="open-campaign-guide">
        <div className="guide-row">
          <IconMap size={14} />
          <span>
            Expects <code>campaign.json</code> and your Map image files inside the folder.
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
