/**
 * Pin contrast proof helpers (pp-00020, amended 2026-12-26).
 *
 * Shared by `tests/viewport/pinVisual.test.ts` (token-level guard) and
 * `tests/viewport/pinLayer.test.ts` (painted-icon render loop) so the three
 * wireframe Screen 5 swatches and WCAG contrast arithmetic stay identical.
 */
/** Wireframe Screen 5 swatches: dark, mid-tone, parchment. */
export const CONTRAST_SWATCHES = ['#16161a', '#4a5f44', '#efe3c6'] as const;

function channel(value: number): number {
  const normalized = value / 255;
  return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const red = channel((value >> 16) & 0xff);
  const green = channel((value >> 8) & 0xff);
  const blue = channel(value & 0xff);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** WCAG 2.x contrast ratio between two `#rrggbb` colours. */
export function contrastRatio(first: string, second: string): number {
  const brighter = Math.max(luminance(first), luminance(second));
  const darker = Math.min(luminance(first), luminance(second));
  return (brighter + 0.05) / (darker + 0.05);
}
