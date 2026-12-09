import type { ReactElement } from 'react';
import { useAppStore, type SessionStorage } from '../store/index.js';
import { RecoverySurface } from './RecoverySurface.js';
import './App.css';

function mapSurfaceMessage(hasCampaign: boolean, activeMapId: string | null): string {
  if (!hasCampaign) {
    return 'No Campaign open yet.';
  }
  if (activeMapId === null) {
    return 'Choose a Map to begin.';
  }
  return 'Map surface ready.';
}

/**
 * Minimal Stage 1 shell. The map and inspector surfaces are placeholders
 * until the Viewport Seam (pp-00018) and Pin authoring (pp-00019) land.
 *
 * A recovery, Safe Mode or load-stop state replaces the workspace entirely: the
 * normal surfaces must never appear over a Campaign that did not hydrate.
 */
export function App({
  storage,
  onQuit,
}: {
  storage: SessionStorage;
  onQuit: () => void;
}): ReactElement {
  const hasCampaign = useAppStore((state) => state.campaign !== null);
  const activeMapId = useAppStore((state) => state.ui.activeMapId);
  const hasRecovery = useAppStore((state) => state.status.recovery.kind !== 'none');

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <h1 className="brand-name">PlotPin</h1>
          <p className="brand-tagline">Your campaign, pinned.</p>
        </div>
        <span className="build-label">Scaffold</span>
      </header>

      {hasRecovery ? (
        <main className="workspace workspace-recovery">
          <RecoverySurface storage={storage} onQuit={onQuit} />
        </main>
      ) : (
        <main className="workspace">
          <section className="map-surface" aria-label="Map">
            <p className="surface-hint">{mapSurfaceMessage(hasCampaign, activeMapId)}</p>
          </section>

          <aside className="inspector" aria-label="Inspector">
            <h2 className="inspector-title">Inspector</h2>
            <p className="surface-hint">Pin details will appear here.</p>
          </aside>
        </main>
      )}
    </div>
  );
}
