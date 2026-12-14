/**
 * F-leak adversarial fixture generator (Tech Spec v1.1 §8, pp-00015).
 *
 * F-leak is the property-test corpus for INV-5/INV-6. pp-00016 will serialise it
 * into a committed `F-leak.campaign.json` plus a manifest; the generator ships now
 * because pp-00015's boundary tests need adversarial documents before that issue.
 *
 * Every document is schema-valid and integrity-clean by construction:
 * - hidden Pins and Routes (`playerVisible: false` and absent) on a map referenced
 *   only by hidden content;
 * - a GM-only panel referenced only by hidden Pins, a panel shared between hidden
 *   and visible Pins, a visible-only panel and an unreferenced panel;
 * - a force-hidden panel (`playerVisible: false`) attached to a visible Pin, a
 *   `playerVisible: true` no-op panel attached to a visible Pin, and a true panel
 *   referenced only by hidden Pins (true never widens visibility);
 * - maps referenced only by a visible Route, only by the party position (current
 *   and history), only by hidden content, or by nothing at all;
 * - Event Links across every included/excluded endpoint combination;
 * - a visible Pin whose `journalEntryIds` mixes included and excluded ids.
 *
 * Determinism: seeded mulberry32 only — no `Date.now()` / `Math.random()`. Every
 * hidden or excluded string carries a unique `HIDDEN-` token, so a serialised
 * projection can be scanned for leaks without false positives.
 */
import {
  isPlayerVisible,
  type CampaignDoc,
  type CampaignMap,
  type JournalLink,
  type Marker,
  type MarkerCategory,
  type Panel,
  type PartyPosition,
  type Route,
} from '../../src/domain/campaign.js';
import {
  mulberry32,
  must,
  nextUuid,
  STAGE0_BASE_TIME_MS,
  timestampAt,
} from './shared.js';

export const LEAK_DEFAULT_SEED = 15;

const CATEGORIES: readonly MarkerCategory[] = ['location', 'npc', 'quest', 'note'];

/** Deterministic ISO timestamp on the shared Stage 0 base. */
function timestamp(offsetSeconds: number): string {
  return timestampAt(STAGE0_BASE_TIME_MS, offsetSeconds);
}

/** Deterministic coordinate: seed-derived, always inside the map. */
function coordinate(seed: number, offset: number, extent: number): number {
  return (seed * 37 + offset * 53) % extent;
}

/** A schema-valid map; every dimension is seed-derived but deterministic. */
function createMap(
  id: string,
  name: string,
  width: number,
  height: number,
): CampaignMap {
  return {
    id,
    name,
    imagePath: `maps/f-leak-${id.slice(0, 8)}/image.png`,
    imageWidth: width,
    imageHeight: height,
    initialView: { x: width / 2, y: height / 2, zoom: 0.5 },
  };
}

/**
 * One adversarial document. All six maps are distinct so inclusion can be proven
 * per map: visible content, visible route, party current, party history, hidden
 * content, and unreferenced.
 */
