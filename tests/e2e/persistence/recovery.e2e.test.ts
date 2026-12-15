/**
 * Process-level recovery cases RE1–RE10 (docs/design/persistence-testing.md).
 *
 * Path under test: production `TauriStorageClient` → real `plotpin-core` binary →
 * real disk → production domain loader. These cases prove INV-3 end to end: every
 * recovery event leaves a report entry and every byte of evidence survives.
 */
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCampaignJson } from '../../../src/domain/load.js';
import { serializeCampaignDoc } from '../../../src/domain/serialize.js';
import {
  crashFileContent,
  crashFilesystemCase,
  generateFCrashManifest,
  type CrashFilesystemCase,
} from '../../fixtures/crashCases.js';
import { generateF0 } from '../../fixtures/generateF0.js';
import { generateF1, serializeF1 } from '../../fixtures/generateF1.js';
import {
  campaignFileExists,
  createProbeStorageClient,
  makeCampaignDir,
  readCampaignFile,
  seedFile,
} from './harness.js';

const F0 = generateF0();

function f0Text(): string {
  const result = serializeCampaignDoc(F0);
  if (result.kind !== 'serialized') throw new Error('F0 must serialize');
  return result.json;
}

const F1_TEXT = serializeF1(generateF1());
const CRASH = generateFCrashManifest();

function seedCrashFiles(dir: string, scenario: CrashFilesystemCase): void {
  for (const file of scenario.files) seedFile(dir, file.name, file.content);
}

function seedCorruptedLive(dir: string): CrashFilesystemCase {
  const corrupted = crashFilesystemCase(CRASH, 'corrupted-live-file');
  seedCrashFiles(dir, corrupted);
  return corrupted;
}

function corruptFiles(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.startsWith('campaign.json.corrupt-'));
}

function report(dir: string): string {
  return readCampaignFile(dir, 'campaign.recovery-report.md') ?? '';
}

function parseSanitized(text: string): void {
  const parsed = parseCampaignJson(text);
  if (parsed.kind !== 'parsed') {
    throw new Error(`sanitized campaign was rejected: ${JSON.stringify(parsed.issues)}`);
  }
  expect(parsed.integrityIssues).toEqual([]);
}

