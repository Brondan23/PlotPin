/**
 * Shared deterministic builder for the advisory profile fixtures (F3/F4).
 *
 * F3 (mid-size campaign) and F4 (extreme single-image) differ only in their
 * explicit `ProfileFixtureSpec`: map dimensions/count, entity counts and
 * visibility ratio. The builder is schema-valid and integrity-clean by
 * construction, using only the seeded shared helpers — never wall clock or
 * `Math.random()`.
 */
import type {
  CampaignDoc,
  CampaignMap,
  JournalLink,
  Marker,
  MarkerCategory,
  Panel,
  PartyPosition,
  Route,
} from '../../src/domain/campaign.js';
import {
  mulberry32,
  must,
  nextUuid,
  pick,
  serializeDoc,
  STAGE0_BASE_TIME_MS,
  timestampAt,
} from './shared.js';

export interface ProfileMapSpec {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly imagePath: string;
}

export interface ProfileFixtureSpec {
  readonly fixtureId: string;
  readonly campaignName: string;
  readonly maps: readonly ProfileMapSpec[];
  readonly markerCount: number;
  readonly panelCount: number;
  readonly journalLinkCount: number;
  readonly routeCount: number;
  /** Share of Pins/routes with `playerVisible: true` (after two fixed cases). */
  readonly playerVisibleRatio: number;
}

const CATEGORIES: readonly MarkerCategory[] = ['location', 'npc', 'quest', 'note'];
const LINK_LABELS = ['foreshadows', 'leads to', 'mentions', 'allied with', 'rival of'] as const;
const ROUTE_POINT_COUNT = 6;
const LINK_RETRY_LIMIT_MULTIPLIER = 10;

function timestamp(index: number): string {
  return timestampAt(STAGE0_BASE_TIME_MS, index);
}

/** Mixed visibility, guaranteed: first item visible, second hidden. */
function mixedVisibility(index: number, visibilityRoll: number, ratio: number): boolean {
  if (index === 0) return true;
  if (index === 1) return false;
  return visibilityRoll < ratio;
}

function validateProfileSpec(spec: ProfileFixtureSpec): void {
  if (spec.maps.length < 1) throw new Error(`${spec.fixtureId}: at least one Map is required`);
  if (spec.panelCount < 1) throw new Error(`${spec.fixtureId}: at least one panel is required`);
  if (spec.markerCount < 2) throw new Error(`${spec.fixtureId}: at least two Pins are required`);
  if (spec.journalLinkCount < 0 || spec.routeCount < 0) {
    throw new Error(`${spec.fixtureId}: counts must be non-negative`);
  }
}

function createMaps(spec: ProfileFixtureSpec, rand: () => number): CampaignMap[] {
  return spec.maps.map((mapSpec) => ({
    id: nextUuid(rand),
    name: mapSpec.name,
    imagePath: mapSpec.imagePath,
    imageWidth: mapSpec.width,
    imageHeight: mapSpec.height,
    initialView: { x: mapSpec.width / 2, y: mapSpec.height / 2, zoom: 0.5 },
  }));
}

function createPanels(spec: ProfileFixtureSpec, seed: number, rand: () => number): Panel[] {
  return Array.from({ length: spec.panelCount }, (_, i) => ({
    id: nextUuid(rand),
    title: `Panel ${String(i + 1)}`,
    bodyMarkdown: `Deterministic ${spec.fixtureId} panel body ${String(i + 1)}. Seed ${String(seed)}.`,
    assetPaths: [],
    createdAt: timestamp(i),
    updatedAt: timestamp(i),
  }));
}

function panelIdsFor(index: number, panels: readonly Panel[]): string[] {
  const first = must(panels[index % panels.length], 'panel').id;
  if (index % 3 !== 0 || panels.length === 1) return [first];
  const second = must(panels[(index * 7 + 13) % panels.length], 'panel').id;
  return second === first ? [first] : [first, second];
}

