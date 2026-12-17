/**
 * Coordinate arithmetic for the Viewport Seam (Architecture Doc §5.3, ADR-002).
 *
 * The public contract speaks *scale multipliers* (1 = 100%, FR-1 allows 0.1–4x);
 * Leaflet speaks zoom levels. This module is the only place that converts between
 * them, and the only place that holds the image-pixel ↔ CRS.Simple mapping.
 *
 * Image pixel space is authoritative (T2): the map's top-left pixel (0, 0) sits at
 * CRS.Simple lat = imageHeight, long = 0, and y grows downward, so the inverse
 * mapping flips the y axis: `lat = imageHeight - y`.
 *
 * The mapper is a cache of the *settled* view. It is refreshed on `moveend` and on
 * `show`, never per frame — pan/zoom frames do no arithmetic here, so the cache is
 * cheap to read after movement. Live overlay coordinates use Leaflet's current
 * container transform without mutating the settled cache.
 */

import type { Map as LeafletMap, Point, PointExpression } from 'leaflet';

/** Convert an image pixel to the current Leaflet container position. */
export function mapPixelToContainerPoint(
  map: LeafletMap, x: number, y: number, imageHeight: number,
): Point {
  return map.latLngToContainerPoint(pixelToLatLng(x, y, imageHeight));
}

/** Convert a container position back to image pixels using the current view. */
export function containerPointToMapPixel(
  map: LeafletMap, point: PointExpression, imageHeight: number,
): { x: number; y: number } {
  const position = map.containerPointToLatLng(point);
  return { x: position.lng, y: imageHeight - position.lat };
}

/** Scale multipliers allowed by FR-1. */
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;

/** Zoom clamps derived from the multipliers; Leaflet works in these. */
export const MIN_ZOOM = Math.log2(MIN_SCALE);
export const MAX_ZOOM = Math.log2(MAX_SCALE);

/** Zoom levels per +/- key press (0.5 ≈ steps between 1x and 1.41x). */
export const KEY_ZOOM_STEP = 0.5;

/** Screen pixels per Shift+Arrow press (matches Leaflet's `keyboardPanDelta`). */
export const KEY_PAN_DELTA_PX = 80;

const EPSILON = 1e-9;

/** Clamp a scale multiplier to [0.1, 4]. NaN falls back to 1x; ±∞ clamps to the bound. */
export function clampScale(scale: number): number {
  if (Number.isNaN(scale)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/** Clamp a zoom level to [log2(0.1), log2(4)]. NaN falls back to 1x; ±∞ clamps. */
export function clampZoom(zoom: number): number {
  if (Number.isNaN(zoom)) return 0;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** Scale multiplier (e.g. 0.5x) → Leaflet zoom level. Clamped to the allowed range. */
export function scaleToZoom(scale: number): number {
  return Math.log2(clampScale(scale));
}

/** Leaflet zoom level → scale multiplier. Clamped to the allowed range. */
export function zoomToScale(zoom: number): number {
  return 2 ** clampZoom(zoom);
}

/**
 * Image pixel coordinates (top-left origin, y grows downward) → CRS.Simple
 * `[lat, lng]`, as `L.setView` accepts. `imageHeight` is the Map's declared height.
 */
export function pixelToLatLng(
  x: number,
  y: number,
  imageHeight: number,
): [number, number] {
  return [imageHeight - y, x];
}

/** A view as it looked after the last settle. */
export interface SettledView {
  /** Owning Map's id, so per-map caches never collide. */
  readonly mapId: string;
  /** Bumps by one on every *changed* settle; re-settling the same view never bumps. */
  readonly transformVersion: number;
  /** CRS.Simple `[lat, lng]` of the settled center. */
  readonly center: readonly [number, number];
  /** Clamped zoom level. */
  readonly zoom: number;
  /** Scale multiplier (2^zoom), always within [0.1, 4]. */
  readonly scale: number;
}

export interface CoordMapper {
  /**
   * Record a settled view. Idempotent: settling an unchanged view returns the
   * existing entry and keeps its version, so settle bursts are free.
   * Throws RangeError on a non-finite center or zoom — a NaN view is a bug,
   * not a state worth caching.
   */
  settle(
    mapId: string,
    center: readonly [number, number],
    zoom: number,
  ): SettledView;
  /** Latest settled view for a Map, or null before the first settle. */
  get(mapId: string): SettledView | null;
  /** Forget one Map's cached view (all maps when omitted). */
  forget(mapId?: string): void;
}

export function createCoordMapper(): CoordMapper {
  const entries = new Map<string, SettledView>();
  const versions = new Map<string, number>();

  return {
    settle(mapId, center, zoom) {
      if (!Number.isFinite(center[0]) || !Number.isFinite(center[1])) {
        throw new RangeError(`CoordMapper: non-finite center [${String(center[0])}, ${String(center[1])}]`);
      }
      const clampedZoom = clampZoom(zoom);
      const scale = zoomToScale(clampedZoom);
      const previous = entries.get(mapId);
      if (
        previous !== undefined &&
        Math.abs(previous.center[0] - center[0]) < EPSILON &&
        Math.abs(previous.center[1] - center[1]) < EPSILON &&
        Math.abs(previous.zoom - clampedZoom) < EPSILON
      ) {
        return previous;
      }
      const transformVersion = (versions.get(mapId) ?? 0) + 1;
      versions.set(mapId, transformVersion);
      const settled: SettledView = Object.freeze({
        mapId,
        transformVersion,
        center: Object.freeze([center[0], center[1]] as const),
        zoom: clampedZoom,
        scale,
      });
      entries.set(mapId, settled);
      return settled;
    },

    get(mapId) {
      return entries.get(mapId) ?? null;
    },

    forget(mapId) {
      if (mapId === undefined) {
        entries.clear();
        versions.clear();
        return;
      }
      entries.delete(mapId);
      versions.delete(mapId);
    },
  };
}
