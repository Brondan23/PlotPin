/**
 * PlayerProjection — the single INV-5 boundary (Tech Spec v1.1 §5.6/§5.7).
 *
 * Player Mode reads exclusively from `projectPlayerView(doc)`. This module is the
 * one place where GM-only content is filtered: renderers never filter, no component
 * branches on `playerVisible`, and nothing is hidden with CSS. Everything a player
 * surface may show is present here; everything else is structurally absent.
 *
 * Immutability assumption: the store treats the document as immutable (commands
 * return a new document and never mutate in place), so the projected arrays and
 * objects that share references with the document cannot change behind a player
 * surface. The projection freezes what it owns (its object, its arrays, the copied
 * Pins and each Pin's `panelIds` / `geometry` / `journalEntryIds`) and deliberately
 * does not freeze doc-owned Panels, Routes or `partyPosition` — freezing those
 * would freeze the live document through shared references. Identity-keyed caching
 * depends on the same dispatch contract: an in-place edit would serve a stale
 * projection (pp-00019 owns the test that every command replaces the document).
 *
 * INV-6 declared exception: `GhostPreview` is declared here, at the boundary,
 * because an undocumented exception is a bug waiting for an owner. A ghost preview
 * exists only in GM Mode, renders at 15 % opacity, is non-interactive (excluded
 * from hit-testing) and sits behind the top-bar kill-switch. The container and the
 * projected Pin carry distinct module-private brands, so neither a GhostPreview nor
 * one of its bare Markers can enter the player boundary by accident.
 *
 * When a Marker field is added, classify it here: the spread below copies every
 * field, so a future GM-only field must be stripped or copied explicitly.
 */
import type {
  CampaignDoc,
  CampaignMap,
  JournalLink,
  Marker,
  Panel,
  PartyPosition,
  Route,
} from './campaign.js';
import { isPlayerVisible } from './campaign.js';

declare const projectedPinBrand: unique symbol;

/**
 * A Marker that has crossed the INV-5 boundary. The brand is module-private, so a
 * bare Marker — including a Ghost Preview element — cannot fill `PlayerPin.pin`.
 * The projection copies and freezes the Pin's nested collections.
 */
export type ProjectedMarker = Marker & {
  readonly [projectedPinBrand]: 'INV-5:projected';
};

/** A player-visible Pin plus the read-only marker consumed by the Player Pin Card. */
export interface PlayerPin {
  readonly pin: ProjectedMarker;
  readonly pinCardReadonly: true;
}

/**
 * Everything Player Mode may render. GM-only entities are absent, not flagged.
 *
 * - `panels` is derived: a panel is included iff at least one referencing Pin is
 *   player-visible AND the panel is not force-hidden
 *   (`playerVisible === undefined || playerVisible === true`).
 *   Absent derives (union rule); `true` is a no-op and never widens visibility.
 * - `journalLinks` (UI: "Event Links") is included only when both endpoints are
 *   themselves included.
 * - `maps` is filtered to maps referenced by an included Pin, an included Route,
 *   or the party position (current + history); an unreferenced map name can spoil.
 */
export interface PlayerProjection {
  readonly pins: readonly PlayerPin[];
  readonly routes: readonly Route[];
  readonly panels: readonly Panel[];
  readonly journalLinks: readonly JournalLink[];
  readonly maps: readonly CampaignMap[];
  readonly partyPosition: PartyPosition;
}

declare const ghostPreviewBrand: unique symbol;

/**
 * INV-6 declared exception — GM Mode only. Never assignable into a
 * PlayerProjection: the brand is not part of the player boundary, and the Pins are
 * bare `Marker`s rather than `PlayerPin`s. The Ghost Preview layer (15 % opacity,
 * non-interactive, behind the top-bar kill-switch) is the only consumer.
 */
export interface GhostPreview {
  readonly [ghostPreviewBrand]: 'INV-6:ghost-preview-gm-only';
  readonly pins: readonly Marker[];
}

/** Map ids referenced by content Player Mode may render. */
function includedMapIds(
  visiblePins: readonly Marker[],
  visibleRoutes: readonly Route[],
  partyPosition: PartyPosition,
): Set<string> {
  const mapIds = new Set<string>();
  for (const pin of visiblePins) mapIds.add(pin.mapId);
  for (const route of visibleRoutes) mapIds.add(route.mapId);
  mapIds.add(partyPosition.mapId);
  for (const entry of partyPosition.history) mapIds.add(entry.mapId);
  return mapIds;
}

