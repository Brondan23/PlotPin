import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { F2_SPEC, generateF2, hashF2, serializeF2 } from './generateF2.js';

const here = dirname(fileURLToPath(import.meta.url));
const schemaPath = resolve(here, '../../schemas/campaign.schema.v1.json');

describe('F2 fixture generator (pp-00001)', () => {
  it('meets the F2 spec counts and map size', () => {
    const doc = generateF2();
    expect(doc.maps).toHaveLength(1);
    expect(doc.maps[0]?.imageWidth).toBe(8000);
    expect(doc.maps[0]?.imageHeight).toBe(6000);
    expect(doc.markers.length).toBeGreaterThanOrEqual(500);
    expect(doc.panels.length).toBeGreaterThanOrEqual(300);
    expect(doc.routes).toHaveLength(3);
    expect(doc.journalLinks.length).toBeGreaterThan(0);
    // Dense: average >1 link per marker.
    expect(doc.journalLinks.length / doc.markers.length).toBeGreaterThan(1);
  });

  it('is deterministic: same seed regenerates byte-identical output', () => {
    const a = serializeF2(generateF2(42));
    const b = serializeF2(generateF2(42));
    expect(a).toBe(b);
    expect(hashF2(a)).toBe(hashF2(b));
  });

  it('produces different output for a different seed', () => {
    expect(serializeF2(generateF2(42))).not.toBe(serializeF2(generateF2(43)));
  });

  it('keeps every marker inside the map and ids unique', () => {
    const doc = generateF2();
    const ids = new Set<string>(doc.markers.map((m) => m.id));
    expect(ids.size).toBe(doc.markers.length);
    for (const m of doc.markers) {
      expect(m.geometry.x).toBeGreaterThanOrEqual(0);
      expect(m.geometry.x).toBeLessThanOrEqual(F2_SPEC.mapWidth);
      expect(m.geometry.y).toBeGreaterThanOrEqual(0);
      expect(m.geometry.y).toBeLessThanOrEqual(F2_SPEC.mapHeight);
    }
  });

  it('preserves referential integrity (panels, links, routes, party)', () => {
    const doc = generateF2();
    const panelIds = new Set(doc.panels.map((p) => p.id));
    const markerIds = new Set(doc.markers.map((m) => m.id));
    const mapId = doc.maps[0]?.id ?? '';
    for (const m of doc.markers) {
      expect(m.mapId).toBe(mapId);
      for (const pid of m.panelIds) expect(panelIds.has(pid)).toBe(true);
    }
    for (const link of doc.journalLinks) {
      expect(markerIds.has(link.fromId)).toBe(true);
      expect(markerIds.has(link.toId)).toBe(true);
      expect(link.fromId).not.toBe(link.toId);
    }
    for (const route of doc.routes) expect(route.mapId).toBe(mapId);
    expect(doc.partyPosition.mapId).toBe(mapId);
  });

  it('has mixed playerVisible on markers and routes', () => {
    const doc = generateF2();
    const visible = doc.markers.filter((m) => m.playerVisible === true).length;
    expect(visible).toBeGreaterThan(0);
    expect(visible).toBeLessThan(doc.markers.length);
    const routeVis = doc.routes.map((r) => r.playerVisible === true);
    expect(routeVis).toContain(true);
    expect(routeVis).toContain(false);
  });

  it('validates against schemas/campaign.schema.v1.json (pp-00004 schema)', () => {
    const schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as object;
    const validate = new Ajv2020({ strict: true }).compile(schema);
    const doc = JSON.parse(serializeF2(generateF2())) as object;
    const valid = validate(doc);
    expect(valid, validate.errors ? JSON.stringify(validate.errors) : 'invalid').toBe(true);
  });

  it('generates well under the 60 s CI budget', () => {
    const start = performance.now();
    generateF2();
    expect(performance.now() - start).toBeLessThan(60_000);
  });
});
