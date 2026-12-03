import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Frontend build for the Tauri WebView.
 *
 * Tauri owns the native window and loads this dev server during `tauri dev`;
 * the Vite port is fixed so `src-tauri/tauri.conf.json` can address it.
 * No browser production target: Stage 1 ships inside Tauri.
 */
export default defineConfig({
  // React stays out of the map's frame path (Architecture Doc §5.5); this
  // plugin only handles JSX and fast refresh for authoring surfaces.
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
  },
  clearScreen: false,
  build: {
    outDir: 'dist',
  },
});
