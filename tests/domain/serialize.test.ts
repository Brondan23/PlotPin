import { describe, expect, it } from 'vitest';
import { isPlayerVisible, type CampaignDoc } from '../../src/domain/campaign.js';
import { validateCampaignDoc, type ValidationIssue } from '../../src/domain/schema.js';
import { serializeCampaignDoc } from '../../src/domain/serialize.js';
import { generateF0, serializeF0 } from '../fixtures/generateF0.js';
import { generateF1 } from '../fixtures/generateF1.js';
import { must } from '../fixtures/shared.js';

function invalidIssues(doc: unknown): readonly ValidationIssue[] {
  const result = serializeCampaignDoc(doc);
  if (result.kind !== 'invalid') throw new Error('expected the document to be refused');
  return result.issues;
}

describe('campaign writer guard (pp-00011)', () => {
  it('serializes a valid document that validates again on reparse', () => {
    const result = serializeCampaignDoc(generateF0());
    expect(result.kind).toBe('serialized');
    if (result.kind !== 'serialized') throw new Error('F0 must serialize');

    const reparsed = JSON.parse(result.json) as unknown;
    expect(validateCampaignDoc(reparsed).kind).toBe('valid');
    expect(result.json.endsWith('\n')).toBe(true);
  });

  it('refuses a document with a missing required field', () => {
    const json = JSON.parse(serializeF0(generateF0())) as Record<string, unknown>;
    const markers = json['markers'];
    if (!Array.isArray(markers)) throw new Error('expected a markers array');
    const firstMarker = markers[0] as Record<string, unknown> | undefined;
    if (firstMarker === undefined) throw new Error('expected a marker');
    delete firstMarker['geometry'];

    const issue = must(invalidIssues(json)[0], 'missing geometry issue');
    expect(issue.path).toBe('/markers/0');
    expect(issue.message).toContain('geometry');
  });

  it('refuses an unknown future major schemaVersion', () => {
    const doc = generateF0();
    doc.schemaVersion = 2 as unknown as CampaignDoc['schemaVersion'];

    const issue = must(invalidIssues(doc)[0], 'schemaVersion issue');
    expect(issue.path).toBe('/schemaVersion');
    expect(issue.message).toContain('schemaVersion');
  });

  it('refuses malformed geometry', () => {
    const doc = generateF0();
    must(doc.markers[0], 'marker').geometry = {
      type: 'polygon',
    } as unknown as CampaignDoc['markers'][number]['geometry'];

    const issues = invalidIssues(doc);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((issue) => issue.path === '/markers/0/geometry')).toBe(true);
  });

  it('refuses orphaned references (strict writer path)', () => {
    const issues = invalidIssues(generateF1());
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((issue) => issue.rule.startsWith('integrity:'))).toBe(true);
  });

  it.each([null, [], 'not a campaign'])('refuses a non-object document: %s', (doc) => {
    const issues = invalidIssues(doc);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((issue) => issue.message.length > 0)).toBe(true);
  });

  it('preserves unknown fields through validation and serialization', () => {
    const json = JSON.parse(serializeF0(generateF0())) as Record<string, unknown>;
    json['x-top-level'] = 'kept';
    const markers = json['markers'];
    if (!Array.isArray(markers)) throw new Error('expected a markers array');
    const firstMarker = markers[0] as Record<string, unknown> | undefined;
    if (firstMarker === undefined) throw new Error('expected a marker');
    firstMarker['x-legacy-status'] = 'active';

    const result = serializeCampaignDoc(json);
    if (result.kind !== 'serialized') throw new Error('unknown fields are valid under S1');
    const output = JSON.parse(result.json) as Record<string, unknown>;
    expect(output['x-top-level']).toBe('kept');
    const outputMarkers = output['markers'] as Record<string, unknown>[];
    expect(must(outputMarkers[0], 'serialized marker')['x-legacy-status']).toBe('active');
  });

  it('does not materialize a deleted playerVisible (S7)', () => {
    const doc = generateF0();
    delete must(doc.markers[0], 'marker').playerVisible;

    const result = serializeCampaignDoc(doc);
    if (result.kind !== 'serialized') throw new Error('absent playerVisible is valid');
    const output = JSON.parse(result.json) as { markers: Array<Record<string, unknown>> };
    const marker = must(output.markers[0], 'serialized marker');
    expect('playerVisible' in marker).toBe(false);
    expect(isPlayerVisible(marker)).toBe(false);
  });

  it('preserves explicit panel playerVisible false and true (S9, no default)', () => {
    const doc = generateF0();
    must(doc.panels[0], 'panel').playerVisible = false;
    must(doc.panels[1], 'panel').playerVisible = true;

    const result = serializeCampaignDoc(doc);
    if (result.kind !== 'serialized') throw new Error('panel playerVisible is valid');
    const output = JSON.parse(result.json) as { panels: Array<Record<string, unknown>> };
    expect(must(output.panels[0], 'serialized panel').playerVisible).toBe(false);
    expect(must(output.panels[1], 'serialized panel').playerVisible).toBe(true);
  });

  it('does not materialize a panel playerVisible default (S9)', () => {
    const doc = generateF0();
    delete must(doc.panels[0], 'panel').playerVisible;

    const result = serializeCampaignDoc(doc);
    if (result.kind !== 'serialized') throw new Error('absent panel playerVisible is valid');
    const output = JSON.parse(result.json) as { panels: Array<Record<string, unknown>> };
    const panel = must(output.panels[0], 'serialized panel');
    expect('playerVisible' in panel).toBe(false);
  });

  it('does not mutate the input document', () => {
    const doc = generateF0();
    const before = JSON.stringify(doc);
    serializeCampaignDoc(doc);
    expect(JSON.stringify(doc)).toBe(before);
  });
});
