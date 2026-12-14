import { describe, expect, expectTypeOf, it } from 'vitest';
import campaignSchema from '../../schemas/campaign.schema.v1.json';
import type {
  CampaignDoc,
  CampaignMap,
  CampaignMeta,
  JournalLink,
  Marker,
  MarkerCategory,
  Panel,
  PartyPosition,
  Route,
} from '../../src/domain/campaign.js';

/**
 * The keys required by a TypeScript type (optional properties excluded).
 * `exactOptionalPropertyTypes` keeps this honest for `playerVisible?: boolean`.
 */
type RequiredKeys<T> = {
  [K in keyof T]-?: undefined extends T[K] ? never : K;
}[keyof T];

const DOC_REQUIRED: Record<RequiredKeys<CampaignDoc>, true> = {
  schemaVersion: true,
  meta: true,
  maps: true,
  markers: true,
  panels: true,
  journalLinks: true,
  routes: true,
  partyPosition: true,
};

const META_REQUIRED: Record<RequiredKeys<CampaignMeta>, true> = {
  id: true,
  name: true,
  createdAt: true,
  updatedAt: true,
  appVersion: true,
};

const MAP_REQUIRED: Record<RequiredKeys<CampaignMap>, true> = {
  id: true,
  name: true,
  imagePath: true,
  imageWidth: true,
  imageHeight: true,
  initialView: true,
};

const INITIAL_VIEW_REQUIRED: Record<RequiredKeys<CampaignMap['initialView']>, true> = {
  x: true,
  y: true,
  zoom: true,
};

const MARKER_REQUIRED: Record<RequiredKeys<Marker>, true> = {
  id: true,
  mapId: true,
  name: true,
  category: true,
  geometry: true,
  visitedAt: true,
  panelIds: true,
  journalEntryIds: true,
  createdAt: true,
  updatedAt: true,
};

const POINT_GEOMETRY_REQUIRED: Record<RequiredKeys<Marker['geometry']>, true> = {
  type: true,
  x: true,
  y: true,
};

const PANEL_REQUIRED: Record<RequiredKeys<Panel>, true> = {
  id: true,
  title: true,
  bodyMarkdown: true,
  assetPaths: true,
  createdAt: true,
  updatedAt: true,
};

const JOURNAL_LINK_REQUIRED: Record<RequiredKeys<JournalLink>, true> = {
  id: true,
  fromId: true,
  toId: true,
  label: true,
};

const ROUTE_REQUIRED: Record<RequiredKeys<Route>, true> = {
  id: true,
  mapId: true,
  name: true,
  points: true,
  createdAt: true,
  updatedAt: true,
};

const PARTY_POSITION_REQUIRED: Record<RequiredKeys<PartyPosition>, true> = {
  mapId: true,
  x: true,
  y: true,
  history: true,
};

const PARTY_HISTORY_ENTRY_REQUIRED: Record<
  RequiredKeys<PartyPosition['history'][number]>,
  true
> = {
  mapId: true,
  x: true,
  y: true,
  at: true,
};

function expectRequiredMatches(typeRequired: object, schemaRequired: readonly string[]): void {
  expect(new Set(Object.keys(typeRequired))).toEqual(new Set(schemaRequired));
}

