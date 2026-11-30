/**
 * Deterministic F2 fixture generator (Tech Spec v1.1 §8, issue pp-00001).
 *
 * F2 is the G4 perf gate: 8000x6000 px map, 500+ markers, 300+ panels,
 * dense event links, mixed `playerVisible`, 3 routes.
 *
 * Determinism: a seeded PRNG (mulberry32) drives every choice, UUIDs are
 * derived from the PRNG stream (v4 layout, bits forced), and timestamps are
 * a fixed base + index offset — never `Date.now()` / `Math.random()`.
 * Same seed => byte-identical serialized output.
 *
 * Usage (no network, no extra deps beyond the dev toolchain):
 *   npm run fixture:f2 [-- <output-path> <seed>]
 * Default output: tests/fixtures/F2.campaign.json
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  CampaignDoc,
  JournalLink,
  Marker,
  MarkerCategory,
  Panel,
  Route,
} from '../../src/domain/campaign.js';

export const F2_FIXTURE_ID = 'F2';
export const F2_DEFAULT_SEED = 42;

export const F2_SPEC = {
  mapWidth: 8000,
  mapHeight: 6000,
  markerCount: 550,
  panelCount: 320,
  journalLinkCount: 900,
  routeCount: 3,
  /** Share of markers/routes with playerVisible === true (mixed visibility). */
  playerVisibleRatio: 0.4,
} as const;

/** Fixed base instant; every timestamp is base + index seconds. */
const BASE_TIME_MS = Date.parse('2026-12-01T00:00:00.000Z');

/** mulberry32 — small, seedable PRNG; identical across runs/platforms. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Index access that fails loudly instead of a non-null assertion. */
function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`generateF2: missing ${what}`);
  return value;
}

