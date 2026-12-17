/**
 * G4 timing harness core (Tech Spec v1.1 §7 P-1..P-4, issue pp-00001).
 *
 * G4: p95 input-to-frame latency < 100 ms per interaction class
 * (pan / zoom / pin-add / pin-drag) on the F2 fixture, under the
 * thermal-drift protocol (warm-up + interleaved passes).
 * A single cold run is NEVER a pass — `assertProtocol` enforces this.
 *
 * The harness is sampler-agnostic. `createLocalSampler` measures the reference
 * workload (coordinate transform + bounds culling + hit-test over the F2 Pin set)
 * without a browser: the cheap CPU signal (`bench:g4`). The browser sampler measures
 * real input-to-frame on the production viewport through `runHarnessAsync`
 * (`tests/perf/browser/`, pp-00049). Both share the schedule and statistics below.
 * Code identifiers keep the spec's `marker-*` class names; user-facing
 * copy says "Pin".
 */
import type { CampaignDoc } from '../../src/domain/campaign.js';

export const G4_P95_BUDGET_MS = 100;
export const INTERACTION_CLASSES = ['pan', 'zoom', 'marker-add', 'marker-drag'] as const;
export type InteractionClass = (typeof INTERACTION_CLASSES)[number];

export interface ProtocolConfig {
  /** Warm-up iterations per class, discarded before measurement. */
  warmupRuns: number;
  /** Interleaved measurement passes (classes interleaved within each pass). */
  interleavedPasses: number;
  /** Samples per class per pass. */
  samplesPerPass: number;
}

export const DEFAULT_PROTOCOL: ProtocolConfig = {
  warmupRuns: 25,
  interleavedPasses: 3,
  samplesPerPass: 30,
};

export interface ClassSummary {
  interactionClass: InteractionClass;
  count: number;
  p50: number;
  p95: number;
  max: number;
  mean: number;
}

export interface G4Report {
  fixtureId: string;
  seed: number;
  hardwareNote: string;
  protocol: ProtocolConfig;
  results: Record<InteractionClass, ClassSummary>;
  pass: boolean;
}

/** One input-to-frame sample source per interaction class. */
export interface Sampler {
  measureSample(interactionClass: InteractionClass): number;
}

/** Same contract as `Sampler`, for samples that finish after a frame is painted. */
export interface AsyncSampler {
  measureSample(interactionClass: InteractionClass): Promise<number>;
}

/** Linear-interpolated percentile (type-7), the standard for latency p95. */
export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) throw new Error('percentile requires at least one sample');
  if (p < 0 || p > 1) throw new Error(`percentile p must be in [0, 1], got ${String(p)}`);
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = p * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const loValue = sorted[lo];
  const hiValue = sorted[hi];
  if (loValue === undefined || hiValue === undefined) throw new Error('percentile index out of range');
  if (lo === hi) return loValue;
  return loValue + (hiValue - loValue) * (rank - lo);
}

export function summarize(
  interactionClass: InteractionClass,
  samples: readonly number[],
): ClassSummary {
  if (samples.length === 0) throw new Error(`no samples for ${interactionClass}`);
  const mean = samples.reduce((sum, v) => sum + v, 0) / samples.length;
  return {
    interactionClass,
    count: samples.length,
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    max: Math.max(...samples),
    mean,
  };
}

/**
 * Thermal-drift protocol gate. Rejects a single cold run.
 * Passes only if: warm-up ran, at least 2 interleaved passes ran, and
 * every class collected samples in every pass (count check is done by
 * the runner; here we check the declared protocol itself).
 */
export function assertProtocol(protocol: ProtocolConfig): void {
  if (protocol.warmupRuns < 1) {
    throw new Error(
      'G4 protocol violation: warmupRuns must be >= 1 — a cold run is not a pass.',
    );
  }
  if (protocol.interleavedPasses < 2) {
    throw new Error(
      'G4 protocol violation: interleavedPasses must be >= 2 — interleaved passes required.',
    );
  }
  if (protocol.samplesPerPass < 1) {
    throw new Error('G4 protocol violation: samplesPerPass must be >= 1.');
  }
}

export interface RunOptions {
  protocol?: ProtocolConfig;
  /** Paired with a `measuredOrder` log in tests to prove interleaving. */
  onSample?: (interactionClass: InteractionClass, sampleIndex: number) => void;
}

/** One slot of the thermal-drift schedule: a warm-up run, or a measured sample. */
interface ScheduledRun {
  readonly interactionClass: InteractionClass;
  /** Index within the measured run (`pass * samplesPerPass + i`); null while warming up. */
  readonly sampleIndex: number | null;
}

/**
 * The thermal-drift schedule, shared by both runners so the protocol cannot drift
 * between the local sampler and the browser sampler: warm-up for every class first,
 * then passes that run the classes in fixed order.
 */
function* thermalDriftSchedule(protocol: ProtocolConfig): Generator<ScheduledRun> {
  for (const cls of INTERACTION_CLASSES) {
    for (let i = 0; i < protocol.warmupRuns; i++) {
      yield { interactionClass: cls, sampleIndex: null };
    }
  }
  for (let pass = 0; pass < protocol.interleavedPasses; pass++) {
    for (const cls of INTERACTION_CLASSES) {
      for (let i = 0; i < protocol.samplesPerPass; i++) {
        yield { interactionClass: cls, sampleIndex: pass * protocol.samplesPerPass + i };
      }
    }
  }
}

