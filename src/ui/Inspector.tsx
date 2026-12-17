/**
 * Inspector (pp-00048): echoes the selected Pin.
 *
 * Read-only until Pin authoring (pp-00019) lands. It shows the Pin the GM
 * selected on the Map, wherever that selection came from.
 */
import type { ReactElement } from 'react';
import type { Marker } from '../store/index.js';
import { pinDetails } from './pinLabels.js';

export function Inspector({ pin }: { readonly pin: Marker | null }): ReactElement {
  return (
    <>
      <h2 className="inspector-title">Inspector</h2>
      {pin === null ? (
        <p className="surface-hint">Pin details will appear here.</p>
      ) : (
        <>
          <h3 className="inspector-pin-name">{pin.name}</h3>
          <p className="surface-hint">{pinDetails(pin)}</p>
        </>
      )}
    </>
  );
}
