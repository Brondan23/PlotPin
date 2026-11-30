/**
 * Deterministic F1 fixture generator (Tech Spec v1.1 §8, issue pp-00004).
 *
 * F1 is the referential-stress fixture. It is SCHEMA-VALID but
 * INTEGRITY-INVALID by construction:
 *
 *   - orphan Pin -> panel reference (planted)
 *   - orphan Pin -> Map reference (planted)
 *   - orphan Event Link endpoint (planted)
 *   - unknown top-level and per-Pin fields (must be preserved, not rejected)
 *   - Pins/routes WITHOUT a `playerVisible` field (S7: absent reads as false)
 *
 * `f1.test.ts` asserts the schema accepts it and the integrity binding
 * flags exactly the planted orphans (S3: reported, never silently dropped).
 *
 * Usage:
 *   npm run fixture:f1 [-- <output-path> <seed>]
 * Default output: tests/fixtures/F1.campaign.json
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CampaignDoc, JournalLink, Marker, MarkerCategory, Panel, Route } from '../../src/domain/campaign.js';
import { mulberry32, must, nextUuid, STAGE0_BASE_TIME_MS, serializeDoc, timestampAt } from './seeded.js';

export const F1_DEFAULT_SEED = 11;

export const F1_SPEC = {
  mapWidth: 512,
  mapHeight: 384,
  markerCount: 6,
  panelCount: 3,
  journalLinkCount: 3,
  routeCount: 2,
} as const;

/** What `f1.test.ts` must observe — the fixture's contract, in one place. */
export const F1_PLANTED = {
  /** Expected `checkReferentialIntegrity` issue counts, by rule. */
  integrity: {
    'integrity:orphan-marker-panel': 1,
    'integrity:orphan-marker-map': 1,
    'integrity:orphan-link-endpoint': 1,
  },
  /** Pins carrying no `playerVisible` field (S7: absent reads as false). */
  markersWithoutPlayerVisible: 2,
  /** Routes carrying no `playerVisible` field (S7: absent reads as false). */
  routesWithoutPlayerVisible: 1,
  /** Unknown fields that must survive validation untouched (S1 forward compat). */
  unknownTopLevelFields: ['x-fixture-note'],
  unknownMarkerFields: ['x-legacy-status'],
} as const;

/**
 * Spreads preserved-unknown fields into an object without excess-property
 * friction — mirrors the S1 rule: unknown fields are accepted and preserved
 * on rewrite, never rejected, never laundered.
 */
function withExtras<T extends object>(base: T, extras: Record<string, unknown>): T {
  return { ...base, ...extras };
}

const CATEGORIES: readonly MarkerCategory[] = ['location', 'npc', 'quest', 'note'];

/** Deterministic ISO timestamp on the shared Stage 0 base. */
function timestamp(offsetSeconds: number): string {
  return timestampAt(STAGE0_BASE_TIME_MS, offsetSeconds);
}

