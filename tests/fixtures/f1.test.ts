import { describe, expect, it } from 'vitest';
import { isPlayerVisible, type CampaignDoc } from '../../src/domain/campaign.js';
import {
  checkReferentialIntegrity,
  validateAgainstSchema,
  validateCampaignDoc,
} from '../../src/domain/schema.js';
import { F1_DEFAULT_SEED, F1_PLANTED, generateF1, serializeF1 } from './generateF1.js';

function toJson(doc: CampaignDoc): unknown {
  return JSON.parse(serializeF1(doc)) as unknown;
}

/** Count issues per rule — the fixture's planted-orphan contract (F1_PLANTED). */
function countByRule(issues: readonly { rule: string }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const issue of issues) counts.set(issue.rule, (counts.get(issue.rule) ?? 0) + 1);
  return counts;
}

describe('F1 referential-stress fixture (pp-00004)', () => {
  it('is deterministic: same seed regenerates byte-identical output', () => {
    expect(serializeF1(generateF1(F1_DEFAULT_SEED))).toBe(serializeF1(generateF1(F1_DEFAULT_SEED)));
  });

  it('is SCHEMA-valid despite unknown fields and absent playerVisible (S1 + S7)', () => {
    // The whole point of F1: unknown fields are preserved, not rejected (S1);
    // an absent playerVisible is legal and reads as false (S7).
    expect(validateAgainstSchema(toJson(generateF1()))).toEqual([]);
  });

  it('is INTEGRITY-invalid with exactly the planted orphans (S3)', () => {
    const issues = checkReferentialIntegrity(generateF1());
    expect(issues).toHaveLength(3);
    const counts = countByRule(issues);
    for (const [rule, count] of Object.entries(F1_PLANTED.integrity)) {
      expect(counts.get(rule), `${rule} planted ${String(count)}x`).toBe(count);
    }
  });

  it('reports orphans with readable messages and JSON-pointer paths', () => {
    const issues = checkReferentialIntegrity(generateF1());
    const paths = issues.map((issue) => issue.path);
    expect(paths).toContain('/markers/2/panelIds/0');
    expect(paths).toContain('/markers/4/mapId');
    expect(paths).toContain('/journalLinks/1/toId');
    for (const issue of issues) {
      expect(issue.message.length).toBeGreaterThan(0);
      expect(issue.rule.startsWith('integrity:')).toBe(true);
    }
  });

  it('fails the combined load/write validation at integrity level, not schema level', () => {
    const result = validateCampaignDoc(toJson(generateF1()));
    if (result.kind !== 'invalid') throw new Error('F1 must be rejected (integrity)');
    expect(result.issues.length).toBe(3);
    expect(result.issues.every((issue) => issue.rule.startsWith('integrity:'))).toBe(true);
  });

  it('reads absent playerVisible as false — Pins and routes (S7 fail-safe)', () => {
    const doc = generateF1();
    const absentPins = doc.markers.filter((marker) => !('playerVisible' in marker));
    expect(absentPins).toHaveLength(F1_PLANTED.markersWithoutPlayerVisible);
    expect(absentPins.every((marker) => !isPlayerVisible(marker))).toBe(true);

    const absentRoutes = doc.routes.filter((route) => !('playerVisible' in route));
    expect(absentRoutes).toHaveLength(F1_PLANTED.routesWithoutPlayerVisible);
    expect(absentRoutes.every((route) => !isPlayerVisible(route))).toBe(true);
  });

  it('preserves unknown fields untouched (S1 forward compatibility)', () => {
    const json = toJson(generateF1()) as Record<string, unknown>;
    expect(json[F1_PLANTED.unknownTopLevelFields[0]]).toBe(
      'referential stress fixture; unknown fields are preserved',
    );

    const markers = json['markers'] as Record<string, unknown>[];
    const legacy = markers[3] as Record<string, unknown>;
    expect(legacy[F1_PLANTED.unknownMarkerFields[0]]).toBe('active');
  });
});
