/**
 * Pin visual tokens and the reserved outline semantics (pp-00020, amended 2026-12-26).
 *
 * A Pin is its type's icon — flag (Location), figure (NPC), exclamation mark
 * (Quest) or keyhole (Secret) — drawn on a warm parchment fill with an ink
 * casing so it separates from any raster tone. Shape, not colour, tells the
 * types apart; the palette stays one ink/parchment pair.
 *
 * Player-visible Pins are filled. GM-only Pins (`playerVisible !== true`,
 * including the S7 fail-safe of an absent field) keep the reserved *outline*
 * meaning: the same icon drawn outlined, a little larger, so hidden Pins read as
 * "not on the players' map" without needing a colour legend.
 *
 * `pinVisualFor` is the one decision point; no presentation state (focus,
 * hover, selection, drag, later ghost preview) is an input, so none can collide
 * with the reserved outline. Player Mode never renders this layer's GM
 * snapshot — it renders from `projectPlayerView`.
 */
import type { MarkerCategory } from '../domain/campaign.js';
import { PIN_ICON_BOX, pinIconFor, type PinIconShape } from './pinIcons.js';

/** Design size of a player-visible Pin icon, in screen pixels. */
export const PIN_ICON_SIZE = 26;
/** GM-only (hidden) Pins are drawn larger so the outline stays legible. */
export const PIN_GM_ONLY_ICON_SIZE = 30;
/** Dark casing drawn under every icon so it separates from any raster tone. */
export const PIN_ICON_CASING_WIDTH = 5;
/** Ink line that keeps the icon's own silhouette crisp inside the casing. */
export const PIN_ICON_STROKE_WIDTH = 1.6;

export const PIN_ICON_INK = '#1a120c';
/** The one light tone every Pin icon is drawn in. */
const PIN_ICON_PARCHMENT = '#f3e6c4';
export const PIN_ICON_FILL = PIN_ICON_PARCHMENT;
/** Hidden Pins draw the same icon as an outline instead of a filled shape. */
export const PIN_ICON_HIDDEN_STROKE = PIN_ICON_PARCHMENT;

export const PIN_SHADOW_COLOR = 'rgba(0,0,0,0.55)';
export const PIN_SHADOW_BLUR_PX = 6;
export const PIN_SHADOW_OFFSET_Y_PX = 2;
/** Canvas reset after the casing pass; matches CanvasRenderingContext2D's default. */
export const PIN_SHADOW_NONE = 'rgba(0, 0, 0, 0)';

/** The painted Pin recipe for one Pin. */
export interface PinVisual {
  readonly icon: PinIconShape;
  readonly size: number;
  /** True for player-visible Pins; false draws the reserved outline. */
  readonly filled: boolean;
  readonly casingWidth: number;
  readonly strokeWidth: number;
  readonly shadowColor: string;
  readonly shadowBlurPx: number;
  readonly shadowOffsetYPx: number;
}

/** The fields of a Pin that determine its painted icon. */
export interface PinVisualInput {
  readonly category: MarkerCategory;
  readonly playerVisible?: boolean | undefined;
}

/** Screen-space box of one painted Pin, anchored on its map position. */
export interface PinIconBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** The frozen icon recipe for a Pin; hidden Pins (or unset, S7) use the outline. */
export function pinVisualFor(pin: PinVisualInput): PinVisual {
  const filled = pin.playerVisible === true;
  return {
    icon: pinIconFor(pin.category),
    size: filled ? PIN_ICON_SIZE : PIN_GM_ONLY_ICON_SIZE,
    filled,
    casingWidth: PIN_ICON_CASING_WIDTH,
    strokeWidth: PIN_ICON_STROKE_WIDTH,
    shadowColor: PIN_SHADOW_COLOR,
    shadowBlurPx: PIN_SHADOW_BLUR_PX,
    shadowOffsetYPx: PIN_SHADOW_OFFSET_Y_PX,
  };
}

/** Where one icon sits on screen when its tip is drawn at `position`. */
export function pinIconBox(position: { readonly x: number; readonly y: number }, visual: PinVisual): PinIconBox {
  const scale = visual.size / PIN_ICON_BOX;
  return {
    left: position.x - visual.icon.anchor.x * scale,
    top: position.y - visual.icon.anchor.y * scale,
    width: visual.size,
    height: visual.size,
  };
}
