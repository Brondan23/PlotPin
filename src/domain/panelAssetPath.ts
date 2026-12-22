/**
 * Panel image path grammar (Tech Spec v1.1 §4.4, Architecture Doc §5.8).
 *
 * Mirrors the Rust containment grammar (`validate_relative`) narrowed to panel
 * images: a path must stay under `assets/`, use forward slashes only, never
 * traverse and end in a supported raster extension. Both the markdown sanitizer
 * and the store asset port read through this one predicate, so the TS-side
 * allowlist can only be stricter than Rust, never looser.
 *
 * Pure domain: imports nothing.
 */

const ASSET_EXTENSIONS: ReadonlySet<string> = new Set(['png', 'jpg', 'jpeg', 'webp']);

/** True when `raw` is a Campaign-relative image path inside `assets/`. */
export function isPanelAssetPath(raw: string): boolean {
  if (raw.length === 0) return false;
  if (raw.includes('\\')) return false;
  if (!raw.startsWith('assets/')) return false;
  if (hasWindowsPrefix(raw)) return false;

  const segments = raw.split('/');
  if (segments[0] !== 'assets' || segments.length < 2) return false;

  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') return false;
    if (segment.includes(':')) return false;
    for (const character of segment) {
      const code = character.codePointAt(0) ?? 0;
      if (code < 0x20 || code === 0x7f) return false;
    }
  }

  const fileName = segments[segments.length - 1] ?? '';
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0 || dot === fileName.length - 1) return false;
  return ASSET_EXTENSIONS.has(fileName.slice(dot + 1).toLowerCase());
}

/** Windows drive (`C:`) or UNC (`\\server`) prefixes, rejected on every host. */
function hasWindowsPrefix(raw: string): boolean {
  const driveLetter = raw.length >= 2 && /^[A-Za-z]:/.test(raw);
  return driveLetter || raw.startsWith('//');
}
