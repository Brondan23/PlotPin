import { describe, expect, it } from 'vitest';
import { checkReferentialIntegrity, validateAgainstSchema } from '../../src/domain/schema.js';
import { F4_DEFAULT_SEED, F4_SPEC, generateF4, serializeF4 } from './generateF4.js';
import { must, toJson } from './shared.js';

describe('F4 advisory extreme single-image fixture (pp-00016)', () => {
  it('meets the explicit F4 12000×9000 single-image profile', () => {
    const doc = generateF4();
    expect(doc.maps).toHaveLength(1);
    expect(doc.maps[0]?.imageWidth).toBe(12000);
    expect(doc.maps[0]?.imageHeight).toBe(9000);
    expect(doc.markers).toHaveLength(F4_SPEC.markerCount);
    expect(doc.panels).toHaveLength(F4_SPEC.panelCount);
    expect(doc.journalLinks).toHaveLength(F4_SPEC.journalLinkCount);
    expect(doc.routes).toHaveLength(F4_SPEC.routeCount);
  });

  it('is deterministic: same seed regenerates byte-identical output', () => {
    expect(serializeF4(generateF4(F4_DEFAULT_SEED))).toBe(
      serializeF4(generateF4(F4_DEFAULT_SEED)),
    );
  });

  it('produces different output for a different seed', () => {
    expect(serializeF4(generateF4(F4_DEFAULT_SEED))).not.toBe(
      serializeF4(generateF4(F4_DEFAULT_SEED + 1)),
    );
  });

  it('is valid against the frozen schema (S6) and integrity-clean (S3)', () => {
    const doc = generateF4();
    expect(validateAgainstSchema(toJson(doc))).toEqual([]);
    expect(checkReferentialIntegrity(doc)).toEqual([]);
  });

  it('keeps every Pin and route point inside the extreme image and links valid Pins', () => {
    const doc = generateF4();
    const map = must(doc.maps[0], 'F4 map');
    const markerIds = new Set(doc.markers.map((marker) => marker.id));
    for (const marker of doc.markers) {
      expect(marker.mapId).toBe(map.id);
      expect(marker.geometry.x).toBeGreaterThanOrEqual(0);
      expect(marker.geometry.x).toBeLessThanOrEqual(12000);
      expect(marker.geometry.y).toBeGreaterThanOrEqual(0);
      expect(marker.geometry.y).toBeLessThanOrEqual(9000);
    }
    for (const link of doc.journalLinks) {
      expect(markerIds.has(link.fromId)).toBe(true);
      expect(markerIds.has(link.toId)).toBe(true);
      expect(link.fromId).not.toBe(link.toId);
    }
    for (const route of doc.routes) {
      expect(route.mapId).toBe(map.id);
      for (const point of route.points) {
        expect(point.x).toBeGreaterThanOrEqual(0);
        expect(point.x).toBeLessThanOrEqual(12000);
        expect(point.y).toBeGreaterThanOrEqual(0);
        expect(point.y).toBeLessThanOrEqual(9000);
      }
    }
  });

  it('has mixed playerVisible on Pins and routes', () => {
    const doc = generateF4();
    const visiblePins = doc.markers.filter((marker) => marker.playerVisible === true);
    expect(visiblePins.length).toBeGreaterThan(0);
    expect(visiblePins.length).toBeLessThan(doc.markers.length);
    const routeVisibility = doc.routes.map((route) => route.playerVisible === true);
    expect(routeVisibility).toContain(true);
    expect(routeVisibility).toContain(false);
  });

  it('generates well under the 60 s advisory budget', () => {
    const started = performance.now();
    generateF4();
    expect(performance.now() - started).toBeLessThan(60_000);
  });
});
