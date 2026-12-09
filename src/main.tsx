import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { createTauriStorageClient } from './storage/TauriStorageClient.js';
import { App } from './ui/App.js';

/** One storage client for the app session; it performs no work until called. */
const storage = createTauriStorageClient();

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
    <App storage={storage} onQuit={quit} />
  </StrictMode>,
);
