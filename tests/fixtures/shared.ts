/**
 * Shared fixture helpers (seeded PRNG, UUIDs, timestamps, serialisation).
 *
 * Determinism contract: a seeded PRNG (mulberry32) drives every choice, UUIDs
 * are derived from the PRNG stream (v4 layout, bits forced), and timestamps
 * are fixed-base + index offsets — never `Date.now()` / `Math.random()`.
 * Same seed => byte-identical serialized output (asserted per fixture).
 */

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CampaignDoc } from '../../src/domain/campaign.js';

/** Fixed base instant; every fixture timestamp is base + offset seconds. */
export const STAGE0_BASE_TIME_MS = Date.parse('2026-12-01T00:00:00.000Z');

/** mulberry32 — small, seedable PRNG; identical across runs/platforms. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Index access that fails loudly instead of a non-null assertion. */
export function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`fixture: missing ${what}`);
  return value;
}

/** Deterministic UUIDv4-shaped id from the PRNG stream. */
export function nextUuid(rand: () => number): string {
  const bytes = Array.from({ length: 16 }, () => Math.floor(rand() * 256));
  bytes[6] = (must(bytes[6], 'uuid byte 6') & 0x0f) | 0x40; // version 4
  bytes[8] = (must(bytes[8], 'uuid byte 8') & 0x3f) | 0x80; // variant RFC 4122
  const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Deterministic UTC ISO-8601 timestamp: base + offset seconds. */
export function timestampAt(baseMs: number, offsetSeconds: number): string {
  return new Date(baseMs + offsetSeconds * 1000).toISOString();
}

export function pick<T>(rand: () => number, values: readonly T[]): T {
  return must(values[Math.floor(rand() * values.length)], 'pick value');
}

/** Stable serialization: fixed key order comes from construction order. */
export function serializeDoc(doc: object): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** SHA-256 hex digest of serialized fixture bytes (deterministic content identity). */
export function sha256(serialized: string): string {
  return createHash('sha256').update(serialized).digest('hex');
}

/** Convert a typed CampaignDoc to plain JSON (for schema-level testing). */
export function toJson(doc: CampaignDoc): unknown {
  return JSON.parse(serializeDoc(doc)) as unknown;
}

/** True only when the module is executed as the CLI entry point, not imported. */
export function isGeneratorEntryPoint(moduleUrl: string): boolean {
  const entryPath = process.argv[1];
  return entryPath !== undefined && resolve(entryPath) === fileURLToPath(moduleUrl);
}

/** Parse the CLI seed argument with a deterministic default (fails loudly). */
export function parseFixtureSeed(seedArg: string | undefined, defaultSeed: number): number {
  const seed = seedArg === undefined ? defaultSeed : Number.parseInt(seedArg, 10);
  if (!Number.isInteger(seed)) {
    throw new Error(`seed must be an integer, got: ${seedArg ?? ''}`);
  }
  return seed;
}

export interface FixtureGeneratorOptions {
  /** `import.meta.url` of the generator module (entry check). */
  readonly moduleUrl: string;
  /** Called with the parsed CLI seed; returns a CampaignDoc. */
  readonly generate: (seed: number) => CampaignDoc;
  /** Fallback seed when none is passed on the CLI. */
  readonly defaultSeed: number;
  /** Human label used for default output path ("F0", "F1", …). */
  readonly label: string;
  /** Called with the generated document to produce a string. */
  readonly serializer: (doc: CampaignDoc) => string;
}

/**
 * Shared CLI runner for fixture generators. Eliminates the repetitive
 * argument parsing + outputPath resolution + file writing that every generator
 * file would otherwise copy verbatim (Clean Code §10), while only running when
 * the generator script itself is the entry point — importing a generator from
 * tests must never mutate the working tree.
 */
export function runFixtureGenerator(options: FixtureGeneratorOptions): void {
  const { moduleUrl, generate, defaultSeed, label, serializer } = options;
  if (!isGeneratorEntryPoint(moduleUrl)) return;

  const [outputArg, seedArg] = process.argv.slice(2);
  const seed = parseFixtureSeed(seedArg, defaultSeed);
  const here = dirname(fileURLToPath(moduleUrl));
  const outputPath = resolve(outputArg ?? `${here}/${label}.campaign.json`);
  writeFileSync(outputPath, serializer(generate(seed)), 'utf8');
  console.log(`${label} seed=${String(seed)} -> ${outputPath}`);
}
