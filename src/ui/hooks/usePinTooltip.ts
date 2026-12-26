/**
 * Hover tooltip for Pins (pp-00020).
 *
 * The seam reports which Pin is under the pointer; this hook writes the label
 * and position straight into a ref'd DOM node, so pointer sweeps over the Map
 * never trigger a React render. The text shares `pinVisibilityLabel` with the
 * Pin card and the live announcement, echoing the outlined GM-only icon.
 */
import { useEffect, type RefObject } from 'react';
import type { MapSurface } from '../../viewport/leafletMapSurface.js';
import { pinTooltipText } from '../pinLabels.js';

export function usePinTooltip(
  surfaceRef: RefObject<MapSurface | null>,
  tooltipRef: RefObject<HTMLDivElement | null>,
  createSurface: (container: HTMLElement) => MapSurface,
): void {
  useEffect(() => {
    const surface = surfaceRef.current;
    const tooltip = tooltipRef.current;
    if (surface === null || tooltip === null) return undefined;
    const hide = () => {
      tooltip.hidden = true;
    };
    const unsubscribe = surface.onPinHover((hover) => {
      if (hover === null) {
        hide();
        return;
      }
      tooltip.textContent = pinTooltipText(hover.pin);
      tooltip.style.left = `${String(hover.at.x)}px`;
      tooltip.style.top = `${String(hover.at.y)}px`;
      tooltip.hidden = false;
    });
    return () => {
      unsubscribe();
      hide();
    };
  }, [surfaceRef, tooltipRef, createSurface]);
}
