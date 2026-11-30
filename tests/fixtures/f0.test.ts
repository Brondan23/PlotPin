import { describe, expect, it } from 'vitest';
import type { CampaignDoc } from '../../src/domain/campaign.js';
import { checkReferentialIntegrity, validateAgainstSchema } from '../../src/domain/schema.js';
import { F0_DEFAULT_SEED, F0_SPEC, generateF0, serializeF0 } from './generateF0.js';

function toJson(doc: CampaignDoc): unknown {
  return JSON.parse(serializeF0(doc)) as unknown;
}

describe('F0 fixture (pp-00004)', () => {
  it('meets the F0 smoke spec (Tech Spec v1.1 §8)', () => {
    const doc = generateF0();
    expect(doc.maps).toHaveLength(1);
    expect(doc.maps[0]?.imageWidth).toBe(512);
    expect(doc.maps[0]?.imageHeight).toBe(384);
    expect(doc.markers).toHaveLength(F0_SPEC.markerCount);
    expect(doc.panels).toHaveLength(F0_SPEC.panelCount);
    expect(doc.journalLinks).toHaveLength(F0_SPEC.journalLinkCount);
    expect(doc.routes).toHaveLength(F0_SPEC.routeCount);
  });

  it('is deterministic: same seed regenerates byte-identical output', () => {
    expect(serializeF0(generateF0(F0_DEFAULT_SEED))).toBe(serializeF0(generateF0(F0_DEFAULT_SEED)));
  });

  it('produces different output for a different seed', () => {
    expect(serializeF0(generateF0(F0_DEFAULT_SEED))).not.toBe(serializeF0(generateF0(F0_DEFAULT_SEED + 1)));
  });

  it('is valid against the frozen schema (S6) and integrity-clean (S3)', () => {
    const doc = generateF0();
    expect(validateAgainstSchema(toJson(doc))).toEqual([]);
    expect(checkReferentialIntegrity(doc)).toEqual([]);
  });

  it('has mixed playerVisible (F0 §8: mixed visibility by construction)', () => {
    const doc = generateF0();
    const visible = doc.markers.filter((m) => m.playerVisible === true).length;
    expect(visible).toBeGreaterThan(0);
    expect(visible).toBeLessThan(doc.markers.length);
  });

  it('has every marker inside the map bounds', () => {
    const doc = generateF0();
    for (const marker of doc.markers) {
      expect(marker.geometry.x).toBeGreaterThanOrEqual(0);
      expect(marker.geometry.x).toBeLessThanOrEqual(F0_SPEC.mapWidth);
      expect(marker.geometry.y).toBeGreaterThanOrEqual(0);
      expect(marker.geometry.y).toBeLessThanOrEqual(F0_SPEC.mapHeight);
    }
  });
});
