/**
 * F-crash fixture manifest (Tech Spec v1.1 §8, pp-00011/pp-00016).
 *
 * The manifest is the single deterministic enumeration of the F-crash class,
 * derived from the seeded F0 document. It covers both:
 * - JSON cases rejected by the load/save validation boundary by design
 *   (zero-byte, truncated, non-object/null/string, wrong major, missing required
 *   field, valid JSON that fails the frozen schema); and
 * - filesystem artifact scenarios seeded into a campaign folder before the
 *   real persistence core runs (stale tmp leftover, stale lock, corrupted live
 *   file with a proven backup + rotation metadata, and both files malformed
 *   for Safe Mode).
 *
 * Same seed => identical manifest and artifact bytes. Tests consume the manifest
 * directly instead of recreating crash payloads inline.
 */
import { F0_DEFAULT_SEED, generateF0, serializeF0 } from './generateF0.js';
import { must } from './shared.js';

export type CrashJsonCaseName =
  | 'zero-byte'
  | 'truncated'
  | 'json-null'
  | 'json-string'
  | 'non-object'
  | 'wrong-major-version'
  | 'missing-required-field'
  | 'valid-json-invalid-schema';

export type CrashFilesystemCaseName =
  | 'tmp-leftover'
  | 'stale-lock'
  | 'corrupted-live-file'
  | 'corrupted-live-and-backup';

export type CrashArtifactName =
  | 'campaign.json'
  | 'campaign.json.tmp'
  | 'campaign.lock'
  | 'campaign.json.bak'
  | 'campaign.json.bak.meta';

export interface CrashJsonCase {
  readonly kind: 'json';
  readonly name: CrashJsonCaseName;
  readonly description: string;
  readonly text: string;
}

export interface CrashFile {
  readonly name: CrashArtifactName;
  readonly content: string;
}

export interface CrashFilesystemCase {
  readonly kind: 'filesystem';
  readonly name: CrashFilesystemCaseName;
  readonly description: string;
  readonly files: readonly CrashFile[];
}

export interface FCrashManifest {
  readonly fixture: 'F-crash';
  readonly seed: number;
  readonly jsonCases: readonly CrashJsonCase[];
  readonly filesystemCases: readonly CrashFilesystemCase[];
}

function createJsonCases(
  f0Text: string,
  f0: Record<string, unknown>,
): CrashJsonCase[] {
  const missingRequired = { ...f0 };
  delete missingRequired['markers'];
  const wrongMajorVersion = { ...f0, schemaVersion: 2 };
  const meta = f0['meta'] as Record<string, unknown>;
  const invalidMeta = { ...f0, meta: { ...meta, name: '' } };

  return [
    {
      kind: 'json',
      name: 'zero-byte',
      description: 'empty campaign file',
      text: '',
    },
    {
      kind: 'json',
      name: 'truncated',
      description: 'first half of a valid F0 document (malformed JSON)',
      text: f0Text.slice(0, Math.floor(f0Text.length / 2)),
    },
    {
      kind: 'json',
      name: 'json-null',
      description: 'valid JSON null instead of an object',
      text: 'null',
    },
    {
      kind: 'json',
      name: 'json-string',
      description: 'valid JSON string instead of an object',
      text: '"not a campaign"',
    },
    {
      kind: 'json',
      name: 'non-object',
      description: 'valid JSON array instead of an object',
      text: JSON.stringify([f0]),
    },
    {
      kind: 'json',
      name: 'wrong-major-version',
      description: 'schemaVersion 2 (unsupported future major)',
      text: JSON.stringify(wrongMajorVersion),
    },
    {
      kind: 'json',
      name: 'missing-required-field',
      description: 'F0 without the required markers array',
      text: JSON.stringify(missingRequired),
    },
    {
      kind: 'json',
      name: 'valid-json-invalid-schema',
      description: 'valid JSON whose meta.name violates the frozen schema',
      text: JSON.stringify(invalidMeta),
    },
  ];
}

function createFilesystemCases(f0Text: string): CrashFilesystemCase[] {
  const staleLock = JSON.stringify({
    host: 'old-box',
    pid: 1,
    started_at: '2020-01-01T00:00:00Z',
    last_heartbeat: '2020-01-01T00:00:00Z',
    token: 'f-crash-stale-lock',
  });
  const bakMeta = JSON.stringify({
    rotatedAt: '2026-03-04T05:00:00Z',
    previousSize: Buffer.byteLength(f0Text, 'utf8'),
  });

  return [
    {
      kind: 'filesystem',
      name: 'tmp-leftover',
      description: 'valid live file beside a stale campaign.json.tmp',
      files: [
        { name: 'campaign.json', content: f0Text },
        { name: 'campaign.json.tmp', content: '{"stale": true}' },
      ],
    },
    {
      kind: 'filesystem',
      name: 'stale-lock',
      description: 'valid live file with a stale campaign.lock',
      files: [
        { name: 'campaign.json', content: f0Text },
        { name: 'campaign.lock', content: staleLock },
      ],
    },
    {
      kind: 'filesystem',
      name: 'corrupted-live-file',
      description: 'truncated live file with a valid backup and rotation metadata',
      files: [
        { name: 'campaign.json', content: '{truncated' },
        { name: 'campaign.json.bak', content: f0Text },
        { name: 'campaign.json.bak.meta', content: bakMeta },
      ],
    },
    {
      kind: 'filesystem',
      name: 'corrupted-live-and-backup',
      description: 'both live file and backup are malformed JSON (Safe Mode)',
      files: [
        { name: 'campaign.json', content: '{truncated' },
        { name: 'campaign.json.bak', content: 'also broken' },
      ],
    },
  ];
}

export function generateFCrashManifest(seed: number = F0_DEFAULT_SEED): FCrashManifest {
  const f0Text = serializeF0(generateF0(seed));
  const f0 = JSON.parse(f0Text) as Record<string, unknown>;
  return {
    fixture: 'F-crash',
    seed,
    jsonCases: createJsonCases(f0Text, f0),
    filesystemCases: createFilesystemCases(f0Text),
  };
}

function findNamed<T extends { readonly name: string }>(
  items: readonly T[],
  name: string,
  what: string,
): T {
  return must(
    items.find((item) => item.name === name),
    `${what} ${name}`,
  );
}

/** Look up a named JSON scenario from the manifest (fails loudly). */
export function crashJsonCase(
  manifest: FCrashManifest,
  name: CrashJsonCaseName,
): CrashJsonCase {
  return findNamed(manifest.jsonCases, name, 'F-crash JSON case');
}

/** Look up a named filesystem scenario from the manifest (fails loudly). */
export function crashFilesystemCase(
  manifest: FCrashManifest,
  name: CrashFilesystemCaseName,
): CrashFilesystemCase {
  return findNamed(manifest.filesystemCases, name, 'F-crash filesystem case');
}

/** Read a named artifact from a filesystem scenario (fails loudly). */
export function crashFileContent(
  scenario: CrashFilesystemCase,
  name: CrashArtifactName,
): string {
  return findNamed(scenario.files, name, `F-crash artifact in ${scenario.name}:`).content;
}
