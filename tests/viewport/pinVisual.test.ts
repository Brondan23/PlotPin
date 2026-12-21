/**
 * Frozen Pin visual tokens and reserved hollow semantics (pp-00020, #17).
 *
 * Seam: `viewport/pinTokens` — the single decision of what one Pin looks like
 * from its category and visibility. Tests here pin the frozen Design Handoff
 * values (Wireframe Iteration 4, Screen 5 contrast proof), the GM-only
 * visibility variant, and the Option B reserved-hollow guard; the canvas
 * renderer is exercised in `pinLayer.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import type { MarkerCategory } from '../../src/domain/campaign.js';
import {
  PIN_CATEGORY_FILL,
  PIN_CORE_RADIUS,
  PIN_GLYPH_RADIUS,
  PIN_GM_ONLY_CORE_RADIUS,
  PIN_GM_ONLY_GLYPH_RADIUS,
  PIN_GM_ONLY_HALO_RADIUS,
  PIN_GM_ONLY_OUTER_RADIUS,
  PIN_GM_ONLY_RING_HALO,
  PIN_GM_ONLY_RING_OUTER,
  PIN_GM_ONLY_SIZE_DELTA_PX,
  PIN_HALO_RADIUS,
  PIN_HOLLOW_FILL,
  PIN_HOLLOW_TINT_ALPHA,
  PIN_OUTER_RADIUS,
  PIN_RING_HALO,
  PIN_RING_HALO_WIDTH,
  PIN_RING_OUTER,
  PIN_RING_OUTER_WIDTH,
  PIN_SHADOW_BLUR_PX,
  PIN_SHADOW_COLOR,
  PIN_SHADOW_OFFSET_Y_PX,
  pinVisualFor,
} from '../../src/viewport/pinTokens.js';
import { CONTRAST_SWATCHES, compositeOver, contrastRatio } from '../support/pinContrast.js';

const CATEGORIES: readonly MarkerCategory[] = ['location', 'npc', 'quest', 'note'];

describe('frozen Pin tokens', () => {
  it('PR1 uses the frozen double-ring, hollow and category palette tokens', () => {
    expect(PIN_RING_OUTER).toBe('#121215');
    expect(PIN_RING_HALO).toBe('#f0f0f4');
    expect(PIN_RING_OUTER_WIDTH).toBe(2);
    expect(PIN_RING_HALO_WIDTH).toBe(2);
    expect(PIN_GM_ONLY_RING_OUTER).toBe('#3b3b46');
    expect(PIN_GM_ONLY_RING_HALO).toBe('#ffffff');
    expect(PIN_HOLLOW_TINT_ALPHA).toBe(0.28);
    expect(PIN_HOLLOW_FILL).toEqual({
      location: 'rgba(79,158,224,0.28)',
      npc: 'rgba(224,85,85,0.28)',
      quest: 'rgba(224,160,46,0.28)',
      note: 'rgba(154,95,208,0.28)',
    });
    expect(PIN_SHADOW_COLOR).toBe('rgba(0,0,0,0.5)');
    expect(PIN_SHADOW_BLUR_PX).toBe(6);
    expect(PIN_SHADOW_OFFSET_Y_PX).toBe(2);
    expect(PIN_CATEGORY_FILL).toEqual({
      location: '#4f9ee0',
      npc: '#e05555',
      quest: '#e0a02e',
      note: '#9a5fd0',
    });
    expect(PIN_CORE_RADIUS).toBe(9);
    expect(PIN_OUTER_RADIUS).toBe(10);
    expect(PIN_HALO_RADIUS).toBe(12);
    expect(PIN_GLYPH_RADIUS).toBe(13);
    expect(PIN_GM_ONLY_SIZE_DELTA_PX).toBe(2);
    expect(PIN_GM_ONLY_CORE_RADIUS).toBe(11);
    expect(PIN_GM_ONLY_OUTER_RADIUS).toBe(12);
    expect(PIN_GM_ONLY_HALO_RADIUS).toBe(14);
    expect(PIN_GM_ONLY_GLYPH_RADIUS).toBe(15);
  });
});

describe('Pin visual selection', () => {
  it('PR2 fills player-visible Pins by category and tint-hollows hidden or unset Pins', () => {
    for (const category of CATEGORIES) {
      const visible = pinVisualFor({ category, playerVisible: true });
      expect(visible.coreFill, category).toBe(PIN_CATEGORY_FILL[category]);

      const hidden = pinVisualFor({ category, playerVisible: false });
      expect(hidden.coreFill, category).toBe(PIN_HOLLOW_FILL[category]);

      // S7 fail-safe: an unset playerVisible reads as hidden, never leaks.
      const unset = pinVisualFor({ category });
      expect(unset.coreFill, category).toBe(PIN_HOLLOW_FILL[category]);
    }
  });

  it('PR3 reserves hollow for GM-only Pins and varies rings and size only by visibility', () => {
    const visibleReference = pinVisualFor({ category: 'location', playerVisible: true });
    const hiddenReference = pinVisualFor({ category: 'location', playerVisible: false });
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
    const visibleRings = ringRecipe(visibleReference);
    const hiddenRings = ringRecipe(hiddenReference);
    expect(hiddenRings).toMatchObject({
      coreRadius: PIN_GM_ONLY_CORE_RADIUS,
      outerRing: PIN_GM_ONLY_RING_OUTER,
      outerRingRadius: PIN_GM_ONLY_OUTER_RADIUS,
      haloRing: PIN_GM_ONLY_RING_HALO,
      haloRingRadius: PIN_GM_ONLY_HALO_RADIUS,
    });

    const hollowIds = new Set<string>();
    for (const category of CATEGORIES) {
      expect(PIN_HOLLOW_FILL[category], category).not.toBe(PIN_CATEGORY_FILL[category]);
      for (const playerVisible of [true, false, undefined] as const) {
        const visual = pinVisualFor({ category, playerVisible });
        const hollow = visual.coreFill === PIN_HOLLOW_FILL[category];
        expect(hollow, `${category}/${String(playerVisible)}`).toBe(playerVisible !== true);
        expect(
          ringRecipe(visual),
          `${category}/${String(playerVisible)}`,
        ).toEqual(playerVisible === true ? visibleRings : hiddenRings);
        if (hollow) hollowIds.add(`${category}/${String(playerVisible)}`);
      }
    }
    // The only hollow-producing inputs are playerVisible false or absent.
    expect([...hollowIds].sort()).toEqual(
      CATEGORIES.flatMap((category) => [`${category}/false`, `${category}/undefined`]).sort(),
    );
  });

  it('PR4 separates both ring pairs and the hollow core from its filled sibling on all three contrast cases', () => {
    // Both the player-visible and the brighter GM-only ring pair must separate.
    const ringPairs = [
      [PIN_RING_OUTER, PIN_RING_HALO],
      [PIN_GM_ONLY_RING_OUTER, PIN_GM_ONLY_RING_HALO],
    ] as const;
    for (const [outer, halo] of ringPairs) {
      expect(contrastRatio(outer, halo)).toBeGreaterThanOrEqual(7);
    }
    for (const swatch of CONTRAST_SWATCHES) {
      for (const [outer, halo] of ringPairs) {
        const outerContrast = contrastRatio(outer, swatch);
        const haloContrast = contrastRatio(halo, swatch);
        expect(
          Math.max(outerContrast, haloContrast),
          `one ring must separate from ${swatch}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      // The tinted hollow composites over terrain; its luminance delta from the
      // solid category fill keeps "hollow vs filled" legible on every case.
      for (const category of CATEGORIES) {
        const hollowOnSwatch = compositeOver(PIN_HOLLOW_FILL[category], swatch);
        expect(
          contrastRatio(hollowOnSwatch, PIN_CATEGORY_FILL[category]),
          `${category} hollow vs filled on ${swatch}`,
        ).toBeGreaterThanOrEqual(1.4);
      }
    }
  });
});
