/**
 * Minimal F-crash JSON-case manifest for the domain load stage (pp-00011).
 *
 * The full F-crash fixture set (filesystem artifacts such as tmp leftovers,
 * stale locks, and corrupt live files) belongs to pp-00016. These cases cover
 * the parse/schema rejection paths needed by pp-00011 and are deterministic:
 * every case is derived from the seeded F0 document.
 */
import { F0_DEFAULT_SEED, generateF0, serializeF0 } from './generateF0.js';

export interface CrashCase {
  readonly name: string;
  readonly text: string;
}

export function generateFCrashJsonCases(seed: number = F0_DEFAULT_SEED): readonly CrashCase[] {
  const f0Text = serializeF0(generateF0(seed));
  const f0 = JSON.parse(f0Text) as Record<string, unknown>;
  const missingRequired = { ...f0 };
  delete missingRequired['markers'];
  const wrongMajorVersion = { ...f0, schemaVersion: 2 };

  return [
    { name: 'zero-byte', text: '' },
    { name: 'truncated', text: f0Text.slice(0, Math.floor(f0Text.length / 2)) },
    { name: 'json-null', text: 'null' },
    { name: 'non-object', text: JSON.stringify([f0]) },
    { name: 'wrong-major-version', text: JSON.stringify(wrongMajorVersion) },
    { name: 'missing-required-field', text: JSON.stringify(missingRequired) },
  ];
}