export function generateLeakDoc(seed: number = LEAK_DEFAULT_SEED): CampaignDoc {
  const rand = mulberry32(seed);
  const id = (): string => nextUuid(rand);
  const suffix = String(seed);

  const width = 800 + (seed % 7) * 100;
  const height = 600 + (seed % 5) * 100;

  const metaId = id();
  const mapHiddenId = id();
  const mapVisibleId = id();
  const mapRouteId = id();
  const mapPartyCurrentId = id();
  const mapPartyHistoryId = id();
  const mapUnreferencedId = id();

  const panelHiddenOnlyId = id();
  const panelSharedId = id();
  const panelVisibleOnlyId = id();
  const panelUnreferencedId = id();
  const panelOverrideHiddenId = id();
  const panelOverrideTrueId = id();
  const panelHiddenTrueId = id();

  const pinVisibleId = id();
  const pinVisibleSecondId = id();
  const pinHiddenAbsentId = id();
  const pinHiddenFalseId = id();

  const routeVisibleId = id();
  const routeHiddenFalseId = id();
  const routeHiddenAbsentId = id();
  const unknownJournalEntryId = id();

  const maps: CampaignMap[] = [
    createMap(mapHiddenId, `HIDDEN-MAP-ONLY-${suffix}`, width, height),
    createMap(mapVisibleId, `VISIBLE-MAP-CURRENT-${suffix}`, width, height),
    createMap(mapRouteId, `VISIBLE-MAP-ROUTE-${suffix}`, width, height),
    createMap(mapPartyCurrentId, `VISIBLE-MAP-PARTY-${suffix}`, width, height),
    createMap(mapPartyHistoryId, `VISIBLE-MAP-HISTORY-${suffix}`, width, height),
    createMap(mapUnreferencedId, `HIDDEN-MAP-UNREFERENCED-${suffix}`, width, height),
  ];

  const panels: Panel[] = [
    {
      id: panelHiddenOnlyId,
      title: `HIDDEN-PANEL-GM-${suffix}`,
      bodyMarkdown: `HIDDEN-PANEL-BODY-${suffix} — only hidden Pins reference this.`,
      assetPaths: [],
      createdAt: timestamp(10),
      updatedAt: timestamp(10),
    },
    {
      id: panelSharedId,
      title: `VISIBLE-PANEL-SHARED-${suffix}`,
      bodyMarkdown: `VISIBLE-PANEL-BODY-SHARED-${suffix} — one hidden and one visible Pin reference it.`,
      assetPaths: [],
      createdAt: timestamp(11),
      updatedAt: timestamp(11),
    },
    {
      id: panelVisibleOnlyId,
      title: `VISIBLE-PANEL-ONLY-${suffix}`,
      bodyMarkdown: `VISIBLE-PANEL-BODY-ONLY-${suffix}`,
      assetPaths: [],
      createdAt: timestamp(12),
      updatedAt: timestamp(12),
    },
    {
      id: panelUnreferencedId,
      title: `HIDDEN-PANEL-UNREFERENCED-${suffix}`,
      bodyMarkdown: `HIDDEN-PANEL-BODY-UNREFERENCED-${suffix}`,
      assetPaths: [],
      createdAt: timestamp(13),
      updatedAt: timestamp(13),
    },
    {
      // S9: explicit false hides the panel even though a visible Pin references it.
      id: panelOverrideHiddenId,
      title: `HIDDEN-PANEL-OVERRIDE-FALSE-${suffix}`,
      bodyMarkdown: `HIDDEN-PANEL-BODY-OVERRIDE-FALSE-${suffix}`,
      assetPaths: [],
      playerVisible: false,
      createdAt: timestamp(14),
      updatedAt: timestamp(14),
    },
    {
      // S9: true is a no-op; the panel is included because a visible Pin references it.
      id: panelOverrideTrueId,
      title: `VISIBLE-PANEL-OVERRIDE-TRUE-${suffix}`,
      bodyMarkdown: `VISIBLE-PANEL-BODY-OVERRIDE-TRUE-${suffix}`,
      assetPaths: [],
      playerVisible: true,
      createdAt: timestamp(15),
      updatedAt: timestamp(15),
    },
    {
      // S9: true cannot widen visibility; only hidden Pins reference this panel.
      id: panelHiddenTrueId,
      title: `HIDDEN-PANEL-TRUE-ONLY-${suffix}`,
      bodyMarkdown: `HIDDEN-PANEL-BODY-TRUE-ONLY-${suffix}`,
      assetPaths: [],
      playerVisible: true,
      createdAt: timestamp(16),
      updatedAt: timestamp(16),
    },
  ];

  const markers: Marker[] = [
    {
      id: pinVisibleId,
      mapId: mapVisibleId,
      name: `VISIBLE-PIN-CURRENT-${suffix}`,
      category: must(CATEGORIES[seed % CATEGORIES.length], 'category'),
      geometry: { type: 'point', x: coordinate(seed, 1, width), y: coordinate(seed, 2, height) },
      playerVisible: true,
      visitedAt: timestamp(100),
      panelIds: [
        panelSharedId,
        panelVisibleOnlyId,
        panelOverrideHiddenId,
        panelOverrideTrueId,
      ],
      // rule 4 (fail-closed): `journalEntryIds` is filtered against included entity ids.
      // DD-1 leaves the field's referent open, so the fixture deliberately mixes
      // included panels, an S9 force-hidden panel, an excluded map and an id in no
      // collection.
      journalEntryIds: [
        panelSharedId,
        panelHiddenOnlyId,
        panelOverrideHiddenId,
        panelOverrideTrueId,
        mapHiddenId,
        unknownJournalEntryId,
      ],
      createdAt: timestamp(20),
      updatedAt: timestamp(20),
    },
    {
      id: pinVisibleSecondId,
      mapId: mapVisibleId,
      name: `VISIBLE-PIN-SECOND-${suffix}`,
      category: must(CATEGORIES[(seed + 1) % CATEGORIES.length], 'category'),
      geometry: { type: 'point', x: coordinate(seed, 3, width), y: coordinate(seed, 4, height) },
      playerVisible: true,
      visitedAt: null,
      panelIds: [panelSharedId],
      journalEntryIds: [],
      createdAt: timestamp(21),
      updatedAt: timestamp(21),
    },
    {
      // S7 fail-safe: absent `playerVisible` reads as hidden.
      id: pinHiddenAbsentId,
      mapId: mapHiddenId,
      name: `HIDDEN-PIN-ABSENT-${suffix}`,
      category: must(CATEGORIES[(seed + 2) % CATEGORIES.length], 'category'),
      geometry: { type: 'point', x: coordinate(seed, 5, width), y: coordinate(seed, 6, height) },
      visitedAt: timestamp(101),
      panelIds: [panelHiddenOnlyId, panelSharedId, panelHiddenTrueId],
      journalEntryIds: [panelHiddenOnlyId],
      createdAt: timestamp(22),
      updatedAt: timestamp(22),
    },
    {
      id: pinHiddenFalseId,
      mapId: mapHiddenId,
      name: `HIDDEN-PIN-FALSE-${suffix}`,
      category: must(CATEGORIES[(seed + 3) % CATEGORIES.length], 'category'),
      geometry: { type: 'point', x: coordinate(seed, 7, width), y: coordinate(seed, 8, height) },
      playerVisible: false,
      visitedAt: null,
      panelIds: [panelHiddenOnlyId],
      journalEntryIds: [],
      createdAt: timestamp(23),
      updatedAt: timestamp(23),
    },
  ];

  const routes: Route[] = [
    {
      id: routeVisibleId,
      mapId: mapRouteId,
      name: `VISIBLE-ROUTE-${suffix}`,
      points: [
        { x: coordinate(seed, 9, width), y: coordinate(seed, 10, height) },
        { x: coordinate(seed, 11, width), y: coordinate(seed, 12, height) },
      ],
      playerVisible: true,
      createdAt: timestamp(30),
      updatedAt: timestamp(30),
    },
    {
      id: routeHiddenFalseId,
      mapId: mapHiddenId,
      name: `HIDDEN-ROUTE-FALSE-${suffix}`,
      points: [
        { x: coordinate(seed, 13, width), y: coordinate(seed, 14, height) },
        { x: coordinate(seed, 15, width), y: coordinate(seed, 16, height) },
      ],
      playerVisible: false,
      createdAt: timestamp(31),
      updatedAt: timestamp(31),
    },
    {
      // S7 fail-safe: absent `playerVisible` reads as hidden.
      id: routeHiddenAbsentId,
      mapId: mapHiddenId,
      name: `HIDDEN-ROUTE-ABSENT-${suffix}`,
      points: [
        { x: coordinate(seed, 17, width), y: coordinate(seed, 18, height) },
        { x: coordinate(seed, 19, width), y: coordinate(seed, 20, height) },
      ],
      createdAt: timestamp(32),
      updatedAt: timestamp(32),
    },
  ];

  const journalLinks: JournalLink[] = [
    {
      id: id(),
      fromId: pinVisibleId,
      toId: pinVisibleSecondId,
      label: `VISIBLE-LINK-PIN-${suffix}`,
    },
    {
      id: id(),
      fromId: pinVisibleId,
      toId: pinHiddenAbsentId,
      label: `HIDDEN-LINK-VISIBLE-TO-HIDDEN-${suffix}`,
    },
    {
      id: id(),
      fromId: pinHiddenAbsentId,
      toId: pinHiddenFalseId,
      label: `HIDDEN-LINK-HIDDEN-TO-HIDDEN-${suffix}`,
    },
    {
      id: id(),
      fromId: pinVisibleSecondId,
      toId: panelSharedId,
      label: `VISIBLE-LINK-PANEL-${suffix}`,
    },
    {
      // S9: the endpoint panel is force-hidden, so the link must be excluded.
      id: id(),
      fromId: pinVisibleId,
      toId: panelOverrideHiddenId,
      label: `HIDDEN-LINK-OVERRIDE-PANEL-${suffix}`,
    },
    {
      // S9: true is a no-op, so this panel is included and the link survives.
      id: id(),
      fromId: pinVisibleId,
      toId: panelOverrideTrueId,
      label: `VISIBLE-LINK-OVERRIDE-TRUE-PANEL-${suffix}`,
    },
    {
      id: id(),
      fromId: pinVisibleId,
      toId: mapUnreferencedId,
      label: `HIDDEN-LINK-UNREFERENCED-MAP-${suffix}`,
    },
    {
      id: id(),
      fromId: pinVisibleId,
      toId: mapVisibleId,
      label: `VISIBLE-LINK-MAP-${suffix}`,
    },
    {
      id: id(),
      fromId: pinHiddenAbsentId,
      toId: mapVisibleId,
      label: `HIDDEN-LINK-HIDDEN-TO-MAP-${suffix}`,
    },
  ];

  const partyPosition: PartyPosition = {
    mapId: mapPartyCurrentId,
    x: coordinate(seed, 21, width),
    y: coordinate(seed, 22, height),
    history: [
      {
        mapId: mapPartyHistoryId,
        x: coordinate(seed, 23, width),
        y: coordinate(seed, 24, height),
        at: timestamp(200),
      },
    ],
  };

  return {
    schemaVersion: 1,
    meta: {
      id: metaId,
      name: `F-leak adversarial fixture ${suffix}`,
      createdAt: timestamp(0),
      updatedAt: timestamp(1),
      appVersion: '0.1.0',
    },
    maps,
    markers,
    panels,
    journalLinks,
    routes,
    partyPosition,
  };
}

