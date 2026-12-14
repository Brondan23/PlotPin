/**
 * Campaign document types (Tech Spec v1.1 §4.2 — normative).
 *
 * This module is pure: it imports nothing (AGENTS.md dependency rules).
 * Code types use `marker`; user-facing copy says "Pin" (terminology contract).
 *
 * S7: Pin/Route `playerVisible` defaults to `false`. An unset field reads as
 * `false` (hidden from Player Mode) — never `true`. Panels are the S9
 * exception: absent derives from referencing Pins (see `Panel.playerVisible`).
 */

export type Uuid = string;
export type IsoTimestamp = string;

export interface Point {
  x: number;
  y: number;
}

export interface CampaignMeta {
  id: Uuid;
  name: string;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
  appVersion: string;
}

export interface CampaignMap {
  id: Uuid;
  name: string;
  imagePath: string;
  imageWidth: number;
  imageHeight: number;
  initialView: { x: number; y: number; zoom: number };
}

export type MarkerCategory = 'location' | 'npc' | 'quest' | 'note';

export interface Marker {
  id: Uuid;
  mapId: Uuid;
  name: string;
  category: MarkerCategory;
  geometry: { type: 'point'; x: number; y: number };
  /** S7: missing reads as `false`. Absent is the fail-safe default. */
  playerVisible?: boolean;
  visitedAt: IsoTimestamp | null;
  panelIds: Uuid[];
  journalEntryIds: Uuid[];
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface Panel {
  id: Uuid;
  title: string;
  bodyMarkdown: string;
  assetPaths: string[];
  /**
   * S9 additive override. Absent derives from referencing Pins: included iff at
   * least one referencing Pin is player-visible. `false` force-hides even when a
   * referencing Pin is player-visible. `true` is a no-op — a panel never widens
   * visibility by itself. Do not read this with `isPlayerVisible()`: its S7
   * "absent = false" semantics are wrong for panels.
   */
  playerVisible?: boolean;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

/** UI label: "Event Links" (terminology contract). */
export interface JournalLink {
  id: Uuid;
  fromId: Uuid;
  toId: Uuid;
  label: string;
}

export interface Route {
  id: Uuid;
  mapId: Uuid;
  name: string;
  points: Point[];
  /** S7: missing reads as `false`. */
  playerVisible?: boolean;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface PartyPosition {
  mapId: Uuid;
  x: number;
  y: number;
  history: Array<{ mapId: Uuid; x: number; y: number; at: IsoTimestamp }>;
}

export interface CampaignDoc {
  schemaVersion: 1;
  meta: CampaignMeta;
  maps: CampaignMap[];
  markers: Marker[];
  panels: Panel[];
  journalLinks: JournalLink[];
  routes: Route[];
  partyPosition: PartyPosition;
}

/** S7 fail-safe read: an unset `playerVisible` hides, never leaks. */
export function isPlayerVisible(entity: { playerVisible?: boolean }): boolean {
  return entity.playerVisible === true;
}