/** Deterministic UUIDv4-shaped id from the PRNG stream. */
function nextUuid(rand: () => number): string {
  const bytes = Array.from({ length: 16 }, () => Math.floor(rand() * 256));
  bytes[6] = (must(bytes[6], 'uuid byte 6') & 0x0f) | 0x40; // version 4
  bytes[8] = (must(bytes[8], 'uuid byte 8') & 0x3f) | 0x80; // variant RFC 4122
  const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const CATEGORIES: readonly MarkerCategory[] = ['location', 'npc', 'quest', 'note'];
const LINK_LABELS = ['foreshadows', 'leads to', 'mentions', 'allied with', 'rival of'] as const;

function timestamp(index: number): string {
  return new Date(BASE_TIME_MS + index * 1000).toISOString();
}

function pick<T>(rand: () => number, values: readonly T[]): T {
  return must(values[Math.floor(rand() * values.length)], 'pick value');
}

export function generateF2(seed: number = F2_DEFAULT_SEED): CampaignDoc {
  const rand = mulberry32(seed);
  const spec = F2_SPEC;

  const mapId = nextUuid(rand);
  const metaId = nextUuid(rand);

  const panels: Panel[] = Array.from({ length: spec.panelCount }, (_, i) => ({
    id: nextUuid(rand),
    title: `Panel ${String(i + 1)}`,
    bodyMarkdown: `Deterministic F2 panel body ${String(i + 1)}. Seed ${String(seed)}.`,
    assetPaths: [],
    createdAt: timestamp(i),
    updatedAt: timestamp(i),
  }));

  const markers: Marker[] = Array.from({ length: spec.markerCount }, (_, i) => {
    // Each marker links to 1-2 panels (referential integrity by construction).
    const panelIds = [must(panels[i % panels.length], 'panel').id];
    if (i % 2 === 0) panelIds.push(must(panels[(i * 7 + 13) % panels.length], 'panel').id);
    return {
      id: nextUuid(rand),
      mapId,
      name: `Pin ${String(i + 1)}`,
      category: pick(rand, CATEGORIES),
      geometry: {
        type: 'point',
        x: Math.floor(rand() * spec.mapWidth),
        y: Math.floor(rand() * spec.mapHeight),
      },
      playerVisible: rand() < spec.playerVisibleRatio,
      visitedAt: rand() < 0.25 ? timestamp(10_000 + i) : null,
      panelIds: [...new Set(panelIds)],
      journalEntryIds: [],
      createdAt: timestamp(20_000 + i),
      updatedAt: timestamp(20_000 + i),
    };
  });

  // Dense event links: PRNG endpoints (deterministic for a given seed).
  // Endpoints always exist and never self-link; duplicates are skipped.
  // (A fixed stride pair would cycle after `markerCount` pairs and could
  // never reach the dense target — hence drawn endpoints.)
  const journalLinks: JournalLink[] = [];
  const seenPairs = new Set<string>();
  for (let i = 0; journalLinks.length < spec.journalLinkCount; i++) {
    const from = must(markers[Math.floor(rand() * markers.length)], 'marker');
    const to = must(markers[Math.floor(rand() * markers.length)], 'marker');
    if (from.id === to.id) continue;
    const key = `${from.id}->${to.id}`;
    if (seenPairs.has(key)) continue;
    seenPairs.add(key);
    journalLinks.push({
      id: nextUuid(rand),
      fromId: from.id,
      toId: to.id,
      label: pick(rand, LINK_LABELS),
    });
  }

  const routes: Route[] = Array.from({ length: spec.routeCount }, (_, r) => ({
    id: nextUuid(rand),
    mapId,
    name: `Route ${String(r + 1)}`,
    points: Array.from({ length: 8 }, () => ({
      x: Math.floor(rand() * spec.mapWidth),
      y: Math.floor(rand() * spec.mapHeight),
    })),
    // Mixed visibility, guaranteed: first route visible, second hidden.
    playerVisible: r === 0 ? true : r === 1 ? false : rand() < 0.5,
    createdAt: timestamp(30_000 + r),
    updatedAt: timestamp(30_000 + r),
  }));

  const partyMarker = must(markers[0], 'party marker');
  return {
    schemaVersion: 1,
    meta: {
      id: metaId,
      name: 'F2 perf fixture',
      createdAt: timestamp(0),
      updatedAt: timestamp(1),
      appVersion: '0.1.0',
    },
    maps: [
      {
        id: mapId,
        name: 'F2 Overview',
        imagePath: 'maps/f2-overview/image.png',
        imageWidth: spec.mapWidth,
        imageHeight: spec.mapHeight,
        initialView: { x: spec.mapWidth / 2, y: spec.mapHeight / 2, zoom: 0.5 },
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
      history: [
        { mapId, x: partyMarker.geometry.x, y: partyMarker.geometry.y, at: timestamp(40_000) },
      ],
    },
  };
}

/** Stable serialization: fixed key order comes from construction order. */
export function serializeF2(doc: CampaignDoc): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export function hashF2(serialized: string): string {
  return createHash('sha256').update(serialized).digest('hex');
}

/** Fixture id for reports: encodes spec + seed + content hash (truncated). */
export function fixtureIdFor(seed: number, serialized: string): string {
  return `${F2_FIXTURE_ID}-seed${String(seed)}-${hashF2(serialized).slice(0, 12)}`;
}

function main(): void {
  const [outputArg, seedArg] = process.argv.slice(2);
  const seed = seedArg === undefined ? F2_DEFAULT_SEED : Number.parseInt(seedArg, 10);
  if (!Number.isInteger(seed)) throw new Error(`seed must be an integer, got: ${seedArg ?? ''}`);
  const here = dirname(fileURLToPath(import.meta.url));
  const outputPath = resolve(outputArg ?? `${here}/F2.campaign.json`);
  const serialized = serializeF2(generateF2(seed));
  writeFileSync(outputPath, serialized, 'utf8');
  const doc = generateF2(seed);
  console.log(
    `${fixtureIdFor(seed, serialized)} markers=${String(doc.markers.length)} panels=${String(doc.panels.length)} ` +
      `links=${String(doc.journalLinks.length)} routes=${String(doc.routes.length)} ` +
      `map=${String(F2_SPEC.mapWidth)}x${String(F2_SPEC.mapHeight)} sha256=${hashF2(serialized)} -> ${outputPath}`,
  );
}

const invokedAsScript =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedAsScript) main();
