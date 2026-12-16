import type { ReactElement } from 'react';
import { useAppStore, type SessionStorage } from '../store/index.js';
import type { RasterSource } from '../viewport/RasterSource.js';
import { MapViewport } from './MapViewport.js';
import { RecoverySurface } from './RecoverySurface.js';
import './App.css';

function mapSurfaceMessage(hasCampaign: boolean): string {
  return hasCampaign ? 'Choose a Map to begin.' : 'No Campaign open yet.';
}

/**
 * Minimal Stage 1 shell. The inspector surface is a placeholder until Pin
 * authoring (pp-00019) lands; the Map surface is the live Viewport Seam.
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
  const activeMap = useAppStore(
    (state) => state.campaign?.maps.find((map) => map.id === state.ui.activeMapId) ?? null,
  );
  const campaignDir = useAppStore((state) => state.status.dir);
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
          <MapViewport
            rasterSource={rasterSource}
            map={activeMap}
            basePath={campaignDir}
            placeholder={mapSurfaceMessage(hasCampaign)}
          />

          <aside className="inspector" aria-label="Inspector">
            <h2 className="inspector-title">Inspector</h2>
            <p className="surface-hint">Pin details will appear here.</p>
          </aside>
        </main>
      )}
    </div>
  );
}
