/**
 * Inspector (pp-00048): echoes the selected Pin.
 *
 * Read-only until Pin authoring (pp-00019) lands. It shows the Pin the GM
 * selected on the Map, wherever that selection came from.
 */
import type { ReactElement } from 'react';
import type { Marker } from '../store/index.js';

const EMPTY = 'Pin details will appear here.';

export function Inspector({ pin }: { readonly pin: Marker | null }): ReactElement {
  return (
    <>
      <h2 className="inspector-title">Inspector</h2>
      {pin === null ? (
        <p className="surface-hint">{EMPTY}</p>
      ) : (
        <>
          <h3 className="inspector-pin-name">{pin.name}</h3>
          <p className="surface-hint">
            {pin.category} · {pin.playerVisible === true ? 'Visible to players' : 'Hidden from players'} ·{' '}
            {pin.visitedAt === null ? 'Not visited' : 'Visited'}
          </p>
        </>
      )}
    </>
  );
}
