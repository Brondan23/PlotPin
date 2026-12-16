/**
 * Viewport Seam raster contract (Architecture Doc §5.3, ADR-002).
 *
 * This is the single secret the seam protects: nothing outside `viewport/` knows
 * whether a Map is one image or ten thousand tiles. The seam receives bytes through
 * an injected reader port and returns a layer the caller can mount; it never touches
 * the disk, the network or the store.
 *
 * Pixel space is authoritative (T2): a raster's bounds are its Map's declared pixel
 * dimensions, in `CRS.Simple` latitude/longitude slots — `[0, 0]` is the top-left of
 * the image and `[imageHeight, imageWidth]` the bottom-right.
 */
import type { Layer } from 'leaflet';
import type { CampaignMap } from '../domain/campaign.js';

/** Raster media types a Campaign folder may contain (Tech Spec §4.1). */
export type RasterMediaType = 'image/png' | 'image/jpeg' | 'image/webp';

/** One raster asset read through the Storage Seam. */
export interface RasterAsset {
  readonly mediaType: RasterMediaType;
  /** ArrayBuffer-backed so it can be handed to a Blob without a copy. */
  readonly bytes: Uint8Array<ArrayBuffer>;
}

/**
 * Reads a Campaign-relative asset path out of `basePath`.
 *
 * Injected at composition so the seam owns no persistence knowledge; the adapter
 * that satisfies it is the Storage Seam's contained `readAsset`.
 */
export type ReadAsset = (basePath: string, relativePath: string) => Promise<RasterAsset>;

/**
 * The Map fields the raster seam needs — a structural projection of the domain's
 * `CampaignMap`. Declared as a `Pick` so this type drifts with `CampaignMap` instead
 * of silently disagreeing with it. `initialView` carries the declared opening
 * framing (see `initialView` in the schema); the surface applies it on `show`.
 */
export type RasterMapRef = Pick<
  CampaignMap,
  'id' | 'imagePath' | 'imageWidth' | 'imageHeight' | 'initialView'
>;

/** A raster that can be mounted as exactly one Leaflet layer. */
export interface LoadedRaster {
  /** Declared image width in source pixels. */
  readonly width: number;
  /** Declared image height in source pixels. */
  readonly height: number;
  /**
   * The Leaflet layer that displays this raster.
   *
   * `Layer`, not `ImageOverlay`: a tiled source (R1.4) returns a `GridLayer`
   * through this same contract without callers branching on `kind`.
   */
  toTileLayer(): Layer;
  /** Release the raster's object URL once its layer is gone. Idempotent. */
  release(): void;
}

/** The only raster abstraction callers see (R1.4 swaps the implementation). */
export interface RasterSource {
  /** Diagnostic only; callers must not branch on it (ADR-002). */
  readonly kind: 'single-image' | 'tiled';
  load(map: RasterMapRef, basePath: string): Promise<LoadedRaster>;
}
