/**
 * Pin icon tokens and reserved outline semantics (pp-00020, amended 2026-12-26).
 *
 * Seam: `viewport/pinTokens` + `viewport/pinIcons` — the single decision of what
 * one Pin looks like from its type and visibility. Tests here pin the icon
 * palette, the two sizes and the reserved outline; the canvas renderer is
 * exercised in `pinLayer.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import type { MarkerCategory } from '../../src/domain/campaign.js';
import { PIN_ICON_BOX, pinIconFor, pinIconPath } from '../../src/viewport/pinIcons.js';
import {
  PIN_GM_ONLY_ICON_SIZE,
  PIN_ICON_CASING_WIDTH,
  PIN_ICON_FILL,
  PIN_ICON_HIDDEN_STROKE,
  PIN_ICON_INK,
  PIN_ICON_SIZE,
  PIN_ICON_STROKE_WIDTH,
  PIN_SHADOW_BLUR_PX,
  PIN_SHADOW_COLOR,
  PIN_SHADOW_OFFSET_Y_PX,
  pinIconBox,
  pinVisualFor,
} from '../../src/viewport/pinTokens.js';
import { CONTRAST_SWATCHES, contrastRatio } from '../support/pinContrast.js';

const CATEGORIES: readonly MarkerCategory[] = ['location', 'npc', 'quest', 'note'];

describe('Pin icon tokens', () => {
  it('PR1 uses one ink/parchment icon palette and gives every Pin type its own icon', () => {
    expect(PIN_ICON_BOX).toBe(24);
    expect(PIN_ICON_SIZE).toBe(26);
    expect(PIN_GM_ONLY_ICON_SIZE).toBe(30);
    expect(PIN_ICON_CASING_WIDTH).toBe(5);
    expect(PIN_ICON_STROKE_WIDTH).toBe(1.6);
    expect(PIN_ICON_INK).toBe('#1a120c');
    expect(PIN_ICON_FILL).toBe('#f3e6c4');
    expect(PIN_ICON_HIDDEN_STROKE).toBe('#f3e6c4');
    expect(PIN_SHADOW_COLOR).toBe('rgba(0,0,0,0.55)');
    expect(PIN_SHADOW_BLUR_PX).toBe(6);
    expect(PIN_SHADOW_OFFSET_Y_PX).toBe(2);

    // Shape, not colour, tells the types apart; every icon anchors its tip on
    // the bottom edge of the design box so all four mark the same Map point.
    const paths = CATEGORIES.map((category) => pinIconPath(pinIconFor(category)));
    expect(new Set(paths).size).toBe(CATEGORIES.length);
    for (const category of CATEGORIES) {
      expect(pinIconFor(category).anchor.y, category).toBe(PIN_ICON_BOX);
    }
  });

  it('PR2 fills player-visible Pins and outlines hidden or unset ones', () => {
    for (const category of CATEGORIES) {
      const visible = pinVisualFor({ category, playerVisible: true });
      expect(visible.filled, category).toBe(true);
      expect(visible.size, category).toBe(PIN_ICON_SIZE);

      const hidden = pinVisualFor({ category, playerVisible: false });
      expect(hidden.filled, category).toBe(false);
      expect(hidden.size, category).toBe(PIN_GM_ONLY_ICON_SIZE);

      // S7 fail-safe: an unset playerVisible reads as hidden, never leaks.
      const unset = pinVisualFor({ category });
      expect(unset.filled, category).toBe(false);
      expect(unset.size, category).toBe(PIN_GM_ONLY_ICON_SIZE);
    }
  });

  it('PR3 varies only the icon shape by category and only fill and size by visibility', () => {
    const outlined: string[] = [];
    for (const category of CATEGORIES) {
      const visible = pinVisualFor({ category, playerVisible: true });
      const hidden = pinVisualFor({ category, playerVisible: false });
      expect(hidden.icon, category).toBe(visible.icon);
      expect(hidden.casingWidth, category).toBe(visible.casingWidth);
      expect(hidden.strokeWidth, category).toBe(visible.strokeWidth);
      expect(hidden.shadowColor, category).toBe(visible.shadowColor);

      for (const playerVisible of [true, false, undefined] as const) {
        const visual = pinVisualFor({ category, playerVisible });
        if (!visual.filled) outlined.push(`${category}/${String(playerVisible)}`);
      }
    }
    // The only outline-producing inputs are playerVisible false or absent.
    expect(outlined.sort()).toEqual(
      CATEGORIES.flatMap((category) => [`${category}/false`, `${category}/undefined`]).sort(),
    );
  });

  it('PR4 keeps the casing and the icon separable on all three contrast cases', () => {
    expect(contrastRatio(PIN_ICON_INK, PIN_ICON_FILL)).toBeGreaterThanOrEqual(7);
    for (const swatch of CONTRAST_SWATCHES) {
      expect(
        Math.max(contrastRatio(PIN_ICON_INK, swatch), contrastRatio(PIN_ICON_FILL, swatch)),
        `one icon colour must separate from ${swatch}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('anchors every icon box on the Pin position so the tip marks the Map point', () => {
    for (const category of CATEGORIES) {
      const visual = pinVisualFor({ category, playerVisible: true });
      const box = pinIconBox({ x: 400, y: 300 }, visual);
      expect(box.width, category).toBe(PIN_ICON_SIZE);
      expect(box.height, category).toBe(PIN_ICON_SIZE);
      expect(box.top, category).toBe(300 - PIN_ICON_SIZE);
      expect(box.left + visual.icon.anchor.x * (PIN_ICON_SIZE / PIN_ICON_BOX), category).toBe(400);
    }
  });
});
