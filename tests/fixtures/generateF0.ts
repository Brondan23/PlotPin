/**
 * Deterministic F0 fixture generator (Tech Spec v1.1 §8, issue pp-00004).
 *
 * F0 is the smoke fixture: tiny map, 5 Pins, 3 panels, 2 Event Links,
 * 1 route, mixed `playerVisible`. Schema-valid and integrity-clean by
 * construction — validated against the frozen grammar in `f0.test.ts`.
 *
 * Usage:
 *   npm run fixture:f0 [-- <output-path> <seed>]
 * Default output: tests/fixtures/F0.campaign.json
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CampaignDoc, JournalLink, Marker, MarkerCategory, Panel, Route } from '../../src/domain/campaign.js';
import { mulberry32, must, nextUuid, pick, STAGE0_BASE_TIME_MS, serializeDoc, timestampAt } from './seeded.js';

export const F0_DEFAULT_SEED = 7;

export const F0_SPEC = {
  mapWidth: 512,
  mapHeight: 384,
  markerCount: 5,
  panelCount: 3,
  journalLinkCount: 2,
  routeCount: 1,
} as const;

const CATEGORIES: readonly MarkerCategory[] = ['location', 'npc', 'quest', 'note'];

/** Deterministic ISO timestamp on the shared Stage 0 base. */
function timestamp(offsetSeconds: number): string {
  return timestampAt(STAGE0_BASE_TIME_MS, offsetSeconds);
}

export function generateF0(seed: number = F0_DEFAULT_SEED): CampaignDoc {
  const rand = mulberry32(seed);
  const spec = F0_SPEC;

  const mapId = nextUuid(rand);
  const metaId = nextUuid(rand);

  const panels: Panel[] = Array.from({ length: spec.panelCount }, (_, i) => ({
    id: nextUuid(rand),
    title: `Panel ${String(i + 1)}`,
    bodyMarkdown: `F0 smoke panel body ${String(i + 1)}. Seed ${String(seed)}.`,
    assetPaths: [],
    createdAt: timestamp(i),
    updatedAt: timestamp(i),
  }));

  const markers: Marker[] = Array.from({ length: spec.markerCount }, (_, i) => ({
    id: nextUuid(rand),
    mapId,
    name: `Pin ${String(i + 1)}`,
    category: pick(rand, CATEGORIES),
    geometry: {
      type: 'point',
      x: Math.floor(rand() * spec.mapWidth),
      y: Math.floor(rand() * spec.mapHeight),
    },
    // Mixed visibility, guaranteed: first Pin visible, second hidden.
    playerVisible: i === 0 ? true : i === 1 ? false : rand() < 0.5,
    visitedAt: i === 0 ? timestamp(100 + i) : null,
    panelIds: [must(panels[i % panels.length], 'panel').id],
    journalEntryIds: [],
    createdAt: timestamp(200 + i),
    updatedAt: timestamp(200 + i),
  }));

  const journalLinks: JournalLink[] = Array.from({ length: spec.journalLinkCount }, (_, i) => ({
    id: nextUuid(rand),
    fromId: must(markers[i % markers.length], 'marker').id,
    toId: must(markers[(i + 2) % markers.length], 'marker').id,
    label: i === 0 ? 'foreshadows' : 'leads to',
  })).filter((link) => link.fromId !== link.toId);

  const routes: Route[] = Array.from({ length: spec.routeCount }, (_, r) => ({
    id: nextUuid(rand),
    mapId,
    name: `Route ${String(r + 1)}`,
    points: [
      { x: Math.floor(rand() * spec.mapWidth), y: Math.floor(rand() * spec.mapHeight) },
      { x: Math.floor(rand() * spec.mapWidth), y: Math.floor(rand() * spec.mapHeight) },
      { x: Math.floor(rand() * spec.mapWidth), y: Math.floor(rand() * spec.mapHeight) },
    ],
    playerVisible: true,
    createdAt: timestamp(300 + r),
    updatedAt: timestamp(300 + r),
  }));

  const partyMarker = must(markers[0], 'party marker');
  return {
    schemaVersion: 1,
    meta: {
      id: metaId,
      name: 'F0 smoke fixture',
      createdAt: timestamp(0),
      updatedAt: timestamp(1),
      appVersion: '0.1.0',
    },
    maps: [
      {
        id: mapId,
        name: 'F0 Smoke Map',
        imagePath: 'maps/f0-smoke/image.png',
        imageWidth: spec.mapWidth,
        imageHeight: spec.mapHeight,
        initialView: { x: spec.mapWidth / 2, y: spec.mapHeight / 2, zoom: 1 },
      },
    ],
    markers,
    panels,
    journalLinks,
    routes,
    partyPosition: {
      mapId,
      x: partyMarker.geometry.x,
      y: partyMarker.geometry.y,
      history: [{ mapId, x: partyMarker.geometry.x, y: partyMarker.geometry.y, at: timestamp(400) }],
    },
  };
}

export function serializeF0(doc: CampaignDoc): string {
  return serializeDoc(doc);
}

function main(): void {
  const [outputArg, seedArg] = process.argv.slice(2);
  const seed = seedArg === undefined ? F0_DEFAULT_SEED : Number.parseInt(seedArg, 10);
  if (!Number.isInteger(seed)) throw new Error(`seed must be an integer, got: ${seedArg ?? ''}`);
  const here = dirname(fileURLToPath(import.meta.url));
  const outputPath = resolve(outputArg ?? `${here}/F0.campaign.json`);
  writeFileSync(outputPath, serializeF0(generateF0(seed)), 'utf8');
  console.log(`F0 seed=${String(seed)} -> ${outputPath}`);
}

const invokedAsScript =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedAsScript) main();
