/**
 * Panel asset path grammar (pp-00021).
 *
 * Mirrors the Rust containment grammar (`validate_relative`) narrowed to panel
 * images: a path must stay under `assets/`, use forward slashes only, never
 * traverse and end in a supported raster extension. Both the sanitizer and the
 * store asset port read through this one predicate.
 */
import { describe, expect, it } from 'vitest';
import { isPanelAssetPath } from '../../src/domain/panelAssetPath.js';

describe('isPanelAssetPath', () => {
  it('AP1 accepts plain and nested asset paths with supported extensions', () => {
    for (const path of [
      'assets/image.png',
      'assets/scan.jpeg',
      'assets/photo.jpg',
      'assets/map.WEBP',
      'assets/Barovia Übersicht 1.png',
      'assets/session-1/battle plan.webp',
    ]) {
      expect(isPanelAssetPath(path), path).toBe(true);
    }
  });

  it('AP2 rejects paths outside assets/, traversal, absolute and Windows forms', () => {
    for (const path of [
      '',
      'image.png',
      'maps/image.png',
      'assets/../secret.png',
      'assets/../../etc/passwd.png',
      '../assets/image.png',
      '/assets/image.png',
      'C:/assets/image.png',
      'c:\\assets\\image.png',
      '\\\\server\\share\\image.png',
      'assets\\image.png',
      'assets//image.png',
      'assets/./image.png',
      'assets/',
      'assets/dir/',
    ]) {
      expect(isPanelAssetPath(path), path).toBe(false);
    }
  });

  it('AP3 rejects unsupported or missing extensions and control characters', () => {
    for (const path of [
      'assets/anim.gif',
      'assets/vector.svg',
      'assets/page.html',
      'assets/script.js',
      'assets/no-extension',
      'assets/image.png.exe',
      'assets/bad\u0000name.png',
      'assets/bad\nname.png',
      'assets/colon:stream.png',
    ]) {
      expect(isPanelAssetPath(path), path).toBe(false);
    }
  });
});
