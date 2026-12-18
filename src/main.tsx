import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { closeEvent } from '@tauri-apps/api/window';
import { createTauriStorageClient } from './storage/TauriStorageClient.js';
import { createFullImageRasterSource } from './viewport/fullImageRasterSource.js';
import { App } from './ui/App.js';
import { useAppStore } from './store/index.js';

/** One storage client for the app session; it performs no work until called. */
const storage = createTauriStorageClient();

/**
 * The Viewport Seam's raster source, wired here so no UI component knows how image
 * bytes are read (Architecture Doc §5.3). Reads stay inside the Campaign folder.
 */
const rasterSource = createFullImageRasterSource({
  readAsset: storage.readAsset.bind(storage),
});

/**
 * The Viewport Seam's raster source, wired here so no UI component knows how image
 * bytes are read (Architecture Doc §5.3). Reads stay inside the Campaign folder.
 */
const closeWindow = (): void => {
  getCurrentWindow()
    .close()
    .catch((error: unknown) => {
      console.error('PlotPin could not close the window', error);
    });
};

/**
 * Quit saves what is still pending, then closes. If the save fails the window stays
 * open, so no edit is lost to a close. A recovery surface has nothing pending and
 * closes at once.
 */
const quit = (): void => {
  void useAppStore
    .getState()
    .flushAutosave()
    .then((clean: boolean) => {
      if (clean) closeWindow();
      else console.error('PlotPin kept the window open: the last save did not reach disk.');
    });
};

/**
 * Listen for native window close events (X button) and trigger a graceful quit.
 * This ensures the autosave flush and window close guard are wired.
 */
closeEvent.listen((event) => {
  event.preventDefault();
  quit();
});

const rootElement = document.getElementById('root');

if (rootElement === null) {
  throw new Error('PlotPin could not start: #root is missing from index.html.');
}

createRoot(rootElement).render(
  <StrictMode>
    <App storage={storage} rasterSource={rasterSource} onQuit={quit} />
  </StrictMode>,
);