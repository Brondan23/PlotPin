import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { createTauriStorageClient } from './storage/TauriStorageClient.js';
import { createFullImageRasterSource } from './viewport/fullImageRasterSource.js';
import { App } from './ui/App.js';

/** One storage client for the app session; it performs no work until called. */
const storage = createTauriStorageClient();

/**
 * The Viewport Seam's raster source, wired here so no UI component knows how image
 * bytes are read (Architecture Doc §5.3). Reads stay inside the Campaign folder.
 */
const rasterSource = createFullImageRasterSource({
  readAsset: (basePath, relativePath) => storage.readAsset(basePath, relativePath),
});

/** Quit is a window close: no save, no campaign load, nothing written. */
const quit = (): void => {
  void getCurrentWindow()
    .close()
    .catch((error: unknown) => {
      console.error('PlotPin could not close the window', error);
    });
};

const rootElement = document.getElementById('root');

if (rootElement === null) {
  throw new Error('PlotPin could not start: #root is missing from index.html.');
}

createRoot(rootElement).render(
  <StrictMode>
    <App storage={storage} rasterSource={rasterSource} onQuit={quit} />
  </StrictMode>,
);
