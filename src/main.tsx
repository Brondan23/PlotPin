import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createTauriStorageClient } from './storage/TauriStorageClient.js';
import { App } from './ui/App.js';

/** One storage client for the app session; it performs no work until called. */
const storage = createTauriStorageClient();

const rootElement = document.getElementById('root');

if (rootElement === null) {
  throw new Error('PlotPin could not start: #root is missing from index.html.');
}

createRoot(rootElement).render(
  <StrictMode>
    <App storage={storage} />
  </StrictMode>,
);
