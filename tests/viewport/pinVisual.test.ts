/**
 * Frozen Pin visual tokens and reserved hollow semantics (pp-00020, #17).
 *
 * Seam: `viewport/pinTokens` — the single decision of what one Pin looks like
 * from its category and visibility. Tests here pin the frozen Design Handoff
 * values (Wireframe Iteration 4, Screen 5 contrast proof) and the Option B
 * reserved-hollow guard; the canvas renderer is exercised in `pinLayer.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import type { MarkerCategory } from '../../src/domain/campaign.js';
import {
  PIN_CATEGORY_FILL,
  PIN_CORE_HOLLOW_FILL,
  PIN_RING_HALO,
  PIN_RING_HALO_WIDTH,
  PIN_RING_OUTER,
  PIN_RING_OUTER_WIDTH,
  PIN_SHADOW_BLUR_PX,
  PIN_SHADOW_COLOR,
  PIN_SHADOW_OFFSET_Y_PX,
  pinVisualFor,
} from '../../src/viewport/pinTokens.js';
import { CONTRAST_SWATCHES, contrastRatio } from '../support/pinContrast.js';

const CATEGORIES: readonly MarkerCategory[] = ['location', 'npc', 'quest', 'note'];

describe('frozen Pin tokens', () => {
  it('PR1 uses the frozen double-ring, hollow and category palette tokens', () => {
    expect(PIN_RING_OUTER).toBe('#121215');
    expect(PIN_RING_HALO).toBe('#f0f0f4');
    expect(PIN_RING_OUTER_WIDTH).toBe(2);
    expect(PIN_RING_HALO_WIDTH).toBe(2);
    expect(PIN_CORE_HOLLOW_FILL).toBe('rgba(255,255,255,0.06)');
    expect(PIN_SHADOW_COLOR).toBe('rgba(0,0,0,0.5)');
    expect(PIN_SHADOW_BLUR_PX).toBe(6);
    expect(PIN_SHADOW_OFFSET_Y_PX).toBe(2);
    expect(PIN_CATEGORY_FILL).toEqual({
      location: '#4f9ee0',
      npc: '#e05555',
      quest: '#e0a02e',
      note: '#9a5fd0',
    });
  });
});

describe('Pin visual selection', () => {
  it('PR2 fills player-visible Pins by category and hollows hidden or unset Pins', () => {
    for (const category of CATEGORIES) {
      const visible = pinVisualFor({ category, playerVisible: true });
      expect(visible.coreFill, category).toBe(PIN_CATEGORY_FILL[category]);

      const hidden = pinVisualFor({ category, playerVisible: false });
      expect(hidden.coreFill, category).toBe(PIN_CORE_HOLLOW_FILL);

      // S7 fail-safe: an unset playerVisible reads as hidden, never leaks.
      const unset = pinVisualFor({ category });
      expect(unset.coreFill, category).toBe(PIN_CORE_HOLLOW_FILL);
    }
  });

  it('PR3 reserves hollow for GM-only Pins: no category or visibility changes the rings', () => {
    const reference = pinVisualFor({ category: 'location', playerVisible: true });
    const ringRecipe = (visual: ReturnType<typeof pinVisualFor>) => ({
      coreRadius: visual.coreRadius,
      outerRing: visual.outerRing,
      outerRingRadius: visual.outerRingRadius,
      outerRingWidth: visual.outerRingWidth,
      haloRing: visual.haloRing,
      haloRingRadius: visual.haloRingRadius,
      haloRingWidth: visual.haloRingWidth,
      shadowColor: visual.shadowColor,
      shadowBlurPx: visual.shadowBlurPx,
      shadowOffsetYPx: visual.shadowOffsetYPx,
    });
    const referenceRings = ringRecipe(reference);
    const hollowIds = new Set<string>();
    for (const category of CATEGORIES) {
      for (const playerVisible of [true, false, undefined] as const) {
        const visual = pinVisualFor({ category, playerVisible });
        expect(ringRecipe(visual), `${category}/${String(playerVisible)}`).toEqual(referenceRings);
        const hollow = visual.coreFill === PIN_CORE_HOLLOW_FILL;
        expect(hollow, `${category}/${String(playerVisible)}`).toBe(playerVisible !== true);
        if (hollow) hollowIds.add(`${category}/${String(playerVisible)}`);
      }
    }
    // The only hollow-producing inputs are playerVisible false or absent.
    expect([...hollowIds].sort()).toEqual(
      CATEGORIES.flatMap((category) => [`${category}/false`, `${category}/undefined`]).sort(),
    );
  });

  it('PR4 separates on all three frozen contrast cases with opposite-luminance rings', () => {
    // The matched ring pair itself must separate regardless of terrain.
    expect(contrastRatio(PIN_RING_OUTER, PIN_RING_HALO)).toBeGreaterThanOrEqual(7);
    for (const swatch of CONTRAST_SWATCHES) {
      const outerContrast = contrastRatio(PIN_RING_OUTER, swatch);
      const haloContrast = contrastRatio(PIN_RING_HALO, swatch);
      expect(
        Math.max(outerContrast, haloContrast),
        `one ring must separate from ${swatch}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
