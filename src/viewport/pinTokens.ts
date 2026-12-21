/**
 * Frozen Pin visual tokens and the reserved hollow semantics (pp-00020, #17).
 *
 * Values come from the frozen Design Handoff Rev. 0.4 / Wireframe Iteration 4:
 * a 2 px dark outer ring (`#121215`) with a 2 px light halo (`#f0f0f4`) outside
 * it, a category-coloured core, and a soft drop shadow. The core colour never
 * carries contrast alone — the matched ring pair separates on dark, mid-tone
 * and parchment terrain (Screen 5).
 *
 * The wireframe names the four palette roles enemy / quest / secret / location;
 * the Campaign schema names them location / npc / quest / note. They map by
 * role onto the same four frozen hexes (ratified for pp-00020):
 *   location → blue, npc → red, quest → gold, note → purple.
 *
 * Option B (ratified): a hollow core means "hidden from players" in GM Mode and
 * nothing else. `pinVisualFor` is the one decision point; no presentation
 * state (focus, hover, selection, drag, later ghost preview) is an input, so
 * none can collide with the reserved hollow construction. Player Mode never
 * renders this layer's GM snapshot — it renders from `projectPlayerView`.
 */
import type { MarkerCategory } from '../domain/campaign.js';

export const PIN_RING_OUTER = '#121215';
export const PIN_RING_HALO = '#f0f0f4';
export const PIN_RING_OUTER_WIDTH = 2;
export const PIN_RING_HALO_WIDTH = 2;

/** Hollow core fill (Wireframe `.pin.hollow`), reserved for hidden-from-players Pins. */
export const PIN_CORE_HOLLOW_FILL = 'rgba(255,255,255,0.06)';
export const PIN_SHADOW_COLOR = 'rgba(0,0,0,0.5)';
/** Canvas reset after the halo pass; matches CanvasRenderingContext2D's default. */
export const PIN_SHADOW_NONE = 'rgba(0, 0, 0, 0)';
export const PIN_SHADOW_BLUR_PX = 6;
export const PIN_SHADOW_OFFSET_Y_PX = 2;

export const PIN_CATEGORY_FILL: Readonly<Record<MarkerCategory, string>> = {
  location: '#4f9ee0',
  npc: '#e05555',
  quest: '#e0a02e',
  note: '#9a5fd0',
};

/**
 * Concentric radii in screen pixels matching the frozen wireframe `.pin`: a
 * 22 px circle whose 2 px dark outer ring encloses the core, plus a 2 px light
 * halo outside it. Each stroke is centred on its radius, so the core fill
 * spans 9 px, the outer ring 10 px and the halo 12 px.
 */
export const PIN_CORE_RADIUS = 9;
export const PIN_OUTER_RADIUS = PIN_CORE_RADIUS + PIN_RING_OUTER_WIDTH / 2;
export const PIN_HALO_RADIUS = PIN_OUTER_RADIUS + PIN_RING_OUTER_WIDTH / 2 + PIN_RING_HALO_WIDTH / 2;
/** Outermost painted radius; also the bounds padding for the viewport query. */
export const PIN_GLYPH_RADIUS = PIN_HALO_RADIUS + PIN_RING_HALO_WIDTH / 2;

/** The painted Pin recipe for one Pin. The rings and shadow never vary. */
export interface PinVisual {
  readonly coreFill: string;
  readonly coreRadius: number;
  readonly outerRing: string;
  readonly outerRingRadius: number;
  readonly outerRingWidth: number;
  readonly haloRing: string;
  readonly haloRingRadius: number;
  readonly haloRingWidth: number;
  readonly shadowColor: string;
  readonly shadowBlurPx: number;
  readonly shadowOffsetYPx: number;
}

/** The fields of a Pin that determine its painted glyph. */
export interface PinVisualInput {
  readonly category: MarkerCategory;
  readonly playerVisible?: boolean | undefined;
}

const RING_RECIPE = {
  coreRadius: PIN_CORE_RADIUS,
  outerRing: PIN_RING_OUTER,
  outerRingRadius: PIN_OUTER_RADIUS,
  outerRingWidth: PIN_RING_OUTER_WIDTH,
  haloRing: PIN_RING_HALO,
  haloRingRadius: PIN_HALO_RADIUS,
  haloRingWidth: PIN_RING_HALO_WIDTH,
  shadowColor: PIN_SHADOW_COLOR,
  shadowBlurPx: PIN_SHADOW_BLUR_PX,
  shadowOffsetYPx: PIN_SHADOW_OFFSET_Y_PX,
} as const;

function recipeWith(coreFill: string): PinVisual {
  return { coreFill, ...RING_RECIPE };
}

const VISIBLE_RECIPES: Readonly<Record<MarkerCategory, PinVisual>> = {
  location: recipeWith(PIN_CATEGORY_FILL.location),
  npc: recipeWith(PIN_CATEGORY_FILL.npc),
  quest: recipeWith(PIN_CATEGORY_FILL.quest),
  note: recipeWith(PIN_CATEGORY_FILL.note),
};
const HOLLOW_RECIPE = recipeWith(PIN_CORE_HOLLOW_FILL);

/** The frozen glyph recipe for a Pin; GM-only Pins (or unset, S7) are hollow. */
export function pinVisualFor(pin: PinVisualInput): PinVisual {
  return pin.playerVisible !== true ? HOLLOW_RECIPE : VISIBLE_RECIPES[pin.category];
}
