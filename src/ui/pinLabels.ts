/**
 * User-facing wording for a Pin (pp-00048).
 *
 * One source for the inspector line and the screen-reader announcement, so
 * the two never drift apart in meaning.
 */
import type { Marker, MarkerCategory } from '../store/index.js';

/**
 * Category names as the GM sees them in menus and the Pin editor.
 * The frozen schema category `note` is presented as Secret (the wireframe's
 * fourth palette role).
 */
const CATEGORY_LABELS: Record<MarkerCategory, string> = {
  location: 'Location',
  npc: 'NPC',
  quest: 'Quest',
  note: 'Secret',
};

export function categoryLabel(category: MarkerCategory): string {
  return CATEGORY_LABELS[category];
}

/** Player visibility as the GM reads it. Unset reads as hidden (S7). */
export function pinVisibilityLabel(pin: Marker): string {
  return pin.playerVisible === true ? 'Visible to players' : 'Hidden from players';
}

/** Whether the party has visited the Pin. */
export function pinVisitedLabel(pin: Marker): string {
  return pin.visitedAt === null ? 'Not visited' : 'Visited';
}

/** The Pin as the inspector shows it: name on its own line, then the details. */
export function pinDetails(pin: Marker): string {
  return `${categoryLabel(pin.category)} · ${pinVisibilityLabel(pin)} · ${pinVisitedLabel(pin)}`;
}

/** Hover tooltip text: name, category and visibility (echoes the outlined icon). */
export function pinTooltipText(pin: Marker): string {
  return `${pin.name} · ${categoryLabel(pin.category)} · ${pinVisibilityLabel(pin)}`;
}

/** The Pin as a screen reader hears it announced. */
export function describePin(pin: Marker): string {
  return `${pin.name}, ${categoryLabel(pin.category)}, ${pinVisibilityLabel(pin).toLowerCase()}, ${pinVisitedLabel(pin).toLowerCase()}`;
}
