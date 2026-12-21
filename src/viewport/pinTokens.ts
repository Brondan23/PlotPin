/**
 * Frozen Pin visual tokens and the reserved hollow semantics (pp-00020, #17).
 *
 * Player-visible Pins use the frozen Design Handoff Rev. 0.4 / Wireframe
 * Iteration 4 tokens: a 2 px dark outer ring (`#121215`) with a 2 px light halo
 * (`#f0f0f4`) outside it, a category-coloured core, and a soft drop shadow. The
 * core colour never carries contrast alone — the matched ring pair separates on
 * dark, mid-tone and parchment terrain (Screen 5).
 *
 * The wireframe names the four palette roles enemy / quest / secret / location;
 * the Campaign schema names them location / npc / quest / note. They map by
 * role onto the same four frozen hexes (ratified for pp-00020):
 *   location → blue, npc → red, quest → gold, note → purple.
 *
 * GM-only Pins (hidden from players) keep the reserved hollow semantic but are
 * styled for GM legibility (direction 2026-12-21): every radius grows by
 * `PIN_GM_ONLY_SIZE_DELTA_PX`, the rings brighten to `#3b3b46` / `#ffffff`,
 * and the hollow core carries the Pin's category RGB at low alpha instead of a
 * neutral white tint.
 *
 * Option B (ratified): only `playerVisible !== true` (hidden or unset, S7
 * fail-safe) selects the hollow recipes in GM Mode. `pinVisualFor` is the one
 * decision point; no presentation state (focus, hover, selection, drag, later
 * ghost preview) is an input, so none can collide with the reserved hollow
 * construction. Player Mode never renders this layer's GM snapshot — it renders
 * from `projectPlayerView`.
 */
import type { MarkerCategory } from '../domain/campaign.js';

export const PIN_RING_OUTER = '#121215';
export const PIN_RING_HALO = '#f0f0f4';
export const PIN_RING_OUTER_WIDTH = 2;
export const PIN_RING_HALO_WIDTH = 2;

/** Brighter GM-only ring pair, applied only to Pins hidden from players. */
export const PIN_GM_ONLY_RING_OUTER = '#3b3b46';
export const PIN_GM_ONLY_RING_HALO = '#ffffff';

/** Category-tinted hollow core: same category RGB at low alpha, hidden Pins only. */
export const PIN_HOLLOW_TINT_ALPHA = 0.28;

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

const hexToRgb = (hex: string): readonly [number, number, number] => {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
};

const tintedHollow = (categoryFill: string): string => {
  const [red, green, blue] = hexToRgb(categoryFill);
  return `rgba(${String(red)},${String(green)},${String(blue)},${String(PIN_HOLLOW_TINT_ALPHA)})`;
};

/** Hollow core per category: the player-visible hue at `PIN_HOLLOW_TINT_ALPHA`. */
export const PIN_HOLLOW_FILL: Readonly<Record<MarkerCategory, string>> = {
  location: tintedHollow(PIN_CATEGORY_FILL.location),
  npc: tintedHollow(PIN_CATEGORY_FILL.npc),
  quest: tintedHollow(PIN_CATEGORY_FILL.quest),
  note: tintedHollow(PIN_CATEGORY_FILL.note),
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
/** Outermost painted radius of a player-visible glyph. */
export const PIN_GLYPH_RADIUS = PIN_HALO_RADIUS + PIN_RING_HALO_WIDTH / 2;

/** GM-only Pins add 2 px to every radius (~18% larger glyph). */
export const PIN_GM_ONLY_SIZE_DELTA_PX = 2;
export const PIN_GM_ONLY_CORE_RADIUS = PIN_CORE_RADIUS + PIN_GM_ONLY_SIZE_DELTA_PX;
export const PIN_GM_ONLY_OUTER_RADIUS = PIN_OUTER_RADIUS + PIN_GM_ONLY_SIZE_DELTA_PX;
export const PIN_GM_ONLY_HALO_RADIUS = PIN_HALO_RADIUS + PIN_GM_ONLY_SIZE_DELTA_PX;
export const PIN_GM_ONLY_GLYPH_RADIUS = PIN_GLYPH_RADIUS + PIN_GM_ONLY_SIZE_DELTA_PX;

/** Largest painted glyph radius and core; bounds padding and pick reach clear it. */
export const PIN_MAX_GLYPH_RADIUS = PIN_GM_ONLY_GLYPH_RADIUS;
export const PIN_MAX_CORE_RADIUS = PIN_GM_ONLY_CORE_RADIUS;

/** The painted Pin recipe for one Pin. */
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

type RingRecipe = Omit<PinVisual, 'coreFill'>;

const VISIBLE_RING_RECIPE: RingRecipe = {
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
};

const GM_ONLY_RING_RECIPE: RingRecipe = {
  coreRadius: PIN_GM_ONLY_CORE_RADIUS,
  outerRing: PIN_GM_ONLY_RING_OUTER,
  outerRingRadius: PIN_GM_ONLY_OUTER_RADIUS,
  outerRingWidth: PIN_RING_OUTER_WIDTH,
  haloRing: PIN_GM_ONLY_RING_HALO,
  haloRingRadius: PIN_GM_ONLY_HALO_RADIUS,
  haloRingWidth: PIN_RING_HALO_WIDTH,
  shadowColor: PIN_SHADOW_COLOR,
  shadowBlurPx: PIN_SHADOW_BLUR_PX,
  shadowOffsetYPx: PIN_SHADOW_OFFSET_Y_PX,
};

function recipeWith(coreFill: string, ringRecipe: RingRecipe): PinVisual {
  return { coreFill, ...ringRecipe };
}

function recipesFor(
  fills: Readonly<Record<MarkerCategory, string>>,
  ringRecipe: RingRecipe,
): Readonly<Record<MarkerCategory, PinVisual>> {
  return {
    location: recipeWith(fills.location, ringRecipe),
    npc: recipeWith(fills.npc, ringRecipe),
    quest: recipeWith(fills.quest, ringRecipe),
    note: recipeWith(fills.note, ringRecipe),
  };
}

const VISIBLE_RECIPES = recipesFor(PIN_CATEGORY_FILL, VISIBLE_RING_RECIPE);
const GM_ONLY_RECIPES = recipesFor(PIN_HOLLOW_FILL, GM_ONLY_RING_RECIPE);

/** The frozen glyph recipe for a Pin; GM-only Pins (or unset, S7) use the GM variant. */
export function pinVisualFor(pin: PinVisualInput): PinVisual {
  return pin.playerVisible !== true
    ? GM_ONLY_RECIPES[pin.category]
    : VISIBLE_RECIPES[pin.category];
}
