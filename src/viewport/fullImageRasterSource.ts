/**
 * v1 full-image raster source (ADR-002).
 *
 * One read, one object URL, one `L.ImageOverlay`. The bounds come from the Map's
 * declared pixel dimensions, so the seam never decodes image bytes to learn the
 * coordinate space — that keeps `CRS.Simple` and `CoordMapper` authoritative (T2).
 *
 * The tiled source (R1.4, pp-00032) replaces this file through the same
 * `RasterSource` signature; no caller changes.
 */
import { imageOverlay, type ImageOverlay } from 'leaflet';
import type {
  LoadedRaster,
  RasterAsset,
  RasterMapRef,
  RasterSource,
  ReadAsset,
} from './RasterSource.js';

/** Creates and revokes the URL the layer points at. Injectable for tests. */
export interface RasterUrlFactory {
  create(asset: RasterAsset): string;
  release(url: string): void;
}

export interface FullImageRasterSourceOptions {
  /** Contained asset read supplied by composition (Storage Seam). */
  readonly readAsset: ReadAsset;
  /** Defaults to `URL.createObjectURL` over a typed `Blob`. */
  readonly urls?: RasterUrlFactory;
}

/** Object URLs are local WebView memory: no network, no Tauri asset protocol. */
const browserObjectUrls: RasterUrlFactory = {
  create(asset) {
    return URL.createObjectURL(new Blob([asset.bytes], { type: asset.mediaType }));
  },
  release(url) {
    URL.revokeObjectURL(url);
  },
};

export function createFullImageRasterSource(
  options: FullImageRasterSourceOptions,
): RasterSource {
  const urls = options.urls ?? browserObjectUrls;

  return {
    kind: 'single-image',

    async load(map: RasterMapRef, basePath: string): Promise<LoadedRaster> {
      const asset = await options.readAsset(basePath, map.imagePath);
      const url = urls.create(asset);
      let released = false;

      return {
        width: map.imageWidth,
        height: map.imageHeight,

        toTileLayer(): ImageOverlay {
          return imageOverlay(url, [
            [0, 0],
            [map.imageHeight, map.imageWidth],
          ]);
        },

        release(): void {
          if (released) return;
          released = true;
          urls.release(url);
        },
      };
    },
  };
}