describe('campaign domain types vs frozen schema (pp-00011 drift guard)', () => {
  it('matches the top-level property keys', () => {
    expectTypeOf<keyof CampaignDoc>().toEqualTypeOf<keyof typeof campaignSchema.properties>();
  });

  it('matches meta property keys', () => {
    expectTypeOf<keyof CampaignMeta>().toEqualTypeOf<
      keyof typeof campaignSchema.properties.meta.properties
    >();
  });

  it('matches Map and initialView property keys', () => {
    expectTypeOf<keyof CampaignMap>().toEqualTypeOf<
      keyof typeof campaignSchema.properties.maps.items.properties
    >();
    expectTypeOf<keyof CampaignMap['initialView']>().toEqualTypeOf<
      keyof typeof campaignSchema.properties.maps.items.properties.initialView.properties
    >();
  });

  it('matches Pin and point-geometry property keys', () => {
    expectTypeOf<keyof Marker>().toEqualTypeOf<
      keyof typeof campaignSchema.properties.markers.items.properties
    >();
    expectTypeOf<keyof Marker['geometry']>().toEqualTypeOf<
      keyof typeof campaignSchema.$defs.pointGeometry.properties
    >();
  });

  it('matches panel, Event Link, route, and party property keys', () => {
    expectTypeOf<keyof Panel>().toEqualTypeOf<
      keyof typeof campaignSchema.properties.panels.items.properties
    >();
    expectTypeOf<keyof JournalLink>().toEqualTypeOf<
      keyof typeof campaignSchema.properties.journalLinks.items.properties
    >();
    expectTypeOf<keyof Route>().toEqualTypeOf<
      keyof typeof campaignSchema.properties.routes.items.properties
    >();
    expectTypeOf<keyof PartyPosition>().toEqualTypeOf<
      keyof typeof campaignSchema.properties.partyPosition.properties
    >();
    expectTypeOf<keyof PartyPosition['history'][number]>().toEqualTypeOf<
      keyof typeof campaignSchema.properties.partyPosition.properties.history.items.properties
    >();
  });

  it('matches the schema required lists', () => {
    expectRequiredMatches(DOC_REQUIRED, campaignSchema.required);
    expectRequiredMatches(META_REQUIRED, campaignSchema.properties.meta.required);
    expectRequiredMatches(MAP_REQUIRED, campaignSchema.properties.maps.items.required);
    expectRequiredMatches(
      INITIAL_VIEW_REQUIRED,
      campaignSchema.properties.maps.items.properties.initialView.required,
    );
    expectRequiredMatches(MARKER_REQUIRED, campaignSchema.properties.markers.items.required);
    expectRequiredMatches(POINT_GEOMETRY_REQUIRED, campaignSchema.$defs.pointGeometry.required);
    expectRequiredMatches(PANEL_REQUIRED, campaignSchema.properties.panels.items.required);
    expectRequiredMatches(
      JOURNAL_LINK_REQUIRED,
      campaignSchema.properties.journalLinks.items.required,
    );
    expectRequiredMatches(ROUTE_REQUIRED, campaignSchema.properties.routes.items.required);
    expectRequiredMatches(
      PARTY_POSITION_REQUIRED,
      campaignSchema.properties.partyPosition.required,
    );
    expectRequiredMatches(
      PARTY_HISTORY_ENTRY_REQUIRED,
      campaignSchema.properties.partyPosition.properties.history.items.required,
    );
  });

  it('keeps playerVisible optional on Pins, routes, and panels (S7 + S9)', () => {
    expectTypeOf<Marker['playerVisible']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<Route['playerVisible']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<Panel['playerVisible']>().toEqualTypeOf<boolean | undefined>();
    expect(campaignSchema.properties.markers.items.required).not.toContain('playerVisible');
    expect(campaignSchema.properties.routes.items.required).not.toContain('playerVisible');
    expect(campaignSchema.properties.panels.items.required).not.toContain('playerVisible');
    expect(campaignSchema.properties.panels.items.properties.playerVisible.type).toBe('boolean');
  });

  it('matches value shapes that key/required checks cannot see', () => {
    // Compile-time: literal types that would silently drift if the grammar
    // changed a `const`, enum, or nullability without renaming anything.
    expectTypeOf<CampaignDoc['schemaVersion']>().toEqualTypeOf<1>();
    expectTypeOf<Marker['geometry']['type']>().toEqualTypeOf<'point'>();
    expectTypeOf<Marker['visitedAt']>().toEqualTypeOf<string | null>();
    expectTypeOf<MarkerCategory>().toEqualTypeOf<'location' | 'npc' | 'quest' | 'note'>();

    // Runtime: the corresponding schema nodes.
    expect(campaignSchema.properties.schemaVersion.const).toBe(1);
    expect(campaignSchema.$defs.pointGeometry.properties.type.const).toBe('point');
    expect(campaignSchema.properties.markers.items.properties.geometry.oneOf).toEqual([
      { $ref: '#/$defs/pointGeometry' },
    ]);
    expect(campaignSchema.properties.markers.items.properties.visitedAt.anyOf).toContainEqual({
      type: 'null',
    });
    expect(campaignSchema.properties.markers.items.properties.category.enum).toEqual([
      'location',
      'npc',
      'quest',
      'note',
    ]);
  });
});
