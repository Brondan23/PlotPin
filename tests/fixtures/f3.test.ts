import { describe, expect, it } from 'vitest';
import { checkReferentialIntegrity, validateAgainstSchema } from '../../src/domain/schema.js';
import { F3_DEFAULT_SEED, F3_SPEC, generateF3, serializeF3 } from './generateF3.js';
import { must, toJson } from './shared.js';

describe('F3 advisory mid-size campaign fixture (pp-00016)', () => {
  it('meets the explicit F3 profile counts and Map dimensions', () => {
    const doc = generateF3();
    expect(doc.maps.map((map) => [map.imageWidth, map.imageHeight])).toEqual([
      [4096, 3072],
      [3200, 2400],
      [2560, 1920],
    ]);
    expect(doc.markers).toHaveLength(F3_SPEC.markerCount);
    expect(doc.panels).toHaveLength(F3_SPEC.panelCount);
    expect(doc.journalLinks).toHaveLength(F3_SPEC.journalLinkCount);
    expect(doc.routes).toHaveLength(F3_SPEC.routeCount);
    expect(doc.markers.length).toBeLessThan(550);
    expect(doc.panels.length).toBeLessThan(320);
  });

  it('is deterministic: same seed regenerates byte-identical output', () => {
    expect(serializeF3(generateF3(F3_DEFAULT_SEED))).toBe(
      serializeF3(generateF3(F3_DEFAULT_SEED)),
    );
  });

  it('produces different output for a different seed', () => {
    expect(serializeF3(generateF3(F3_DEFAULT_SEED))).not.toBe(
      serializeF3(generateF3(F3_DEFAULT_SEED + 1)),
    );
  });

  it('is valid against the frozen schema (S6) and integrity-clean (S3)', () => {
    const doc = generateF3();
    expect(validateAgainstSchema(toJson(doc))).toEqual([]);
    expect(checkReferentialIntegrity(doc)).toEqual([]);
  });

  it('keeps every Pin inside its Map and every reference on an existing Map/Pin', () => {
    const doc = generateF3();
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
    expect(new Set(doc.routes.map((route) => route.mapId)).size).toBeGreaterThan(1);
  });

  it('has mixed playerVisible on Pins and routes', () => {
    const doc = generateF3();
    const visiblePins = doc.markers.filter((marker) => marker.playerVisible === true);
    expect(visiblePins.length).toBeGreaterThan(0);
    expect(visiblePins.length).toBeLessThan(doc.markers.length);
    const routeVisibility = doc.routes.map((route) => route.playerVisible === true);
    expect(routeVisibility).toContain(true);
    expect(routeVisibility).toContain(false);
  });

  it('generates well under the 60 s advisory budget', () => {
    const started = performance.now();
    generateF3();
    expect(performance.now() - started).toBeLessThan(60_000);
  });
});
