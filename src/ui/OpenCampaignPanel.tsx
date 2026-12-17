import { useState, useRef, type FormEvent, type ReactElement } from 'react';
import { useAppStore, type SessionStorage } from '../store/index.js';

/**
 * Open a Campaign folder (Stage 1 minimal).
 *
 * There is no native folder picker yet (the dialog plugin is not wired in), so
 * the GM enters the absolute path to the Campaign folder. Non-hydrated outcomes
 * project into the recovery surface automatically; only transport failures are
 * surfaced here.
 */
export function OpenCampaignPanel({
  storage,
}: {
  storage: SessionStorage;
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
      const kind = await useAppStore.getState().openCampaign(dir, storage);
      if (kind !== 'hydrated') {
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
    <section className="open-campaign" aria-labelledby="open-campaign-heading">
      <h2 id="open-campaign-heading" className="inspector-title">
        Open a Campaign
      </h2>
      <p className="surface-hint">Enter the absolute path to a Campaign folder.</p>
      <form className="open-campaign-form" onSubmit={onSubmit}>
        <input
          className="open-campaign-input"
          type="text"
          aria-label="Campaign folder path"
          placeholder="/path/to/campaign"
          value={path}
          onChange={(event) => {
            setPath(event.target.value);
          }}
          autoFocus
          ref={inputRef}
        />
        <button className="open-campaign-button" type="submit" disabled={busy || (path.trim() === '' && inputRef.current?.value.trim() === '')}>
          {busy ? 'Opening…' : 'Open'}
        </button>
      </form>
      {error !== null && (
        <p className="open-campaign-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
