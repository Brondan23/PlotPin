/**
 * Process-level E2E cases PE1–PE10, PE14–PE16 (docs/design/persistence-testing.md).
 *
 * Path under test: production `TauriStorageClient` → real `plotpin-core` binary →
 * real disk → production loader (`parseCampaignJson`). Only the Tauri IPC
 * transport is absent.
 */
import { describe, expect, it } from 'vitest';
import { parseCampaignJson } from '../../../src/domain/load.js';
import { serializeCampaignDoc } from '../../../src/domain/serialize.js';
import { StorageError } from '../../../src/storage/errors.js';
import { generateF0 } from '../../fixtures/generateF0.js';
import { generateF2, serializeF2 } from '../../fixtures/generateF2.js';
import { crashFileContent, crashFilesystemCase, generateFCrashManifest } from '../../fixtures/crashCases.js';
import {
  campaignFileExists,
  createProbeStorageClient,
  makeCampaignDir,
  readCampaignFile,
  seedDir,
  seedFile,
} from './harness.js';

const F0 = generateF0();

function f0Text(): string {
  const result = serializeCampaignDoc(F0);
  if (result.kind !== 'serialized') throw new Error('F0 must serialize');
  return result.json;
}

/** Assert the file on disk is a campaign the real loader accepts, integrity clean. */
function expectLoadable(text: string | null): void {
  if (text === null) throw new Error('expected campaign.json to exist');
  const parsed = parseCampaignJson(text);
  if (parsed.kind !== 'parsed') {
    throw new Error(`campaign.json was rejected by the loader: ${JSON.stringify(parsed.issues)}`);
  }
  expect(parsed.integrityIssues).toEqual([]);
}

async function failureOf(run: () => Promise<unknown>): Promise<StorageError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof StorageError) return error;
    throw error;
  }
  throw new Error('expected the save to fail');
}

