/**
 * INV-1 crash cases PE11–PE13 (docs/design/persistence-testing.md).
 *
 * Each case kills a real process at a real pipeline boundary with `abort()`. No
 * failure is simulated here: the parent test only observes the files that survived.
 */
import { describe, expect, it } from 'vitest';
import { parseCampaignJson } from '../../../src/domain/load.js';
import { serializeCampaignDoc } from '../../../src/domain/serialize.js';
import { generateF0 } from '../../fixtures/generateF0.js';
import {
  campaignFileExists,
  crashSave,
  createProbeStorageClient,
  makeCampaignDir,
  probeBoundaries,
  readCampaignFile,
  seedFile,
} from './harness.js';

function f0Text(): string {
  const result = serializeCampaignDoc(generateF0());
  if (result.kind !== 'serialized') throw new Error('F0 must serialize');
  return result.json;
}

/** Boundaries that only execute when a previous live file exists. */
function needsLiveFile(boundary: string): boolean {
  return boundary === 'copy-live-to-bak' || boundary === 'write-bak-meta';
}

/** A campaign the real loader accepts with no integrity issues. */
function expectLoadable(text: string): void {
  const parsed = parseCampaignJson(text);
  if (parsed.kind !== 'parsed') {
    throw new Error(`surviving campaign.json was rejected: ${JSON.stringify(parsed.issues)}`);
  }
  expect(parsed.integrityIssues).toEqual([]);
}

describe('INV-1 crash matrix', () => {
  it('PE11 every boundary leaves the old or the new complete campaign', async () => {
    const boundaries = probeBoundaries();
    expect(boundaries.length).toBeGreaterThan(0);

    const oldText = f0Text();
    const newText = oldText.replace('"name": "F0', '"name": "F0-new');
    expect(newText).not.toBe(oldText);

    for (const boundary of boundaries) {
      // With a previous live file: the live file must survive intact either way.
      const withLive = makeCampaignDir();
      seedFile(withLive, 'campaign.json', oldText);
      const runWithLive = await crashSave(withLive, newText, boundary);
      expect(runWithLive.crashed, `boundary ${boundary} must abort the process`).toBe(true);

      const live = readCampaignFile(withLive);
      expect(live, `boundary ${boundary} must leave a live file`).not.toBeNull();
      expect([oldText, newText]).toContain(live);
      expectLoadable(live ?? '');

      // From an empty folder: either no live file, or the new one complete.
      const empty = makeCampaignDir();
      const runEmpty = await crashSave(empty, newText, boundary);

      if (needsLiveFile(boundary)) {
        // These steps never execute without a previous live file, so the probe
        // reports the miss instead of aborting. Assert that honestly.
        expect(runEmpty.crashed, `${boundary} cannot run without a live file`).toBe(false);
      } else {
        expect(runEmpty.crashed, `boundary ${boundary} must abort the process`).toBe(true);
      }

      const fresh = readCampaignFile(empty);
      if (fresh !== null) {
        expect(fresh).toBe(newText);
        expectLoadable(fresh);
      }
    }
  }, 120_000);

  it('PE12 the matrix covers both outcomes', async () => {
    const boundaries = probeBoundaries();
    const oldText = f0Text();
    const newText = oldText.replace('"name": "F0', '"name": "F0-new');

    const outcomes = new Set<'old' | 'new'>();

    for (const boundary of boundaries) {
      const dir = makeCampaignDir();
      seedFile(dir, 'campaign.json', oldText);
      await crashSave(dir, newText, boundary);

      const live = readCampaignFile(dir);
      if (live === oldText) outcomes.add('old');
      else if (live === newText) outcomes.add('new');
      else throw new Error(`boundary ${boundary} left an unexpected live file`);
    }

    expect(outcomes).toEqual(new Set(['old', 'new']));
  }, 120_000);

  it('PE13 a normal save succeeds after a crash and leaves no stale tmp', async () => {
    const boundary = probeBoundaries()[0];
    if (boundary === undefined) throw new Error('the probe must report boundaries');

    const dir = makeCampaignDir();
    const json = f0Text();
    await crashSave(dir, json, boundary);

    const receipt = await createProbeStorageClient().save(dir, json);
    expect(receipt.bytes).toBe(Buffer.byteLength(json, 'utf8'));
    expect(readCampaignFile(dir)).toBe(json);
    expect(campaignFileExists(dir, 'campaign.json.tmp')).toBe(false);
  }, 60_000);
});