/**
 * S9 panel-flag read, fail-closed at runtime. Absent (`undefined`) derives from
 * referencing Pins and `true` is a no-op — both pass. `false` force-hides. The
 * value is widened to `unknown` deliberately: this boundary is INV-5's last
 * line of defence, so a malformed non-boolean that somehow bypassed schema
 * validation must hide, never leak. Validated documents only ever carry a
 * boolean here (see `Panel.playerVisible` in campaign.ts).
 */
function panelFlagAllowsInclusion(panel: Panel): boolean {
  const flag: unknown = panel.playerVisible;
  return flag === undefined || flag === true;
}

/**
 * The one INV-5 filter point: pure, synchronous, no I/O and no store dependency.
 *
 * Order follows the document, so a projection is deterministic for a given doc.
 */
export function projectPlayerView(doc: CampaignDoc): PlayerProjection {
  const visiblePins = doc.markers.filter(isPlayerVisible);
  const visibleRoutes = doc.routes.filter(isPlayerVisible);

  const referencedPanelIds = new Set<string>();
  for (const pin of visiblePins) {
    for (const panelId of pin.panelIds) referencedPanelIds.add(panelId);
  }
  // S9: a panel can force itself hidden from a visible Pin, but can never widen
  // visibility by itself. Absent derives from the referencing Pins (union rule).
  const panels = doc.panels.filter(
    (panel) => panelFlagAllowsInclusion(panel) && referencedPanelIds.has(panel.id),
  );
  const includedPanelIds = new Set(panels.map((panel) => panel.id));

  const mapIds = includedMapIds(visiblePins, visibleRoutes, doc.partyPosition);
  const maps = doc.maps.filter((map) => mapIds.has(map.id));

  // Links may point at Pins, panels or Maps (v1 integrity rules); Route ids are
  // included so the boundary stays correct if S3 ever admits them as endpoints.
  const includedIds = new Set<string>();
  for (const pin of visiblePins) includedIds.add(pin.id);
  for (const route of visibleRoutes) includedIds.add(route.id);
  for (const panel of panels) includedIds.add(panel.id);
  for (const map of maps) includedIds.add(map.id);

  const journalLinks = doc.journalLinks.filter(
    (link) => includedIds.has(link.fromId) && includedIds.has(link.toId),
  );

  const pins = visiblePins.map((pin) => {
    const journalEntryIds = Object.freeze(
      pin.journalEntryIds.filter((id) => includedIds.has(id)),
    );
    // Player Mode is read-only: copying the nested collections prevents a player
    // surface from writing into the live document through the shared Pin.
    const projectedPin = Object.freeze({
      ...pin,
      // Filter to included panels: a force-hidden panel id must not reach the
      // player boundary through a visible Pin (INV-5 / LK9).
      panelIds: Object.freeze(pin.panelIds.filter((id) => includedPanelIds.has(id))),
      geometry: Object.freeze({ ...pin.geometry }),
      journalEntryIds,
    }) as ProjectedMarker;
    return Object.freeze({ pin: projectedPin, pinCardReadonly: true as const });
  });

  return Object.freeze({
    pins: Object.freeze(pins),
    routes: Object.freeze(visibleRoutes),
    panels: Object.freeze(panels),
    journalLinks: Object.freeze(journalLinks),
    maps: Object.freeze(maps),
    partyPosition: doc.partyPosition,
  });
}

/** Identity-keyed projection cache: one entry per document object. */
export interface PlayerProjectionCache {
  of(doc: CampaignDoc): PlayerProjection;
}

/**
 * Create an isolated cache. A dispatch produces a new document object, so a new
 * entry is computed for it and the previous projection is collected with its doc —
 * no manual invalidation, and never a per-frame recompute.
 */
export function createPlayerProjectionCache(): PlayerProjectionCache {
  const entries = new WeakMap<CampaignDoc, PlayerProjection>();
  return {
    of(doc) {
      const cached = entries.get(doc);
      if (cached !== undefined) return cached;
      const projection = projectPlayerView(doc);
      entries.set(doc, projection);
      return projection;
    },
  };
}

const sharedCache = createPlayerProjectionCache();

/** Module singleton for callers that do not need an injectable cache. */
export function getPlayerProjection(doc: CampaignDoc): PlayerProjection {
  return sharedCache.of(doc);
}
