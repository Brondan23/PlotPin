/**
 * pp-00006 disposable spike build helper.
 *
 * Copies the Leaflet 1.9.4 runtime from the neighbouring G4 spike
 * (whose npm install / build already vendors it) into this spike's
 * gitignored vendor/ directory. No network access, no production code.
 */
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const g4Spike = resolve(here, '../leaflet-prototype');

export function ensureVendor() {
  const vendor = resolve(here, 'vendor');
  const vendored = resolve(g4Spike, 'vendor');
  const leafletDist = resolve(g4Spike, 'node_modules/leaflet/dist');
  const source = existsSync(resolve(vendored, 'leaflet.js')) ? vendored : leafletDist;

  if (!existsSync(resolve(source, 'leaflet.js'))) {
    throw new Error(
      'Leaflet not found. Run `npm install && npm run build` inside spike/leaflet-prototype first.',
    );
  }

  mkdirSync(vendor, { recursive: true });
  cpSync(resolve(source, 'leaflet.js'), resolve(vendor, 'leaflet.js'));
  cpSync(resolve(source, 'leaflet.css'), resolve(vendor, 'leaflet.css'));
  if (existsSync(resolve(source, 'images'))) {
    cpSync(resolve(source, 'images'), resolve(vendor, 'images'), { recursive: true });
  }
  console.log(`vendor/leaflet.{js,css} copied from ${source}`);
}

const invokedAsScript =
  process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedAsScript) {
  ensureVendor();
}
