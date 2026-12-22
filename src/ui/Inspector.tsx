/**
 * Inspector (pp-00048): echoes the selected Pin and, for a hydrated Campaign,
 * hosts the Pin's panel workspace (pp-00021).
 */
import type { ReactElement } from 'react';
import type { Marker, PanelAssetPort } from '../store/index.js';
import { PanelWorkspace } from './panels/PanelWorkspace.js';
import { pinDetails } from './pinLabels.js';

export interface InspectorProps {
  readonly pin: Marker | null;
  readonly assetPort: PanelAssetPort;
  readonly focusToken?: number;
}

export function Inspector({ pin, assetPort, focusToken = 0 }: InspectorProps): ReactElement {
  return (
    <>
      <h2 className="inspector-title">Inspector</h2>
      {pin === null ? (
        <p className="surface-hint">Pin details will appear here.</p>
      ) : (
        <>
          <h3 className="inspector-pin-name">{pin.name}</h3>
          <p className="surface-hint">{pinDetails(pin)}</p>
          <PanelWorkspace pin={pin} assetPort={assetPort} focusToken={focusToken} />
        </>
      )}
    </>
  );
}
