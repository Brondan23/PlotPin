/**
 * Floating Map Controls HUD (rendered inside `MapViewport` children context).
 *
 * Drives `zoomIn()`, `zoomOut()` and `resetView()` on `MapSurface`, and updates
 * the zoom percentage readout straight through a DOM ref on `onViewSettled` —
 * zero React commits during pan or zoom frames (ADR-002 / FP1).
 */
import { useEffect, useRef, type MutableRefObject, type ReactElement } from 'react';
import type { CampaignMap } from '../store/index.js';
import { useViewportSurface } from './MapViewport.js';
import { IconFitView, IconMinus, IconPlus } from './icons.js';

export interface MapControlsHudProps {
  readonly activeMap: CampaignMap | null;
  readonly pinCount: number;
  /** Lets the Campaign menu trigger the same reset as the HUD button. */
  readonly resetViewRef?: MutableRefObject<(() => void) | null>;
}

function formatScale(scale: number): string {
  return `${String(Math.round(scale * 100))}%`;
}

export function MapControlsHud({
  activeMap,
  pinCount,
  resetViewRef,
}: MapControlsHudProps): ReactElement | null {
  const { surfaceRef, surface } = useViewportSurface();
  const zoomReadoutRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (resetViewRef === undefined) return undefined;
    resetViewRef.current = () => {
      (surface ?? surfaceRef.current)?.resetView();
    };
    return () => {
      resetViewRef.current = null;
    };
  }, [surface, surfaceRef, resetViewRef]);

  useEffect(() => {
    if (surface === null) return undefined;
    if (zoomReadoutRef.current !== null) {
      zoomReadoutRef.current.textContent =
        activeMap === null ? '—' : formatScale(activeMap.initialView.zoom);
    }
    return surface.onViewSettled((scale) => {
      if (zoomReadoutRef.current === null) return;
      zoomReadoutRef.current.textContent = scale === null ? '—' : formatScale(scale);
    });
  }, [surface, activeMap]);

  if (activeMap === null) return null;

  return (
    <>
      {pinCount === 0 ? (
        <div className="map-onboarding-pill">
          Double-click anywhere on the Map to place a Pin, or use{' '}
          <strong>Add Pin</strong> above.
        </div>
      ) : null}

      <div className="map-hud-controls" role="group" aria-label="Map zoom controls">
        <button
          type="button"
          className="map-hud-btn"
          aria-label="Zoom out"
          title="Zoom out (−)"
          onClick={() => {
            surfaceRef.current?.zoomOut();
          }}
        >
          <IconMinus size={14} />
        </button>
        <span
          ref={zoomReadoutRef}
          className="map-hud-zoom"
          data-testid="map-zoom-readout"
          aria-live="polite"
          aria-atomic="true"
          title="Zoom level"
        >
          {formatScale(activeMap.initialView.zoom)}
        </span>
        <button
          type="button"
          className="map-hud-btn"
          aria-label="Zoom in"
          title="Zoom in (+)"
          onClick={() => {
            surfaceRef.current?.zoomIn();
          }}
        >
          <IconPlus size={14} />
        </button>
        <div className="map-hud-sep" aria-hidden="true" />
        <button
          type="button"
          className="map-hud-btn map-hud-fit"
          aria-label="Reset Map view"
          title="Reset Map to initial view"
          onClick={() => {
            surfaceRef.current?.resetView();
          }}
        >
          <IconFitView size={14} />
        </button>
      </div>
    </>
  );
}