/** One value per interaction class, built from that class, keyed like every harness result. */
export function perInteractionClass<T>(make: (cls: InteractionClass) => T): Record<InteractionClass, T> {
  return Object.fromEntries(INTERACTION_CLASSES.map((cls) => [cls, make(cls)])) as Record<InteractionClass, T>;
}

function emptySamples(): Record<InteractionClass, number[]> {
  return perInteractionClass(() => []);
}

/**
 * Runs warm-up (discarded), then interleaved passes:
 * pass 1 [pan, zoom, add, drag], pass 2 [pan, zoom, add, drag], ...
 * Interleaving spreads thermal drift evenly across classes.
 */
export function runHarness(sampler: Sampler, options: RunOptions = {}): Record<InteractionClass, number[]> {
  const protocol = options.protocol ?? DEFAULT_PROTOCOL;
  assertProtocol(protocol);

  const samples = emptySamples();
  for (const run of thermalDriftSchedule(protocol)) {
    const value = sampler.measureSample(run.interactionClass);
    if (run.sampleIndex === null) continue;
    samples[run.interactionClass].push(value);
    options.onSample?.(run.interactionClass, run.sampleIndex);
  }
  return samples;
}

/**
 * `runHarness` for samplers whose measurement completes asynchronously (the browser
 * sampler waits for painted frames). Each sample is awaited before the next starts,
 * so no two interactions ever overlap.
 */
export async function runHarnessAsync(
  sampler: AsyncSampler,
  options: RunOptions = {},
): Promise<Record<InteractionClass, number[]>> {
  const protocol = options.protocol ?? DEFAULT_PROTOCOL;
  assertProtocol(protocol);

  const samples = emptySamples();
  for (const run of thermalDriftSchedule(protocol)) {
    const value = await sampler.measureSample(run.interactionClass);
    if (run.sampleIndex === null) continue;
    samples[run.interactionClass].push(value);
    options.onSample?.(run.interactionClass, run.sampleIndex);
  }
  return samples;
}

/** One summary per interaction class, from the samples of each class. */
export function summarizeClasses(
  samples: Readonly<Record<InteractionClass, readonly number[]>>,
): Record<InteractionClass, ClassSummary> {
  return perInteractionClass((cls) => summarize(cls, samples[cls]));
}

export function buildReport(input: {
  fixtureId: string;
  seed: number;
  hardwareNote: string;
  protocol: ProtocolConfig;
  samples: Record<InteractionClass, readonly number[]>;
}): G4Report {
  assertProtocol(input.protocol);
  const results = summarizeClasses(input.samples);
  const pass = INTERACTION_CLASSES.every((cls) => results[cls].p95 < G4_P95_BUDGET_MS);
  return {
    fixtureId: input.fixtureId,
    seed: input.seed,
    hardwareNote: input.hardwareNote,
    protocol: input.protocol,
    results,
    pass,
  };
}

/**
 * Reference-workload sampler over the F2 marker set.
 * Each sample times the actual per-interaction CPU work in the frame path
 * (transform all markers to screen space, bounds-window culling, and for
 * drag: nearest-marker hit-test), using `performance.now()`-equivalent
 * injected clock so tests can use a fake timer.
 *
 * Browser-less by design: its numbers are not input-to-frame and must not be quoted
 * as such (tests/perf/README.md).
 */
export function createLocalSampler(
  doc: CampaignDoc,
  clock: () => number = () => performance.now(),
): Sampler {
  const markers = doc.markers;
  const scale = 0.5; // representative zoom for the measurement
  const viewW = 1920;
  const viewH = 1080;
  let dragIndex = 0;

  const transformAll = (): Array<{ x: number; y: number }> =>
    markers.map((m) => ({ x: m.geometry.x * scale, y: m.geometry.y * scale }));

  return {
    measureSample(cls: InteractionClass): number {
      const start = clock();
      switch (cls) {
        case 'pan':
        case 'zoom': {
          // Transform + bounds-window: only on-screen markers are drawn.
          let onScreen = 0;
          for (const p of transformAll()) {
            if (p.x >= 0 && p.x <= viewW && p.y >= 0 && p.y <= viewH) onScreen += 1;
          }
          if (onScreen < 0) throw new Error('unreachable');
        }
        case 'marker-add': {
          // Insert + re-index cost modelled as a full spatial-index rebuild
          // scan over the marker set (worst case for add at F2 scale).
          const index = new Map<number, number>();
          markers.forEach((m, i) => index.set(i, m.geometry.x + m.geometry.y));
          if (index.size !== markers.length) throw new Error('index rebuild mismatch');
          break;
        }
        case 'marker-drag': {
          // Hit-test: nearest marker to the drag point (linear scan baseline).
          const target = markers[dragIndex++ % markers.length];
          if (target === undefined) throw new Error('no marker for drag hit-test');
          let best = Number.POSITIVE_INFINITY;
          for (const m of markers) {
            const d = (m.geometry.x - target.geometry.x) ** 2 + (m.geometry.y - target.geometry.y) ** 2;
            if (d < best) best = d;
          }
          if (!Number.isFinite(best) && best !== 0) throw new Error('hit-test failed');
          break;
        }
      }
      return clock() - start;
    },
  };
}

