import type { ReactElement } from 'react';
import { useAppStore, type SessionStorage } from '../store/index.js';
import { IconAlert, IconFolderOpen } from './icons.js';

/**
 * What the backup can restore, stated in terms of the loss the GM faces.
 */
function lossSummary(bakRotatedAt: string | null): string {
  if (bakRotatedAt === null) {
    return (
      'A validated backup is available, but its rotation time is unknown. ' +
      'Changes made after the last successful rotation are not included.'
    );
  }
  return (
    `A validated backup from ${bakRotatedAt} is available. ` +
    'Changes saved after that time are not included.'
  );
}

/**
 * Recovery, Safe Mode and hard-stop surfaces (Tech Spec v1.1 §5.2).
 *
 * The panel is a renderer over `status.recovery`; every state change goes through
 * the store actions, which call the storage seam. It never reads or writes a
 * campaign file itself, and Safe Mode is read-only by construction: the raw text
 * is shown, never edited or saved.
 */
export function RecoverySurface({
  storage,
  onQuit,
}: {
  readonly storage: SessionStorage;
  readonly onQuit: () => void;
}): ReactElement | null {
  const recovery = useAppStore((state) => state.status.recovery);

  if (recovery.kind === 'none') return null;

  if (recovery.kind === 'recoverable') {
    return (
      <section className="recovery-surface" aria-labelledby="recovery-heading">
        <div className="recovery-header">
          <span className="recovery-badge recovery-badge-warning">
            <IconAlert size={18} />
          </span>
          <div>
            <h2 id="recovery-heading">Recovery Mode</h2>
            <p className="recovery-lead">The live Campaign file could not be loaded.</p>
          </div>
        </div>
        <p className="recovery-detail">{recovery.liveError}</p>
        <p className="recovery-body">{lossSummary(recovery.bakRotatedAt)}</p>
        {recovery.warnings.length > 0 && (
          <ul className="recovery-warnings">
            {recovery.warnings.map((warning, index) => (
              <li key={`${String(index)}:${warning}`}>{warning}</li>
            ))}
          </ul>
        )}
        {recovery.restoreError !== null && (
          <p className="recovery-error" role="alert">
            Restore failed: {recovery.restoreError}
          </p>
        )}
        <div className="recovery-actions">
          <button
            type="button"
            className="btn-primary"
            onClick={() => void useAppStore.getState().restoreBackup(storage)}
          >
            <IconFolderOpen size={15} />
            <span>Restore backup</span>
          </button>
          <button type="button" className="btn-ghost" onClick={onQuit}>
            Quit
          </button>
        </div>
      </section>
    );
  }

  if (recovery.kind === 'safeMode') {
    return (
      <section className="recovery-surface" aria-labelledby="safe-mode-heading">
        <div className="recovery-header">
          <span className="recovery-badge recovery-badge-danger">
            <IconAlert size={18} />
          </span>
          <div>
            <h2 id="safe-mode-heading">Safe Mode</h2>
            <p className="recovery-lead">
              Neither the live file nor the backup could be loaded. Nothing has been
              written; this view is read-only.
            </p>
          </div>
        </div>
        <p className="recovery-detail">Live: {recovery.liveError}</p>
        {recovery.bakError !== null && (
          <p className="recovery-detail">Backup: {recovery.bakError}</p>
        )}
        <pre className="safe-mode-raw" aria-label="Raw campaign.json" tabIndex={0}>
          {recovery.rawLive ?? 'campaign.json could not be read.'}
        </pre>
        <div className="recovery-actions">
          <button
            type="button"
            className="btn-primary"
            onClick={() => void useAppStore.getState().retryLoad(storage)}
          >
            Retry load
          </button>
        </div>
      </section>
    );
  }

  const issues = recovery.kind === 'invalid' ? recovery.issues : [];
  return (
    <section className="recovery-surface" aria-labelledby="load-stop-heading">
      <div className="recovery-header">
        <span className="recovery-badge recovery-badge-danger">
          <IconAlert size={18} />
        </span>
        <div>
          <h2 id="load-stop-heading">Campaign load stopped</h2>
        </div>
      </div>
      <p className="recovery-detail">{recovery.detail}</p>
      {issues.length > 0 && (
        <ul className="recovery-warnings">
          {issues.map((issue) => (
            <li key={`${issue.path}:${issue.rule}`}>
              {issue.path === '' ? 'campaign.json' : issue.path} — {issue.message}
            </li>
          ))}
        </ul>
      )}
      <div className="recovery-actions">
        <button
          type="button"
          className="btn-primary"
          onClick={() => void useAppStore.getState().retryLoad(storage)}
        >
          Retry load
        </button>
      </div>
    </section>
  );
}
