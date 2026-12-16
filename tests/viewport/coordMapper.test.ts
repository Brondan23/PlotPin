/**
 * CoordMapper: scale multiplier ↔ zoom, pixel → CRS.Simple, and the settled-view
 * cache. The seam's only home of image-to-screen arithmetic (Architecture §5.3).
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_SCALE,
  MAX_ZOOM,
  MIN_SCALE,
  MIN_ZOOM,
  clampScale,
  clampZoom,
  createCoordMapper,
  pixelToLatLng,
  scaleToZoom,
  zoomToScale,
} from '../../src/viewport/coordMapper.js';

describe('scale multiplier ↔ zoom', () => {
  it('CM1 maps multipliers to log2 zoom levels at the exact boundaries', () => {
    expect(scaleToZoom(1)).toBe(0);
    expect(scaleToZoom(0.5)).toBe(-1);
    expect(scaleToZoom(2)).toBe(1);
    expect(zoomToScale(0)).toBe(1);
    expect(zoomToScale(-1)).toBe(0.5);
  });

  it('CM2 clamps scales and zooms to the FR-1 0.1x–4x range', () => {
    expect(clampScale(0.01)).toBe(MIN_SCALE);
    expect(clampScale(16)).toBe(MAX_SCALE);
    expect(scaleToZoom(0.01)).toBe(MIN_ZOOM);
    expect(scaleToZoom(16)).toBe(MAX_ZOOM);
    expect(clampZoom(-10)).toBe(MIN_ZOOM);
    expect(clampZoom(10)).toBe(MAX_ZOOM);
    expect(zoomToScale(clampZoom(99))).toBe(MAX_SCALE);
  });

  it('CM3 maps image pixels to CRS.Simple lat/lng with y flipped', () => {
    // 8000x6000 Map: the top-left pixel (0,0) is lat 6000; the centre is lat 3000.
    expect(pixelToLatLng(0, 0, 6000)).toEqual([6000, 0]);
    expect(pixelToLatLng(4000, 3000, 6000)).toEqual([3000, 4000]);

    // Degenerate input falls back to 1x rather than NaN into the view.
    expect(scaleToZoom(Number.NaN)).toBe(0);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(MAX_ZOOM);
  });
});

describe('settled-view cache', () => {
  it('CM4 bumps the transform version only on a changed settle', () => {
    const mapper = createCoordMapper();

    const first = mapper.settle('map-a', [100, 200], 1);
    expect(first.transformVersion).toBe(1);
    expect(first.scale).toBe(2);

    // Re-settling an unchanged view is idempotent: no new version.
    const repeat = mapper.settle('map-a', [100, 200], 1);
    expect(repeat.transformVersion).toBe(1);
    expect(repeat).toBe(first);

    const moved = mapper.settle('map-a', [120, 200], 1);
    expect(moved.transformVersion).toBe(2);

    const rezoomed = mapper.settle('map-a', [120, 200], 2);
    expect(rezoomed.transformVersion).toBe(3);

    // Per-Map isolation: another Map starts from its own version 1.
    const other = mapper.settle('map-b', [0, 0], 0);
    expect(other.transformVersion).toBe(1);

    expect(mapper.get('map-a')?.transformVersion).toBe(3);
    mapper.forget('map-a');
    expect(mapper.get('map-a')).toBeNull();
    expect(mapper.get('map-b')).not.toBeNull();
  });

  it('CM6 rejects a non-finite center instead of caching NaN', () => {
    const mapper = createCoordMapper();
    expect(() => mapper.settle('map-a', [Number.NaN, 0], 1)).toThrow(RangeError);
    expect(() => mapper.settle('map-a', [0, Number.POSITIVE_INFINITY], 1)).toThrow(RangeError);
    expect(mapper.get('map-a')).toBeNull();
  });

  it('CM5 clamps the zoom recorded for a settled view', () => {
    const mapper = createCoordMapper();
    const settled = mapper.settle('map-a', [0, 0], 99);
    expect(settled.zoom).toBe(MAX_ZOOM);
    expect(settled.scale).toBe(MAX_SCALE);
  });
});
