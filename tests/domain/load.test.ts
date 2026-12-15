import { describe, expect, it } from 'vitest';
import { isPlayerVisible, type CampaignDoc } from '../../src/domain/campaign.js';
import { parseCampaignJson } from '../../src/domain/load.js';
import type { ValidationIssue } from '../../src/domain/schema.js';
import {
  crashJsonCase,
  generateFCrashManifest,
} from '../fixtures/crashCases.js';
import { generateF0, serializeF0 } from '../fixtures/generateF0.js';
import { F1_PLANTED, generateF1, serializeF1 } from '../fixtures/generateF1.js';
import { must } from '../fixtures/shared.js';

function rejectedIssues(text: string): readonly ValidationIssue[] {
  const result = parseCampaignJson(text);
  if (result.kind !== 'rejected') throw new Error('expected the document to be rejected');
  return result.issues;
}

describe('campaign parse stage (pp-00011)', () => {
  it('parses F0 cleanly with no integrity issues', () => {
    const result = parseCampaignJson(serializeF0(generateF0()));
    expect(result.kind).toBe('parsed');
    if (result.kind !== 'parsed') throw new Error('F0 must parse');
    expect(result.integrityIssues).toEqual([]);
    expect(result.doc.markers).toHaveLength(5);
  });

  it('parses F1 as schema-valid and surfaces exactly the planted integrity issues', () => {
    const result = parseCampaignJson(serializeF1(generateF1()));
    expect(result.kind).toBe('parsed');
    if (result.kind !== 'parsed') throw new Error('F1 must parse at schema level');

    expect(result.integrityIssues).toHaveLength(3);
    const rules = new Set(result.integrityIssues.map((issue) => issue.rule));
    expect(rules).toEqual(new Set(Object.keys(F1_PLANTED.integrity)));
  });

  it('preserves unknown top-level and per-Pin fields (S1 forward compatibility)', () => {
    const json = JSON.parse(serializeF0(generateF0())) as Record<string, unknown>;
    json['x-top-level'] = 'kept';
    const markers = json['markers'];
    if (!Array.isArray(markers)) throw new Error('expected a markers array');
    const firstMarker = markers[0] as Record<string, unknown> | undefined;
    if (firstMarker === undefined) throw new Error('expected a marker');
    firstMarker['x-legacy-status'] = 'active';

    const result = parseCampaignJson(JSON.stringify(json));
    if (result.kind !== 'parsed') throw new Error('document with unknown fields must parse');

    const parsed = result.doc as unknown as Record<string, unknown>;
    expect(parsed['x-top-level']).toBe('kept');
    const parsedMarkers = parsed['markers'] as Record<string, unknown>[];
    expect(must(parsedMarkers[0], 'parsed marker')['x-legacy-status']).toBe('active');
  });

  it('keeps a deleted playerVisible absent and reads it as false (S7)', () => {
    const doc = generateF0();
    const marker = must(doc.markers[0], 'marker');
    delete marker.playerVisible;

    const result = parseCampaignJson(serializeF0(doc));
    if (result.kind !== 'parsed') throw new Error('absent playerVisible must parse');

    const loaded = must(result.doc.markers[0], 'loaded marker');
    expect('playerVisible' in loaded).toBe(false);
    expect(isPlayerVisible(loaded)).toBe(false);
  });

  it('rejects an unknown future major schemaVersion with a readable message', () => {
    const doc = generateF0();
    doc.schemaVersion = 2 as unknown as CampaignDoc['schemaVersion'];

    const issue = must(rejectedIssues(serializeF0(doc))[0], 'schemaVersion issue');
    expect(issue.path).toBe('/schemaVersion');
    expect(issue.message).toContain('schemaVersion');
    expect(issue.message).toContain('1');
  });

  it('rejects a missing required field with the field name in the message', () => {
    const json = JSON.parse(serializeF0(generateF0())) as Record<string, unknown>;
    delete json['markers'];

    const issue = must(rejectedIssues(JSON.stringify(json))[0], 'missing markers issue');
    expect(issue.path).toBe('');
    expect(issue.message).toContain('markers');
  });

  it('rejects malformed geometry at the geometry node', () => {
    const doc = generateF0();
    must(doc.markers[0], 'marker').geometry = {
      type: 'polygon',
    } as unknown as CampaignDoc['markers'][number]['geometry'];

    const issues = rejectedIssues(serializeF0(doc));
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((issue) => issue.path === '/markers/0/geometry')).toBe(true);
    expect(issues.every((issue) => issue.message.length > 0)).toBe(true);
  });

  it('rejects malformed JSON with a parse issue instead of throwing', () => {
    const truncated = crashJsonCase(generateFCrashManifest(), 'truncated');
    const issue = must(rejectedIssues(truncated.text)[0], 'parse issue');
    expect(issue.rule).toBe('parse:json');
    expect(issue.message).toContain('JSON');
  });

  it.each(['json-null', 'json-string', 'non-object'] as const)(
    'rejects non-object JSON case %s without throwing',
    (name) => {
      const crashCase = crashJsonCase(generateFCrashManifest(), name);
      const parse = (): ReturnType<typeof parseCampaignJson> =>
        parseCampaignJson(crashCase.text);
      expect(parse).not.toThrow();
      const result = parse();
      expect(result.kind).toBe('rejected');
      if (result.kind !== 'rejected') return;
      expect(result.issues.length).toBeGreaterThan(0);
    },
  );

  for (const crashCase of generateFCrashManifest().jsonCases) {
    it(`rejects F-crash JSON case "${crashCase.name}" cleanly`, () => {
      const result = parseCampaignJson(crashCase.text);
      expect(result.kind).toBe('rejected');
      if (result.kind !== 'rejected') return;
      expect(result.issues.length).toBeGreaterThan(0);
      for (const issue of result.issues) {
        expect(issue.rule.length).toBeGreaterThan(0);
        expect(issue.message.length).toBeGreaterThan(0);
      }
    });
  }
});