describe('storage seam recovery E2E', () => {
  it('RE1 a corrupt live file with a valid backup is recoverable and writes a report', async () => {
    const dir = makeCampaignDir();
    const corrupted = seedCorruptedLive(dir);

    const outcome = await createProbeStorageClient().load(dir);

    expect(outcome.kind).toBe('recoverable');
    if (outcome.kind !== 'recoverable') throw new Error('expected recoverable');
    expect(outcome.liveError).toContain('could not be parsed');
    expect(outcome.bakRotatedAt).toBe('2026-03-04T05:00:00Z');
    expect(outcome.lock.state).toBe('none');
    expect(readCampaignFile(dir)).toBe(crashFileContent(corrupted, 'campaign.json'));
    expect(report(dir)).toContain('Recovery Mode');
    expect(corruptFiles(dir)).toEqual([]);
  });

  it('RE2 both files invalid enters Safe Mode and leaves the campaign bytes untouched', async () => {
    const dir = makeCampaignDir();
    const bothInvalid = crashFilesystemCase(CRASH, 'corrupted-live-and-backup');
    seedCrashFiles(dir, bothInvalid);
    const live = crashFileContent(bothInvalid, 'campaign.json');
    const backup = crashFileContent(bothInvalid, 'campaign.json.bak');

    const outcome = await createProbeStorageClient().load(dir);

    expect(outcome.kind).toBe('safeMode');
    if (outcome.kind !== 'safeMode') throw new Error('expected safe mode');
    expect(outcome.rawLive).toBe(live);
    expect(outcome.bakError).toContain('could not be parsed');
    expect(readCampaignFile(dir)).toBe(live);
    expect(readCampaignFile(dir, 'campaign.json.bak')).toBe(backup);
    expect(corruptFiles(dir)).toEqual([]);
    expect(report(dir)).toContain('Safe Mode');
  });

  it('RE3 restore preserves the corrupt live file and commits the backup', async () => {
    const dir = makeCampaignDir();
    const corrupted = seedCorruptedLive(dir);
    const bak = crashFileContent(corrupted, 'campaign.json.bak');

    const receipt = await createProbeStorageClient().restoreBackup(dir);

    expect(receipt.corruptFile).not.toBeNull();
    if (receipt.corruptFile === null) throw new Error('expected evidence file');
    expect(readCampaignFile(dir)).toBe(bak);
    expect(readCampaignFile(dir, receipt.corruptFile)).toBe(
      crashFileContent(corrupted, 'campaign.json'),
    );
    const written = report(dir);
    expect(written).toContain('Backup restored');
    expect(written).toContain(receipt.corruptFile);
    expect(written.indexOf('Backup restore started')).toBeGreaterThanOrEqual(0);
    expect(written.indexOf('Backup restored')).toBeGreaterThan(
      written.indexOf('Backup restore started'),
    );

    const reloaded = await createProbeStorageClient().load(dir);
    expect(reloaded.kind).toBe('loaded');
    if (reloaded.kind !== 'loaded') throw new Error('expected loaded');
    parseSanitized(reloaded.json);
  });

  it('RE4 F1 orphan references are quarantined, reported and hydratable', async () => {
    const dir = makeCampaignDir();
    seedFile(dir, 'campaign.json', F1_TEXT);

    const outcome = await createProbeStorageClient().load(dir);

    expect(outcome.kind).toBe('loaded');
    if (outcome.kind !== 'loaded') throw new Error('expected loaded');
    expect(outcome.warnings.length).toBeGreaterThan(0);
    expect(outcome.warnings.join('\n')).toContain('integrity:orphan-');
    parseSanitized(outcome.json);

    const written = report(dir);
    expect(written).toContain('Orphaned references quarantined');
    expect(written).toContain('disposition:');
    // Load never rewrites the live file; the report is the only new byte.
    expect(readCampaignFile(dir)).toBe(F1_TEXT);
  });

  it('RE5 saving over an invalid live file preserves it and keeps the proven backup', async () => {
    const dir = makeCampaignDir();
    const corrupted = seedCorruptedLive(dir);
    const bak = crashFileContent(corrupted, 'campaign.json.bak');

    const next = f0Text().replace('"name": "F0', '"name": "F0b');
    const receipt = await createProbeStorageClient().save(dir, next);

    expect(readCampaignFile(dir)).toBe(next);
    expect(readCampaignFile(dir, 'campaign.json.bak')).toBe(bak);
    expect(receipt.previousBakAt).toBeNull();
    const corrupt = corruptFiles(dir);
    expect(corrupt).toHaveLength(1);
    expect(readCampaignFile(dir, corrupt[0] ?? '')).toBe(
      crashFileContent(corrupted, 'campaign.json'),
    );
    expect(report(dir)).toContain('Invalid live file kept as evidence before save');
  });

  it('RE6 a stale lock is reported and never modified by load', async () => {
    const dir = makeCampaignDir();
    const stale = crashFilesystemCase(CRASH, 'stale-lock');
    seedCrashFiles(dir, stale);
    const lock = crashFileContent(stale, 'campaign.lock');

    const outcome = await createProbeStorageClient().load(dir);

    expect(outcome.kind).toBe('loaded');
    if (outcome.kind !== 'loaded') throw new Error('expected loaded');
    expect(outcome.lock.state).toBe('stale');
    expect(campaignFileExists(dir, 'campaign.lock')).toBe(true);
    expect(readCampaignFile(dir, 'campaign.lock')).toBe(lock);
  });

  it('RE7 a live lock is reported and never taken over by load', async () => {
    const dir = makeCampaignDir();
    seedFile(dir, 'campaign.json', f0Text());
    const now = new Date().toISOString();
    const lock = `{"host":"gm-box","pid":4242,"started_at":"${now}","last_heartbeat":"${now}","token":"t"}`;
    seedFile(dir, 'campaign.lock', lock);

    const outcome = await createProbeStorageClient().load(dir);

    expect(outcome.kind).toBe('loaded');
    if (outcome.kind !== 'loaded') throw new Error('expected loaded');
    expect(outcome.lock).toMatchObject({ state: 'live', host: 'gm-box', pid: 4242 });
    expect(readCampaignFile(dir, 'campaign.lock')).toBe(lock);
  });

  it('RE8 a stray tmp is noted in the report and ignored by load', async () => {
    const dir = makeCampaignDir();
    const tmp = crashFilesystemCase(CRASH, 'tmp-leftover');
    seedCrashFiles(dir, tmp);

    const outcome = await createProbeStorageClient().load(dir);

    expect(outcome.kind).toBe('loaded');
    expect(report(dir)).toContain('Stray temporary file');
    expect(readCampaignFile(dir, 'campaign.json.tmp')).toBe(
      crashFileContent(tmp, 'campaign.json.tmp'),
    );

    await createProbeStorageClient().save(dir, f0Text());
    expect(campaignFileExists(dir, 'campaign.json.tmp')).toBe(false);
  });

  it('RE9 duplicate ids are a hard failure and fall back to the backup', async () => {
    const dir = makeCampaignDir();
    const duplicate = JSON.parse(f0Text()) as { maps: Array<{ id: string }>; markers: Array<{ id: string }> };
    const mapId = duplicate.maps[0]?.id;
    if (mapId === undefined) throw new Error('F0 shape');
    const firstMarker = duplicate.markers[0];
    if (firstMarker === undefined) throw new Error('F0 shape');
    duplicate.markers[0] = { ...firstMarker, id: mapId };
    seedFile(dir, 'campaign.json', JSON.stringify(duplicate));
    seedFile(dir, 'campaign.json.bak', f0Text());

    const outcome = await createProbeStorageClient().load(dir);

    expect(outcome.kind).toBe('recoverable');
    if (outcome.kind !== 'recoverable') throw new Error('expected recoverable');
    expect(outcome.liveError).toContain('duplicate-id');
  });

  it('RE10 a missing live file and backup enters Safe Mode with nothing to show', async () => {
    const dir = makeCampaignDir();

    const outcome = await createProbeStorageClient().load(dir);

    expect(outcome.kind).toBe('safeMode');
    if (outcome.kind !== 'safeMode') throw new Error('expected safe mode');
    expect(outcome.rawLive).toBeNull();
    expect(campaignFileExists(dir, 'campaign.json')).toBe(false);
    expect(campaignFileExists(dir, 'campaign.json.bak')).toBe(false);
    expect(report(dir)).toContain('Safe Mode');

    // No blank Campaign may be booted over the (empty) folder.
    const files = readdirSync(dir);
    expect(files).toEqual(['campaign.recovery-report.md']);
  });
});
