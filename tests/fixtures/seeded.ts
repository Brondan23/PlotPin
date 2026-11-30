/**
 * Shared deterministic fixture helpers (pattern established by pp-00001).
 *
 * Determinism contract: a seeded PRNG (mulberry32) drives every choice, UUIDs
 * are derived from the PRNG stream (v4 layout, bits forced), and timestamps
 * are fixed-base + index offsets — never `Date.now()` / `Math.random()`.
 * Same seed => byte-identical serialized output (asserted per fixture).
 */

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