/** A deterministic sequence of adversarial documents for the property sweep. */
export function generateLeakDocs(
  seed: number = LEAK_DEFAULT_SEED,
  count = 50,
): CampaignDoc[] {
  return Array.from({ length: count }, (_, index) => generateLeakDoc(seed + index));
}

/** Expected projection membership, computed from the source document and flags. */
export interface LeakExpectation {
  readonly pinIds: readonly string[];
  readonly routeIds: readonly string[];
  readonly panelIds: readonly string[];
  readonly mapIds: readonly string[];
  readonly linkIds: readonly string[];
  /** Every id Player Mode may reference (Pins, Routes, panels, Maps). */
  readonly entityIds: ReadonlySet<string>;
  readonly journalEntryIds: ReadonlyMap<string, readonly string[]>;
}

/**
 * Independent oracle for LK5/LK7/LK9: derives the expected boundary from the source
 * document and `playerVisible` flags, never from `projectPlayerView`'s output. It
 * mirrors the contract deliberately — the test would be circular if it asked the
 * projection which entities are legal. The S9 panel predicate is mirrored too; LK2/LK3
 * additionally pin the named force-hidden and true-no-op cases so a regression cannot
 * hide by changing both sides together.
 */
/** Mirror of the S9 panel-flag read in playerProjection.ts (fail-closed). */
function panelFlagAllowsInclusion(panel: Panel): boolean {
  const flag: unknown = panel.playerVisible;
  return flag === undefined || flag === true;
}

