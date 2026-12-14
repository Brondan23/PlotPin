import { describe, expect, it } from 'vitest';
import { isPlayerVisible, type CampaignDoc } from '../../src/domain/campaign.js';
import {
  checkReferentialIntegrity,
  validateAgainstSchema,
  validateCampaignDoc,
  type ValidationIssue,
} from '../../src/domain/schema.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';

/** A fresh, schema-valid, integrity-clean document per test (never shared state). */
function baseDoc(): CampaignDoc {
  return structuredClone(generateF0());
}

function firstIssue(issues: readonly ValidationIssue[]): ValidationIssue {
  return must(issues[0], 'expected at least one validation issue');
}

function invalidResult(json: unknown): readonly ValidationIssue[] {
  const result = validateCampaignDoc(json);
  if (result.kind !== 'invalid') throw new Error('expected the document to be rejected');
  return result.issues;
}

describe('campaign.json schema binding (pp-00004, frozen 2026-11-30)', () => {
  describe('S1 — schemaVersion', () => {
    it('accepts schemaVersion 1', () => {
      const result = validateCampaignDoc(baseDoc());
      expect(result.kind).toBe('valid');
    });

    it('rejects an unknown future major version with a readable message', () => {
      const doc = baseDoc();
      doc.schemaVersion = 2 as unknown as CampaignDoc['schemaVersion'];
      const issues = validateAgainstSchema(doc);
      expect(issues.length).toBeGreaterThan(0);
      const issue = firstIssue(issues);
      expect(issue.path).toBe('/schemaVersion');
      expect(issue.rule).toBe('schema:const');
    });
  });

  describe('S2 — ids', () => {
    it('rejects a non-UUID-v4 id', () => {
      const doc = baseDoc();
      must(doc.markers[0], 'marker').id = 'not-a-uuid';
      const issues = validateAgainstSchema(doc);
      expect(firstIssue(issues).path).toBe('/markers/0/id');
      expect(firstIssue(issues).rule).toBe('schema:pattern');
    });

    it('flags duplicate ids as an integrity defect', () => {
      const doc = baseDoc();
      const marker = must(doc.markers[0], 'marker');
      const twin = must(doc.markers[1], 'marker');
      twin.id = marker.id;
      const issues = checkReferentialIntegrity(doc);
      const duplicates = issues.filter((issue) => issue.rule === 'integrity:duplicate-id');
      expect(duplicates).toHaveLength(1);
      expect(duplicates[0]?.path).toBe('/markers/1');
    });
  });

  describe('S4 — geometry', () => {
    it('rejects a reserved shape (polygon) that is not in v1', () => {
      const doc = baseDoc();
      // TS cannot express it; the wire format can — hence the cast through unknown.
      must(doc.markers[0], 'marker').geometry = {
        type: 'polygon',
      } as unknown as CampaignDoc['markers'][number]['geometry'];
      const issues = validateAgainstSchema(doc);
      expect(issues.length).toBeGreaterThan(0);
      // Ajv reports the failing oneOf branch (missing x/y) and/or the oneOf
      // mismatch itself — both point at the geometry node.
      expect(issues.every((issue) => issue.path === '/markers/0/geometry')).toBe(true);
    });
  });

  describe('structural grammar (S6)', () => {
    it('rejects a missing required field with the field name in the message', () => {
      // Mutate at the JSON level — the domain type correctly forbids the deletion.
      const json = JSON.parse(JSON.stringify(baseDoc())) as { markers?: Array<Record<string, unknown>> };
      delete must(json.markers?.[0], 'marker').geometry;
      const issues = validateAgainstSchema(json);
      const issue = firstIssue(issues);
      expect(issue.path).toBe('/markers/0');
      expect(issue.rule).toBe('schema:required');
      expect(issue.message).toContain('geometry');
    });

    it('rejects an unknown category with the allowed values in the message', () => {
      const doc = baseDoc();
      must(doc.markers[0], 'marker').category = 'dungeon' as unknown as CampaignDoc['markers'][number]['category'];
      const issue = firstIssue(validateAgainstSchema(doc));
      expect(issue.path).toBe('/markers/0/category');
      expect(issue.rule).toBe('schema:enum');
      expect(issue.message).toContain('location');
      expect(issue.message).toContain('npc');
    });

    it('rejects a non-boolean playerVisible', () => {
      const doc = baseDoc();
      must(doc.markers[0], 'marker').playerVisible = 'yes' as unknown as boolean;
      expect(firstIssue(validateAgainstSchema(doc)).path).toBe('/markers/0/playerVisible');
    });

    it('rejects a route with fewer than two points', () => {
      const doc = baseDoc();
      const route = must(doc.routes[0], 'route');
      route.points = [route.points[0] ?? { x: 0, y: 0 }];
      const issue = firstIssue(validateAgainstSchema(doc));
      expect(issue.path).toBe('/routes/0/points');
      expect(issue.rule).toBe('schema:minItems');
    });

    it('rejects a non-object top level (truncated/corrupt file)', () => {
      expect(validateAgainstSchema(null)).toHaveLength(1);
      expect(validateAgainstSchema([])).toHaveLength(1);
      expect(validateAgainstSchema('not json')).toHaveLength(1);
      expect(firstIssue(validateAgainstSchema(null)).message).toContain('object');
    });
  });

  describe('S3 — referential integrity', () => {
    it('rejects an orphaned Pin -> panel reference', () => {
      const doc = baseDoc();
      must(doc.markers[0], 'marker').panelIds = ['00000000-0000-4000-8000-000000000000'];
      const issues = invalidResult(doc);
      const issue = must(
        issues.find((candidate) => candidate.rule === 'integrity:orphan-marker-panel'),
        'orphan-marker-panel issue',
      );
      expect(issue.path).toBe('/markers/0/panelIds/0');
    });

    it('rejects an orphaned Pin -> Map reference', () => {
      const doc = baseDoc();
      must(doc.markers[0], 'marker').mapId = '00000000-0000-4000-8000-000000000001';
      expect(invalidResult(doc).some((issue) => issue.rule === 'integrity:orphan-marker-map')).toBe(true);
    });

    it('rejects an orphaned Event Link endpoint', () => {
      const doc = baseDoc();
      must(doc.journalLinks[0], 'link').toId = '00000000-0000-4000-8000-000000000002';
      expect(invalidResult(doc).some((issue) => issue.rule === 'integrity:orphan-link-endpoint')).toBe(true);
    });

    it('accepts an Event Link endpoint that is a Map (mirrors the core entity set)', () => {
      const doc = baseDoc();
      must(doc.journalLinks[0], 'link').toId = must(doc.maps[0], 'map').id;
      const issues = checkReferentialIntegrity(doc);
      expect(issues.some((issue) => issue.rule === 'integrity:orphan-link-endpoint')).toBe(false);
    });

    it('classifies severity like the core: duplicate-id and party current position are hard, the rest quarantine', () => {
      const doc = baseDoc();
      must(doc.markers[0], 'marker').mapId = '00000000-0000-4000-8000-000000000001';
      const ghostMap = '00000000-0000-4000-8000-000000000004';
      doc.partyPosition.mapId = ghostMap;
      must(doc.partyPosition.history[0], 'history entry').mapId = ghostMap;
      doc.panels.push(structuredClone(must(doc.panels[0], 'panel')));

      const issues = checkReferentialIntegrity(doc);
      const byRuleAndPath = new Map(
        issues.map((issue) => [`${issue.rule}@${issue.path}`, issue.severity]),
      );
      const duplicate = issues.find((issue) => issue.rule === 'integrity:duplicate-id');
      expect(duplicate?.severity).toBe('hard');
      expect(byRuleAndPath.get('integrity:orphan-party-map@/partyPosition/mapId')).toBe('hard');
      expect(byRuleAndPath.get('integrity:orphan-party-map@/partyPosition/history/0/mapId')).toBe('quarantine');
      expect(byRuleAndPath.get('integrity:orphan-marker-map@/markers/0/mapId')).toBe('quarantine');
    });

    it('rejects an orphaned Route -> Map reference', () => {
      const doc = baseDoc();
      must(doc.routes[0], 'route').mapId = '00000000-0000-4000-8000-000000000003';
      expect(invalidResult(doc).some((issue) => issue.rule === 'integrity:orphan-route-map')).toBe(true);
    });

    it('rejects an orphaned party position (and history) -> Map reference', () => {
      const doc = baseDoc();
      const ghostMap = '00000000-0000-4000-8000-000000000004';
      doc.partyPosition.mapId = ghostMap;
      must(doc.partyPosition.history[0], 'history entry').mapId = ghostMap;
      const issues = invalidResult(doc);
      expect(issues).toHaveLength(2); // current position + history entry
      expect(issues.every((issue) => issue.rule === 'integrity:orphan-party-map')).toBe(true);
    });
  });

  describe('S7 — playerVisible fail-safe', () => {
    it('reads an unset field as false (hidden, never leaked)', () => {
      const marker: { playerVisible?: boolean } = {};
      expect(isPlayerVisible(marker)).toBe(false);
      expect(isPlayerVisible({ playerVisible: false })).toBe(false);
      expect(isPlayerVisible({ playerVisible: true })).toBe(true);
    });

    it('reads a DELETED field as false and the document stays valid', () => {
      const doc = baseDoc();
      const marker = must(doc.markers[0], 'marker');
      expect(isPlayerVisible(marker)).toBe(true); // F0 Pin 1 is visible by construction
      delete marker.playerVisible;
      expect(isPlayerVisible(marker)).toBe(false);
      expect(validateCampaignDoc(doc).kind).toBe('valid');
    });

    it('never materializes a default on the load/write path (absent stays absent)', () => {
      const doc = baseDoc();
      delete must(doc.markers[0], 'marker').playerVisible;
      const result = validateCampaignDoc(doc);
      if (result.kind !== 'valid') throw new Error('absent playerVisible must be valid');
      const loaded = must(result.doc.markers[0], 'marker');
      expect('playerVisible' in loaded).toBe(false); // binding injects nothing
      expect(isPlayerVisible(loaded)).toBe(false);
    });
  });

  describe('S9 — panel visibility override (pp-00043)', () => {
    it('accepts absent, false, and true on panels (tri-state, no default)', () => {
      for (const value of [undefined, false, true] as const) {
        const doc = baseDoc();
        const panel = must(doc.panels[0], 'panel');
        if (value === undefined) delete panel.playerVisible;
        else panel.playerVisible = value;
        expect(validateCampaignDoc(doc).kind, String(value)).toBe('valid');
      }
    });

    it('rejects a non-boolean panel playerVisible', () => {
      const doc = baseDoc();
      must(doc.panels[0], 'panel').playerVisible = 'false' as unknown as boolean;
      const issues = validateAgainstSchema(doc);
      expect(firstIssue(issues).path).toBe('/panels/0/playerVisible');
    });

    it('keeps panel playerVisible out of the required list', () => {
      const doc = baseDoc();
      delete must(doc.panels[0], 'panel').playerVisible;
      expect(validateCampaignDoc(doc).kind).toBe('valid');
    });
  });

  describe('round-trip (S6: validation on load AND write)', () => {
    it('validates a serialized-valid document identically (load -> write -> load)', () => {
      const doc = baseDoc();
      const once = validateCampaignDoc(doc);
      if (once.kind !== 'valid') throw new Error('base doc must be valid');
      const serialized = JSON.parse(JSON.stringify(once.doc)) as unknown;
      const twice = validateCampaignDoc(serialized);
      if (twice.kind !== 'valid') throw new Error('round-trip must stay valid');
      expect(JSON.stringify(twice.doc)).toBe(JSON.stringify(once.doc));
    });

    it('round-trips the panel tri-state without materializing a default (S9)', () => {
      const doc = baseDoc();
      must(doc.panels[0], 'panel').playerVisible = false;
      must(doc.panels[1], 'panel').playerVisible = true;
      delete must(doc.panels[2], 'panel').playerVisible;

      const once = validateCampaignDoc(doc);
      if (once.kind !== 'valid') throw new Error('panel tri-state must be valid');
      const twice = validateCampaignDoc(JSON.parse(JSON.stringify(once.doc)) as unknown);
      if (twice.kind !== 'valid') throw new Error('panel round-trip must stay valid');

      expect(must(twice.doc.panels[0], 'panel').playerVisible).toBe(false);
      expect(must(twice.doc.panels[1], 'panel').playerVisible).toBe(true);
      expect('playerVisible' in must(twice.doc.panels[2], 'panel')).toBe(false);
    });
  });
});