export function generateF1(seed: number = F1_DEFAULT_SEED): CampaignDoc {
  const rand = mulberry32(seed);
  const spec = F1_SPEC;

  const mapId = nextUuid(rand);
  const metaId = nextUuid(rand);
  /** v4-shaped ids that reference nothing — planted orphans. */
  const ghostPanelId = nextUuid(rand);
  const ghostMapId = nextUuid(rand);
  const ghostLinkId = nextUuid(rand);

  const panels: Panel[] = Array.from({ length: spec.panelCount }, (_, i) => ({
    id: nextUuid(rand),
    title: `Panel ${String(i + 1)}`,
    bodyMarkdown: `F1 stress panel body ${String(i + 1)}. Seed ${String(seed)}.`,
    assetPaths: [],
    createdAt: timestamp(i),
    updatedAt: timestamp(i),
  }));
  const panelIds = panels.map((p) => p.id);

  const baseMarker = (i: number): Marker => ({
    id: nextUuid(rand),
    mapId,
    name: `Pin ${String(i + 1)}`,
    category: must(CATEGORIES[i % CATEGORIES.length], 'category'),
    geometry: {
      type: 'point',
      x: Math.floor(rand() * spec.mapWidth),
      y: Math.floor(rand() * spec.mapHeight),
    },
    playerVisible: i % 2 === 0,
    visitedAt: null,
    panelIds: [must(panelIds[i % panelIds.length], 'panel')],
    journalEntryIds: [],
    createdAt: timestamp(100 + i),
    updatedAt: timestamp(100 + i),
  });

  const markers: Marker[] = [
    baseMarker(0), // fully valid, playerVisible: true
    baseMarker(1), // fully valid, playerVisible: false
    // Orphan Pin -> panel reference (planted).
    withExtras(baseMarker(2), { panelIds: [ghostPanelId] }),
    // S7: NO playerVisible field (absent reads as false) + preserved unknown field.
    withExtras(
      {
        id: nextUuid(rand),
        mapId,
        name: 'Pin 4 (legacy)',
        category: 'note',
        geometry: {
          type: 'point',
          x: Math.floor(rand() * spec.mapWidth),
          y: Math.floor(rand() * spec.mapHeight),
        },
        // playerVisible deliberately absent (S7 fail-safe).
        visitedAt: null,
        panelIds: [must(panelIds[3 % panelIds.length], 'panel')],
        journalEntryIds: [],
        createdAt: timestamp(103),
        updatedAt: timestamp(103),
      },
      { 'x-legacy-status': 'active' },
    ),
    // Orphan Pin -> Map reference (planted).
    withExtras(baseMarker(4), { mapId: ghostMapId }),
    // S7: NO playerVisible field (absent reads as false).
    {
      id: nextUuid(rand),
      mapId,
      name: 'Pin 6 (draft)',
      category: 'quest',
      geometry: {
        type: 'point',
        x: Math.floor(rand() * spec.mapWidth),
        y: Math.floor(rand() * spec.mapHeight),
      },
      // playerVisible deliberately absent (S7 fail-safe).
      visitedAt: null,
      panelIds: [must(panelIds[5 % panelIds.length], 'panel')],
      journalEntryIds: [],
      createdAt: timestamp(105),
      updatedAt: timestamp(105),
    },
  ];
  if (markers.length !== spec.markerCount) throw new Error('F1: marker count drift');

  const journalLinks: JournalLink[] = [
    {
      id: nextUuid(rand),
      fromId: must(markers[0], 'marker').id,
      toId: must(markers[1], 'marker').id,
      label: 'foreshadows',
    },
    // Orphan Event Link endpoint (planted).
    {
      id: nextUuid(rand),
      fromId: must(markers[1], 'marker').id,
      toId: ghostLinkId,
      label: 'leads to',
    },
    {
      id: nextUuid(rand),
      fromId: must(markers[2], 'marker').id,
      toId: must(markers[4], 'marker').id,
      label: 'mentions',
    },
  ];
  if (journalLinks.length !== spec.journalLinkCount) throw new Error('F1: link count drift');

  const routes: Route[] = [
    {
      id: nextUuid(rand),
      mapId,
      name: 'Route 1',
      points: [
        { x: 10, y: 10 },
        { x: 200, y: 100 },
        { x: 400, y: 300 },
      ],
      playerVisible: true,
      createdAt: timestamp(200),
      updatedAt: timestamp(200),
    },
    // S7: NO playerVisible field (absent reads as false).
    {
      id: nextUuid(rand),
      mapId,
      name: 'Route 2 (draft)',
      points: [
        { x: 400, y: 300 },
        { x: 10, y: 10 },
      ],
      // playerVisible deliberately absent (S7 fail-safe).
      createdAt: timestamp(201),
      updatedAt: timestamp(201),
    },
  ];
  if (routes.length !== spec.routeCount) throw new Error('F1: route count drift');

  const baseDoc: CampaignDoc = {
    schemaVersion: 1,
    meta: {
      id: metaId,
      name: 'F1 referential-stress fixture',
      createdAt: timestamp(0),
      updatedAt: timestamp(1),
      appVersion: '0.1.0',
    },
    maps: [
      {
        id: mapId,
        name: 'F1 Stress Map',
        imagePath: 'maps/f1-stress/image.png',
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
      x: 256,
      y: 192,
      history: [{ mapId, x: 256, y: 192, at: timestamp(300) }],
    },
  };

  // Preserved-unknown top-level field (S1: accepted, never rejected).
  return withExtras(baseDoc, { 'x-fixture-note': 'referential stress fixture; unknown fields are preserved' });
}

export function serializeF1(doc: CampaignDoc): string {
  return serializeDoc(doc);
}

function main(): void {
  const [outputArg, seedArg] = process.argv.slice(2);
  const seed = seedArg === undefined ? F1_DEFAULT_SEED : Number.parseInt(seedArg, 10);
  if (!Number.isInteger(seed)) throw new Error(`seed must be an integer, got: ${seedArg ?? ''}`);
  const here = dirname(fileURLToPath(import.meta.url));
  const outputPath = resolve(outputArg ?? `${here}/F1.campaign.json`);
  writeFileSync(outputPath, serializeF1(generateF1(seed)), 'utf8');
  console.log(`F1 seed=${String(seed)} -> ${outputPath}`);
}

const invokedAsScript =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedAsScript) main();
