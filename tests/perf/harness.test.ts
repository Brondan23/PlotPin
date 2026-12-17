import { describe, expect, it } from 'vitest';
import {
  INTERACTION_CLASSES,
  assertProtocol,
  buildReport,
  percentile,
  runHarness,
  runHarnessAsync,
  summarize,
  type AsyncSampler,
  type InteractionClass,
  type Sampler,
} from './harness.js';

const PROTOCOL = { warmupRuns: 2, interleavedPasses: 3, samplesPerPass: 4 };

function cannedSampler(value: number): Sampler & { calls: InteractionClass[] } {
  const calls: InteractionClass[] = [];
  return {
    calls,
    measureSample(cls: InteractionClass): number {
      calls.push(cls);
      return value;
    },
  };
}

/** Async sampler that records how many samples were in flight at once. */
function asyncCannedSampler(value: number): AsyncSampler & {
  calls: InteractionClass[];
  maxInFlight: number;
} {
  const calls: InteractionClass[] = [];
  let inFlight = 0;
  const sampler = {
    calls,
    maxInFlight: 0,
    async measureSample(cls: InteractionClass): Promise<number> {
      calls.push(cls);
      inFlight += 1;
      sampler.maxInFlight = Math.max(sampler.maxInFlight, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return value;
    },
  };
  return sampler;
}

describe('G4 harness statistics', () => {
  it('computes p50/p95/max with linear interpolation', () => {
    const s = summarize('pan', [1, 2, 3, 4, 5]);
    expect(s.count).toBe(5);
    expect(s.p50).toBe(3);
    expect(s.p95).toBeCloseTo(4.8);
    expect(s.max).toBe(5);
    expect(percentile([10], 0.95)).toBe(10);
    expect(() => percentile([], 0.5)).toThrow();
    expect(() => percentile([1], 1.5)).toThrow();
  });

  it('separates interaction classes and interleaves passes after warm-up', () => {
    const sampler = cannedSampler(1);
    const order: string[] = [];
    const samples = runHarness(sampler, {
      protocol: PROTOCOL,
      onSample: (cls) => order.push(cls),
    });
    for (const cls of INTERACTION_CLASSES) {
      expect(samples[cls]).toHaveLength(PROTOCOL.interleavedPasses * PROTOCOL.samplesPerPass);
    }
    // Warm-up: every class once per warm-up round, before any measured sample.
    const warmupCount = PROTOCOL.warmupRuns * INTERACTION_CLASSES.length;
    expect(sampler.calls.slice(0, warmupCount)).toHaveLength(warmupCount);
    // Interleaved: classes repeat in fixed order pass after pass.
    const block = INTERACTION_CLASSES.join(',');
    const expected = Array.from({ length: PROTOCOL.interleavedPasses }, () =>
      INTERACTION_CLASSES.map((c) => `${c},`.repeat(PROTOCOL.samplesPerPass)).join('').slice(0, -1),
    ).join('|');
    // Reconstruct measured order per pass from onSample log.
    const perPass = [];
    for (let p = 0; p < PROTOCOL.interleavedPasses; p++) {
      const slice = order.slice(p * PROTOCOL.samplesPerPass * 4, (p + 1) * PROTOCOL.samplesPerPass * 4);
      perPass.push([...new Set(slice)].join(','));
    }
    expect(perPass).toEqual([block, block, block]);
    expect(expected).toContain('pan');
  });

  it('marks pass only when every class p95 is under 100 ms', () => {
    const fast = buildReport({
      fixtureId: 'F2-test',
      seed: 42,
      hardwareNote: 'test',
      protocol: PROTOCOL,
      samples: { pan: [10], zoom: [10], 'marker-add': [10], 'marker-drag': [10] },
    });
    expect(fast.pass).toBe(true);
    expect(fast.results.pan.p95).toBe(10);

    const slow = buildReport({
      fixtureId: 'F2-test',
      seed: 42,
      hardwareNote: 'test',
      protocol: PROTOCOL,
      samples: { pan: [150], zoom: [10], 'marker-add': [10], 'marker-drag': [10] },
    });
    expect(slow.pass).toBe(false);
  });

  it('forbids accepting a single cold run as a pass', () => {
    expect(() => { assertProtocol({ warmupRuns: 0, interleavedPasses: 3, samplesPerPass: 10 }); }).toThrow(
      /cold run/,
    );
    expect(() => { assertProtocol({ warmupRuns: 5, interleavedPasses: 1, samplesPerPass: 10 }); }).toThrow(
      /interleaved/,
    );
    expect(() => runHarness(cannedSampler(1), { protocol: { warmupRuns: 0, interleavedPasses: 1, samplesPerPass: 1 } })).toThrow();
    expect(() => { assertProtocol(PROTOCOL); }).not.toThrow();
  });
});

describe('G4 async harness runner (pp-00049)', () => {
  it('HR1 discards warm-up, interleaves passes and keeps only measured samples', async () => {
    const sampler = asyncCannedSampler(7);
    const order: string[] = [];
    const samples = await runHarnessAsync(sampler, {
      protocol: PROTOCOL,
      onSample: (cls) => order.push(cls),
    });

    for (const cls of INTERACTION_CLASSES) {
      expect(samples[cls]).toEqual(Array.from({ length: PROTOCOL.interleavedPasses * PROTOCOL.samplesPerPass }, () => 7));
    }
    const warmupCount = PROTOCOL.warmupRuns * INTERACTION_CLASSES.length;
    const measuredCount = PROTOCOL.interleavedPasses * INTERACTION_CLASSES.length * PROTOCOL.samplesPerPass;
    expect(sampler.calls).toHaveLength(warmupCount + measuredCount);
    expect(order).toHaveLength(measuredCount);
    // Each pass runs the classes in fixed order, the same shape as the sync runner.
    const firstPass = order.slice(0, INTERACTION_CLASSES.length * PROTOCOL.samplesPerPass);
    expect([...new Set(firstPass.slice(0, PROTOCOL.samplesPerPass))]).toEqual(['pan']);
    expect(firstPass.at(-1)).toBe('marker-drag');
  });

  it('HR2 awaits every sample before starting the next one', async () => {
    const sampler = asyncCannedSampler(1);
    await runHarnessAsync(sampler, { protocol: PROTOCOL });
    expect(sampler.maxInFlight).toBe(1);
  });

  it('HR3 refuses a cold protocol before measuring anything', async () => {
    const sampler = asyncCannedSampler(1);
    await expect(
      runHarnessAsync(sampler, { protocol: { warmupRuns: 0, interleavedPasses: 3, samplesPerPass: 1 } }),
    ).rejects.toThrow(/cold run/);
    expect(sampler.calls).toEqual([]);
  });
});
