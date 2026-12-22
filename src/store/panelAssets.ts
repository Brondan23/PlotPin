/**
 * Panel asset port (pp-00021).
 *
 * The UI never imports `storage/` and never sees a filesystem path. This port
 * turns a Campaign-relative `assets/` path into a data URL via the Storage Seam
 * (`readAsset`, contained and media-type-proven in Rust) and hands picked image
 * bytes to Rust's `attachAsset` for the atomic copy into `assets/`.
 */
import { isPanelAssetPath } from '../domain/panelAssetPath.js';
import type { StorageClient } from '../storage/StorageClient.js';

export interface PanelImageFile {
  readonly fileName: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

export interface PanelAssetPort {
  /** Resolve one allowed panel image to a data URL; `null` when unavailable. */
  readPanelAsset(path: string): Promise<string | null>;
  /** Copy a picked image into `assets/` through Rust; resolves to its relative path. */
  attachPanelAsset(file: PanelImageFile): Promise<string>;
}

export interface PanelAssetPortOptions {
  readonly storage: StorageClient;
  /** Folder of the hydrated Campaign, or `null` before a load. */
  readonly getDir: () => string | null;
}

export function createPanelAssetPort(options: PanelAssetPortOptions): PanelAssetPort {
  const { storage, getDir } = options;

  return {
    async readPanelAsset(path) {
      const dir = getDir();
      if (dir === null || !isPanelAssetPath(path)) return null;
      try {
        const asset = await storage.readAsset(dir, path);
        return `data:${asset.mediaType};base64,${encodeBase64(asset.bytes)}`;
      } catch {
        // A missing or rejected asset renders as unavailable in the preview; it
        // must never crash the editor or expose the underlying path error.
        return null;
      }
    },

    async attachPanelAsset(file) {
      const dir = getDir();
      if (dir === null) {
        throw new Error('Open a Campaign before attaching panel images.');
      }
      const receipt = await storage.attachAsset(dir, file.fileName, encodeBase64(file.bytes));
      return receipt.path;
    },
  };
}

/** Base64 for the IPC envelope, chunked so large images do not blow the call stack. */
function encodeBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}
