import { describe, expect, it } from 'vitest';
import type { CampaignDoc } from '../../src/domain/campaign.js';
import { checkReferentialIntegrity, validateAgainstSchema } from '../../src/domain/schema.js';
import type { ProfileFixtureSpec } from './profileFixture.js';
import { must, toJson } from './shared.js';

export interface ProfileFixtureUnderTest {
  readonly fixtureId: string;
  readonly spec: ProfileFixtureSpec;
  readonly defaultSeed: number;
  readonly generate: (seed?: number) => CampaignDoc;
  readonly serialize: (doc: CampaignDoc) => string;
  readonly expectedMapDimensions: readonly (readonly [number, number])[];
}

/** Shared deterministic/schema/bounds suite for advisory profile fixtures. */
export function describeProfileFixture(fixture: ProfileFixtureUnderTest): void {
  const { fixtureId, spec, defaultSeed, generate, serialize, expectedMapDimensions } = fixture;

  describe(`${fixtureId} advisory fixture (pp-00016)`, () => {
    it('meets the explicit profile counts and Map dimensions', () => {
      const doc = generate();
      expect(doc.maps.map((map) => [map.imageWidth, map.imageHeight])).toEqual(
        expectedMapDimensions,
      );
      expect(doc.markers).toHaveLength(spec.markerCount);
      expect(doc.panels).toHaveLength(spec.panelCount);
      expect(doc.journalLinks).toHaveLength(spec.journalLinkCount);
      expect(doc.routes).toHaveLength(spec.routeCount);
    });

    it('is deterministic: same seed regenerates byte-identical output', () => {
      expect(serialize(generate(defaultSeed))).toBe(serialize(generate(defaultSeed)));
    });

    it('produces different output for a different seed', () => {
      expect(serialize(generate(defaultSeed))).not.toBe(
        serialize(generate(defaultSeed + 1)),
      );
    });

    it('is valid against the frozen schema (S6) and integrity-clean (S3)', () => {
      const doc = generate();
      expect(validateAgainstSchema(toJson(doc))).toEqual([]);
      expect(checkReferentialIntegrity(doc)).toEqual([]);
    });

    it('keeps every Pin and route point inside its Map and links valid Pins', () => {
      const doc = generate();
      const maps = new Map(doc.maps.map((map) => [map.id, map]));
      const markerIds = new Set(doc.markers.map((marker) => marker.id));

      for (const marker of doc.markers) {
        const map = must(maps.get(marker.mapId), 'marker map');
        expect(marker.geometry.x).toBeGreaterThanOrEqual(0);
        expect(marker.geometry.x).toBeLessThanOrEqual(map.imageWidth);
        expect(marker.geometry.y).toBeGreaterThanOrEqual(0);
        expect(marker.geometry.y).toBeLessThanOrEqual(map.imageHeight);
      }

      for (const link of doc.journalLinks) {
        expect(markerIds.has(link.fromId)).toBe(true);
        expect(markerIds.has(link.toId)).toBe(true);
        expect(link.fromId).not.toBe(link.toId);
      }

      for (const route of doc.routes) {
        const map = must(maps.get(route.mapId), 'route map');
        for (const point of route.points) {
          expect(point.x).toBeGreaterThanOrEqual(0);
          expect(point.x).toBeLessThanOrEqual(map.imageWidth);
          expect(point.y).toBeGreaterThanOrEqual(0);
          expect(point.y).toBeLessThanOrEqual(map.imageHeight);
        }
      }

      if (spec.maps.length > 1 && spec.routeCount > 1) {
        expect(new Set(doc.routes.map((route) => route.mapId)).size).toBeGreaterThan(1);
      }
    });

    it('has mixed playerVisible on Pins and routes', () => {
      const doc = generate();
      const visiblePins = doc.markers.filter((marker) => marker.playerVisible === true);
      expect(visiblePins.length).toBeGreaterThan(0);
      expect(visiblePins.length).toBeLessThan(doc.markers.length);
      const routeVisibility = doc.routes.map((route) => route.playerVisible === true);
      expect(routeVisibility).toContain(true);
      expect(routeVisibility).toContain(false);
    });

    it('generates well under the 60 s advisory budget', () => {
      const started = performance.now();
      generate();
      expect(performance.now() - started).toBeLessThan(60_000);
    });
  });
}