function createMarkers(
  spec: ProfileFixtureSpec,
  maps: readonly CampaignMap[],
  panels: readonly Panel[],
  rand: () => number,
): Marker[] {
  return Array.from({ length: spec.markerCount }, (_, i) => {
    const map = must(maps[i % maps.length], 'marker map');
    const visibilityRoll = rand();
    return {
      id: nextUuid(rand),
      mapId: map.id,
      name: `${spec.fixtureId} Pin ${String(i + 1)}`,
      category: pick(rand, CATEGORIES),
      geometry: {
        type: 'point',
        x: Math.floor(rand() * map.imageWidth),
        y: Math.floor(rand() * map.imageHeight),
      },
      playerVisible: mixedVisibility(
        i,
        visibilityRoll,
        spec.playerVisibleRatio,
      ),
      visitedAt: rand() < 0.25 ? timestamp(10_000 + i) : null,
      panelIds: panelIdsFor(i, panels),
      journalEntryIds: [],
      createdAt: timestamp(20_000 + i),
      updatedAt: timestamp(20_000 + i),
    };
  });
}

function createJournalLinks(
  spec: ProfileFixtureSpec,
  markers: readonly Marker[],
  rand: () => number,
): JournalLink[] {
  const journalLinks: JournalLink[] = [];
  const seenPairs = new Set<string>();
  const maxPairs = spec.markerCount * (spec.markerCount - 1);
  const attemptLimit = maxPairs * LINK_RETRY_LIMIT_MULTIPLIER;
  for (
    let attempt = 0;
    journalLinks.length < spec.journalLinkCount && attempt < attemptLimit;
    attempt += 1
  ) {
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
  if (journalLinks.length !== spec.journalLinkCount) {
    throw new Error(
      `${spec.fixtureId}: generated ${String(journalLinks.length)} / ${String(spec.journalLinkCount)} Event Links after ${String(attemptLimit)} attempts`,
    );
  }
  return journalLinks;
}

function createRoutes(
  spec: ProfileFixtureSpec,
  maps: readonly CampaignMap[],
  rand: () => number,
): Route[] {
  return Array.from({ length: spec.routeCount }, (_, r) => {
    const map = must(maps[r % maps.length], 'route map');
    const visibilityRoll = rand();
    return {
      id: nextUuid(rand),
      mapId: map.id,
      name: `Route ${String(r + 1)}`,
      points: Array.from({ length: ROUTE_POINT_COUNT }, () => ({
        x: Math.floor(rand() * map.imageWidth),
        y: Math.floor(rand() * map.imageHeight),
      })),
      playerVisible: mixedVisibility(
        r,
        visibilityRoll,
        spec.playerVisibleRatio,
      ),
      createdAt: timestamp(30_000 + r),
      updatedAt: timestamp(30_000 + r),
    };
  });
}

function createPartyPosition(
  maps: readonly CampaignMap[],
  markers: readonly Marker[],
): PartyPosition {
  const partyMarker = must(markers[0], 'party marker');
  const partyMap = must(
    maps.find((map) => map.id === partyMarker.mapId),
    'party map',
  );
  return {
    mapId: partyMap.id,
    x: partyMarker.geometry.x,
    y: partyMarker.geometry.y,
    history: [
      {
        mapId: partyMap.id,
        x: partyMarker.geometry.x,
        y: partyMarker.geometry.y,
        at: timestamp(40_000),
      },
    ],
  };
}

export function generateProfileFixture(spec: ProfileFixtureSpec, seed: number): CampaignDoc {
  validateProfileSpec(spec);
  const rand = mulberry32(seed);

  const metaId = nextUuid(rand);
  const maps = createMaps(spec, rand);
  const panels = createPanels(spec, seed, rand);
  const markers = createMarkers(spec, maps, panels, rand);
  const journalLinks = createJournalLinks(spec, markers, rand);
  const routes = createRoutes(spec, maps, rand);

  return {
    schemaVersion: 1,
    meta: {
      id: metaId,
      name: spec.campaignName,
      createdAt: timestamp(0),
      updatedAt: timestamp(1),
      appVersion: '0.1.0',
    },
    maps,
    markers,
    panels,
    journalLinks,
    routes,
    partyPosition: createPartyPosition(maps, markers),
  };
}

export function serializeProfileFixture(doc: CampaignDoc): string {
  return serializeDoc(doc);
}
