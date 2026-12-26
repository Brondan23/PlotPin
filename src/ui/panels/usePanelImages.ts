import { useEffect, useState } from 'react';
import type { PanelAssetPort } from '../../store/index.js';

/**
 * Resolve every declared panel asset path through the storage seam.
 * Shared by the read-only note view and the editor preview so images resolve
 * identically in both.
 */
export function usePanelImages(
  assetPort: PanelAssetPort,
  assetPaths: readonly string[],
): ReadonlyMap<string, string> {
  const pathsKey = assetPaths.join('\u0000');
  const [images, setImages] = useState<ReadonlyMap<string, string>>(() => new Map());

  useEffect(() => {
    let cancelled = false;
    const paths = pathsKey.length === 0 ? [] : pathsKey.split('\u0000');

    const load = async (): Promise<void> => {
      const entries = await Promise.all(
        paths.map(async (path) => [path, await assetPort.readPanelAsset(path)] as const),
      );
      if (cancelled) return;
      const next = new Map<string, string>();
      for (const [path, source] of entries) {
        if (source !== null) next.set(path, source);
      }
      setImages(next);
    };

    if (paths.length === 0) {
      setImages(new Map());
      return () => {
        cancelled = true;
      };
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [assetPort, pathsKey]);

  return images;
}