describe('storage seam E2E', () => {
  it('PE1 saves F0 into an empty folder and the loader reads it back', async () => {
    const dir = makeCampaignDir();
    const json = f0Text();
    const receipt = await createProbeStorageClient().save(dir, json);

    expect(readCampaignFile(dir)).toBe(json);
    expectLoadable(readCampaignFile(dir));
    expect(receipt.bytes).toBe(Buffer.byteLength(json, 'utf8'));
    expect(receipt.previousBakAt).toBeNull();
  });

  it('PE2 overwrites and rotates the previous live file into .bak', async () => {
    const dir = makeCampaignDir();
    const client = createProbeStorageClient();
    const first = f0Text();
    await client.save(dir, first);

    const second = first.replace('"name": "F0', '"name": "F0b');
    const receipt = await client.save(dir, second);

    expect(readCampaignFile(dir)).toBe(second);
    expect(readCampaignFile(dir, 'campaign.json.bak')).toBe(first);
    expect(receipt.previousBakAt).not.toBeNull();
    expectLoadable(readCampaignFile(dir));

    const meta = JSON.parse(readCampaignFile(dir, 'campaign.json.bak.meta') ?? '{}') as Record<
      string,
      unknown
    >;
    expect(meta['previousSize']).toBe(Buffer.byteLength(first, 'utf8'));
    expect(typeof meta['rotatedAt']).toBe('string');
  });

  it('PE3 accepts a schema-valid but integrity-invalid document (the TS guard owns S3)', async () => {
    // Documents D5: the core re-validates the schema only; referential integrity is
    // the TypeScript writer guard's job (SV3). A dangling panelId is schema-legal.
    const dir = makeCampaignDir();
    const json = f0Text().replace(
      /"panelIds": \[[^\]]*\]/,
      '"panelIds": ["00000000-0000-4000-8000-000000000000"]',
    );
    await createProbeStorageClient().save(dir, json);

    const parsed = parseCampaignJson(readCampaignFile(dir) ?? '');
    expect(parsed.kind).toBe('parsed');
    if (parsed.kind !== 'parsed') throw new Error('expected a parsed document');
    expect(parsed.integrityIssues.length).toBeGreaterThan(0);
  });

  it('PE4 rejects every F-crash JSON case as SchemaRejected and leaves the folder unchanged', async () => {
    for (const crashCase of generateFCrashManifest().jsonCases) {
      const dir = makeCampaignDir();
      const error = await failureOf(() => createProbeStorageClient().save(dir, crashCase.text));

      expect(error.failure.kind).toBe('SchemaRejected');
      expect(campaignFileExists(dir, 'campaign.json')).toBe(false);
      expect(campaignFileExists(dir, 'campaign.json.tmp')).toBe(false);
    }
  });

  it('PE5 rejects a traversal imagePath as InvalidPath', async () => {
    const dir = makeCampaignDir();
    const json = f0Text().replace(/"imagePath": "[^"]*"/, '"imagePath": "../../etc/passwd"');
    const error = await failureOf(() => createProbeStorageClient().save(dir, json));

    expect(error.failure.kind).toBe('InvalidPath');
    expect(campaignFileExists(dir, 'campaign.json')).toBe(false);
  });

  it('PE6 rejects a missing campaign folder', async () => {
    const dir = makeCampaignDir();
    const error = await failureOf(() =>
      createProbeStorageClient().save(`${dir}/does-not-exist`, f0Text()),
    );
    expect(error.failure.kind).toBe('InvalidPath');
  });

  it('PE7 rejects a campaign folder that is a file', async () => {
    const dir = makeCampaignDir();
    seedFile(dir, 'not-a-folder', 'x');
    const error = await failureOf(() =>
      createProbeStorageClient().save(`${dir}/not-a-folder`, f0Text()),
    );
    expect(error.failure.kind).toBe('InvalidPath');
  });

  it('PE8 reports IoFailure when the live path is occupied by a directory', async () => {
    const dir = makeCampaignDir();
    // A directory at the live path makes the pipeline fail deterministically, with
    // no permission tricks and no root-dependent behaviour.
    seedDir(dir, 'campaign.json');

    const error = await failureOf(() => createProbeStorageClient().save(dir, f0Text()));
    expect(error.failure.kind).toBe('IoFailure');
    if (error.failure.kind !== 'IoFailure') throw new Error('expected IoFailure');
    expect(error.failure.op).toBeTruthy();
    expect(campaignFileExists(dir, 'campaign.json')).toBe(false);
  });

  it('PE9 cleans a pre-seeded stale tmp file and saves', async () => {
    const dir = makeCampaignDir();
    const tmpScenario = crashFilesystemCase(generateFCrashManifest(), 'tmp-leftover');
    seedFile(dir, 'campaign.json.tmp', crashFileContent(tmpScenario, 'campaign.json.tmp'));

    await createProbeStorageClient().save(dir, f0Text());
    expect(readCampaignFile(dir)).toBe(f0Text());
    expect(campaignFileExists(dir, 'campaign.json.tmp')).toBe(false);
  });

  it('PE10 preserves unknown fields and an absent playerVisible verbatim', async () => {
    const dir = makeCampaignDir();
    const json = f0Text()
      .replace('"schemaVersion": 1', '"schemaVersion": 1, "x-extra": { "kept": [1, 2] }')
      .replace(/,?\s*"playerVisible": (true|false)/g, '');

    expect(json).toContain('x-extra');
    await createProbeStorageClient().save(dir, json);

    const written = readCampaignFile(dir) ?? '';
    expect(written).toBe(json);
    expect(written).toContain('x-extra');
    expect(written).not.toContain('playerVisible');
  });

  it('PE14 saves and reloads an F2-scale campaign (smoke, no perf gate)', async () => {
    const dir = makeCampaignDir();
    const json = serializeF2(generateF2());
    const started = performance.now();

    const receipt = await createProbeStorageClient().save(dir, json);
    const durationMs = performance.now() - started;

    expect(receipt.bytes).toBe(Buffer.byteLength(json, 'utf8'));
    expectLoadable(readCampaignFile(dir));
    expect(durationMs).toBeGreaterThan(0);
  }, 120_000);

  it('PE15 round-trips unicode, emoji and markdown bodies byte-for-byte', async () => {
    const dir = makeCampaignDir();
    const doc = generateF0();
    const panels = doc.panels.map((panel, index) =>
      index === 0
        ? { ...panel, bodyMarkdown: 'Zeile 1\r\nZeile 2 🎲 — Übersicht\r\n\r\n> *Zitat*' }
        : panel,
    );
    const result = serializeCampaignDoc({ ...doc, panels });
    if (result.kind !== 'serialized') throw new Error('expected the document to serialize');

    await createProbeStorageClient().save(dir, result.json);
    expect(readCampaignFile(dir)).toBe(result.json);
    expectLoadable(readCampaignFile(dir));
  });

  it('PE16 preserves the S9 panel tri-state through the atomic write path', async () => {
    const dir = makeCampaignDir();
    const doc = generateF0();
    // F0 panels carry no flag (absent). Force one false, mark one true, leave
    // the rest absent — the write path must keep all three states verbatim.
    const panels = doc.panels.map((panel, index) => {
      if (index === 0) return { ...panel, playerVisible: false };
      if (index === 1) return { ...panel, playerVisible: true };
      return panel;
    });
    const result = serializeCampaignDoc({ ...doc, panels });
    if (result.kind !== 'serialized') throw new Error('expected the document to serialize');

    await createProbeStorageClient().save(dir, result.json);
    expect(readCampaignFile(dir)).toBe(result.json);

    const written = readCampaignFile(dir);
    if (written === null) throw new Error('expected campaign.json to exist');
    const parsed = parseCampaignJson(written);
    if (parsed.kind !== 'parsed') throw new Error('written campaign.json must load');

    const [first, second, third] = parsed.doc.panels;
    expect(first?.playerVisible).toBe(false);
    expect(second?.playerVisible).toBe(true);
    expect(third !== undefined && 'playerVisible' in third).toBe(false);
  });
});