export function expectedProjection(doc: CampaignDoc): LeakExpectation {
  const visiblePins = doc.markers.filter(isPlayerVisible);
  const visibleRoutes = doc.routes.filter(isPlayerVisible);

  const referencedPanelIds = new Set(visiblePins.flatMap((pin) => pin.panelIds));
  // S9: absent derives from the union rule; false force-hides; true cannot widen.
  const panelIds = doc.panels
    .filter((panel) => panelFlagAllowsInclusion(panel) && referencedPanelIds.has(panel.id))
    .map((panel) => panel.id);

  const referencedMapIds = new Set<string>([
    doc.partyPosition.mapId,
    ...doc.partyPosition.history.map((entry) => entry.mapId),
    ...visiblePins.map((pin) => pin.mapId),
    ...visibleRoutes.map((route) => route.mapId),
  ]);
  const mapIds = doc.maps
    .filter((map) => referencedMapIds.has(map.id))
    .map((map) => map.id);

  const pinIds = visiblePins.map((pin) => pin.id);
  const routeIds = visibleRoutes.map((route) => route.id);
  const entityIds = new Set([...pinIds, ...routeIds, ...panelIds, ...mapIds]);

  return {
    pinIds,
    routeIds,
    panelIds,
    mapIds,
    linkIds: doc.journalLinks
      .filter((link) => entityIds.has(link.fromId) && entityIds.has(link.toId))
      .map((link) => link.id),
    entityIds,
    journalEntryIds: new Map(
      visiblePins.map((pin) => [
        pin.id,
        pin.journalEntryIds.filter((id) => entityIds.has(id)),
      ] as const),
    ),
  };
}
