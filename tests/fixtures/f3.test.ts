import { describe, expect, it } from 'vitest';
import { F2_SPEC } from './generateF2.js';
import { F3_DEFAULT_SEED, F3_SPEC, generateF3, serializeF3 } from './generateF3.js';
import { describeProfileFixture } from './profileFixtureSuite.js';

describeProfileFixture({
  fixtureId: 'F3',
  spec: F3_SPEC,
  defaultSeed: F3_DEFAULT_SEED,
  generate: generateF3,
  serialize: serializeF3,
  expectedMapDimensions: [
    [4096, 3072],
    [3200, 2400],
    [2560, 1920],
  ],
});

describe('F3 advisory mid-size boundary (pp-00016)', () => {
  it('stays below the F2 perf-gate scale', () => {
    const doc = generateF3();
    expect(doc.markers.length).toBeLessThan(F2_SPEC.markerCount);
    expect(doc.panels.length).toBeLessThan(F2_SPEC.panelCount);
  });
});
