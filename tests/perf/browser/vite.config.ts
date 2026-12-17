import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/**
 * Production build of the F2 viewport bench page (pp-00049). The driver supplies
 * the output directory; the bundle is the same React and Leaflet code the app ships,
 * minified, so the numbers describe the artifact and not a development build.
 */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  logLevel: 'warn',
});
