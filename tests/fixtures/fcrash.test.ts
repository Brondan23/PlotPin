import { describe, expect, it } from 'vitest';
import { parseCampaignJson } from '../../src/domain/load.js';
import { checkReferentialIntegrity, validateAgainstSchema } from '../../src/domain/schema.js';
import {
  crashFileContent,
  crashFilesystemCase,
  generateFCrashManifest,
} from './crashCases.js';

describe('F-crash manifest (pp-00016)', () => {
  it('enumerates the deterministic JSON and filesystem crash variants', () => {
    const manifest = generateFCrashManifest();
    expect(JSON.stringify(manifest)).toBe(JSON.stringify(generateFCrashManifest()));
    expect(manifest.fixture).toBe('F-crash');
    expect(manifest.jsonCases.map((crashCase) => crashCase.name)).toEqual([
      'zero-byte',
      'truncated',
      'json-null',
      'json-string',
      'non-object',
      'wrong-major-version',
      'missing-required-field',
      'valid-json-invalid-schema',
    ]);
    expect(manifest.filesystemCases.map((crashCase) => crashCase.name)).toEqual([
      'tmp-leftover',
      'stale-lock',
      'corrupted-live-file',
      'corrupted-live-and-backup',
    ]);
  });

  it('every JSON variant is rejected by the load parser by design', () => {
    for (const crashCase of generateFCrashManifest().jsonCases) {
      expect(crashCase.kind).toBe('json');
      const result = parseCampaignJson(crashCase.text);
      expect(result.kind, crashCase.name).toBe('rejected');
      if (result.kind !== 'rejected') continue;
      expect(result.issues.length, crashCase.name).toBeGreaterThan(0);
      expect(
        result.issues.every((issue) => issue.rule.length > 0 && issue.message.length > 0),
        crashCase.name,
      ).toBe(true);
    }
  });

  it('filesystem scenarios carry a valid live/backup document plus the crash artifact', () => {
    const manifest = generateFCrashManifest();

    const tmp = crashFilesystemCase(manifest, 'tmp-leftover');
    const tmpLive = crashFileContent(tmp, 'campaign.json');
    expect(parseCampaignJson(tmpLive).kind).toBe('parsed');
    expect(crashFileContent(tmp, 'campaign.json.tmp')).toContain('stale');

    const stale = crashFilesystemCase(manifest, 'stale-lock');
    const staleLive = crashFileContent(stale, 'campaign.json');
    expect(parseCampaignJson(staleLive).kind).toBe('parsed');
    const lock = JSON.parse(crashFileContent(stale, 'campaign.lock')) as Record<string, unknown>;
    expect(lock['host']).toBe('old-box');
    expect(lock['started_at']).toBe('2020-01-01T00:00:00Z');

    const corrupted = crashFilesystemCase(manifest, 'corrupted-live-file');
    expect(parseCampaignJson(crashFileContent(corrupted, 'campaign.json')).kind).toBe('rejected');
    const backup = crashFileContent(corrupted, 'campaign.json.bak');
    expect(validateAgainstSchema(JSON.parse(backup) as unknown)).toEqual([]);
    const parsedBackup = parseCampaignJson(backup);
    expect(parsedBackup.kind).toBe('parsed');
    if (parsedBackup.kind === 'parsed') {
      expect(parsedBackup.integrityIssues).toEqual([]);
      expect(checkReferentialIntegrity(parsedBackup.doc)).toEqual([]);
    }
    const meta = JSON.parse(
      crashFileContent(corrupted, 'campaign.json.bak.meta'),
    ) as Record<string, unknown>;
    expect(meta['rotatedAt']).toBe('2026-03-04T05:00:00Z');

    const bothInvalid = crashFilesystemCase(manifest, 'corrupted-live-and-backup');
    expect(parseCampaignJson(crashFileContent(bothInvalid, 'campaign.json')).kind).toBe(
      'rejected',
    );
    expect(parseCampaignJson(crashFileContent(bothInvalid, 'campaign.json.bak')).kind).toBe(
      'rejected',
    );
  });
});
