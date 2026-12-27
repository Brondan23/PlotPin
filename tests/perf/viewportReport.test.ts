/**
 * Contract for the advisory F2 browser report (pp-00049, GitHub #84).
 *
 * The browser bench publishes numbers and frame counters; these tests pin what a
 * valid report must say, so a report that contradicts its own protocol, verdict or
 * frame-path claim cannot be committed.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INTERACTION_CLASSES, buildReport, summarize, type InteractionClass } from './harness.js';
import {
  FRAME_COUNTER_NAMES,
  diffFrameCounters,
  emptyFrameCounters,
  sumFrameCounters,
  validateViewportReport,
  type ArchivedFrameCounters,
  type FrameCounters,
  type ViewportBenchReport,
} from './viewportReport.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const REPORT_PATH = join(root, 'docs/perf/f2-viewport-report.json');
const REPORT_DOC = join(root, 'docs/perf/F2-VIEWPORT-REPORT.md');

const PROTOCOL = { warmupRuns: 2, interleavedPasses: 2, samplesPerPass: 3 };
const SAMPLES_PER_CLASS = PROTOCOL.interleavedPasses * PROTOCOL.samplesPerPass;

function counters(overrides: Partial<FrameCounters> = {}): FrameCounters {
  return { ...emptyFrameCounters(), ...overrides };
}

function archivedCounters(overrides: Partial<ArchivedFrameCounters> = {}): ArchivedFrameCounters {
  const base = Object.fromEntries(
    FRAME_COUNTER_NAMES.filter((name) => name !== 'canvasPinStrokes').map((name) => [name, 0]),
  ) as Omit<ArchivedFrameCounters, 'canvasArcs'>;
  return {
    ...base,
    moveends: SAMPLES_PER_CLASS,
    settles: SAMPLES_PER_CLASS,
    canvasArcs: 900,
    ...overrides,
  };
}

/** A report that satisfies every rule: pan and zoom run clean, one move per sample. */
function cleanReport(): ViewportBenchReport {
  const samples: Record<InteractionClass, number[]> = {
    pan: Array.from({ length: SAMPLES_PER_CLASS }, () => 35),
    zoom: Array.from({ length: SAMPLES_PER_CLASS }, () => 36),
    'marker-add': Array.from({ length: SAMPLES_PER_CLASS }, () => 40),
    'marker-drag': Array.from({ length: SAMPLES_PER_CLASS }, () => 40),
  };
  const moveFrames = counters({ moveends: SAMPLES_PER_CLASS, settles: SAMPLES_PER_CLASS, canvasPinStrokes: 900 });
  const work: Record<InteractionClass, number[]> = {
    pan: Array.from({ length: SAMPLES_PER_CLASS }, () => 2),
    zoom: Array.from({ length: SAMPLES_PER_CLASS }, () => 2),
    'marker-add': Array.from({ length: SAMPLES_PER_CLASS }, () => 3),
    'marker-drag': Array.from({ length: SAMPLES_PER_CLASS }, () => 3),
  };
  return {
    scope: 'advisory test scope',
    ...buildReport({
      fixtureId: 'F2-seed42-d57a7b916bd0',
      seed: 42,
      hardwareNote: 'linux/x64 test-cpu cores=4 node=v22 browser=chromium/1 leaflet=1.9.4',
      protocol: PROTOCOL,
      samples,
    }),
    scene: { mapWidth: 8000, mapHeight: 6000, pinCount: 550, viewportWidth: 1920, viewportHeight: 1080 },
    frameWork: Object.fromEntries(
      INTERACTION_CLASSES.map((cls) => [cls, summarize(cls, work[cls])]),
    ) as ViewportBenchReport['frameWork'],
    frameCounters: {
      pan: moveFrames,
      zoom: moveFrames,
      'marker-add': counters({ canvasPinStrokes: 550 }),
      'marker-drag': counters({ canvasPinStrokes: 550 }),
    },
    probeCheck: { blindSpots: [] },
  };
}

describe('F2 browser report contract (pp-00049)', () => {
  it('PF1 sums and diffs frame counters field by field', () => {
    const before = counters({ moveends: 2, canvasPinStrokes: 100 });
    const after = counters({ moveends: 5, canvasPinStrokes: 160, jsonParse: 1 });

    expect(diffFrameCounters(before, after)).toEqual(counters({ moveends: 3, canvasPinStrokes: 60, jsonParse: 1 }));
    expect(sumFrameCounters(counters({ moveends: 1 }), counters({ moveends: 2, reactCommits: 4 }))).toEqual(
      counters({ moveends: 3, reactCommits: 4 }),
    );
  });

  it('PF2 accepts a report that is consistent with its protocol, verdict and frame-path claim', () => {
    expect(validateViewportReport(cleanReport())).toEqual([]);
  });

  it('PF3 flags any store, JSON, React or raster work during pan or zoom', () => {
    // Literal on purpose: a counter dropped from the production list must fail here too.
    for (const field of ['storeNotifications', 'jsonParse', 'jsonStringify', 'reactCommits', 'rasterReads', 'objectUrlsCreated'] as const) {
      const report = cleanReport();
      const violated = { ...report, frameCounters: { ...report.frameCounters, zoom: counters({ ...report.frameCounters.zoom, [field]: 1 }) } };
      expect(validateViewportReport(violated), field).toEqual([expect.stringContaining(`zoom ${field}`)]);
    }
  });

  it('PF4 requires exactly one move and one settle per measured interaction', () => {
    const report = cleanReport();
    const extraSettle = {
      ...report,
      frameCounters: { ...report.frameCounters, pan: counters({ ...report.frameCounters.pan, settles: SAMPLES_PER_CLASS + 1 }) },
    };
    expect(validateViewportReport(extraSettle)).toEqual([expect.stringContaining('pan settles')]);

    const missingMove = {
      ...report,
      frameCounters: {
        ...report.frameCounters,
        zoom: counters({ ...report.frameCounters.zoom, moveends: SAMPLES_PER_CLASS - 1, settles: SAMPLES_PER_CLASS - 1 }),
      },
    };
    expect(validateViewportReport(missingMove)).toEqual([expect.stringContaining('zoom moveends')]);
  });

  it('PF5 refuses a pan or zoom that drew no Pins, since the frame proof would be vacuous', () => {
    const report = cleanReport();
    const blank = {
      ...report,
      frameCounters: {
        ...report.frameCounters,
        pan: counters({ moveends: SAMPLES_PER_CLASS, settles: SAMPLES_PER_CLASS, canvasPinStrokes: 0 }),
      },
    };
    expect(validateViewportReport(blank)).toEqual([expect.stringContaining('pan recorded no Pin paints')]);

    // A current report that also carries a stale legacy key must still fail.
    const staleLegacy = {
      ...blank,
      frameCounters: {
        ...blank.frameCounters,
        pan: {
          ...counters({ moveends: SAMPLES_PER_CLASS, settles: SAMPLES_PER_CLASS, canvasPinStrokes: 0 }),
          canvasArcs: 900,
        } as unknown as FrameCounters,
      },
    };
    expect(validateViewportReport(staleLegacy)).toEqual([
      expect.stringContaining('pan carries both archived canvasArcs and current canvasPinStrokes counters'),
      expect.stringContaining('pan recorded no Pin paints'),
    ]);

    // A malformed class with neither counter also fails, never passing via undefined.
    const missingBoth: Record<string, number> = {
      ...counters({ moveends: SAMPLES_PER_CLASS, settles: SAMPLES_PER_CLASS }),
    };
    delete missingBoth.canvasPinStrokes;
    const noDrawCounter = {
      ...blank,
      frameCounters: { ...blank.frameCounters, pan: missingBoth as unknown as FrameCounters },
    };
    expect(validateViewportReport(noDrawCounter)).toEqual([
      expect.stringContaining('pan recorded no Pin paints'),
    ]);

    // An archived report has no current key in any class and is read through
    // the legacy name.
    const archived = {
      ...report,
      frameCounters: Object.fromEntries(
        INTERACTION_CLASSES.map((cls) => [cls, archivedCounters()]),
      ) as ViewportBenchReport['frameCounters'],
    };
    expect(validateViewportReport(archived)).toEqual([]);

    // Mixing counter eras across classes is not a valid report.
    const hybrid = {
      ...archived,
      frameCounters: {
        ...archived.frameCounters,
        zoom: counters({ moveends: SAMPLES_PER_CLASS, settles: SAMPLES_PER_CLASS, canvasPinStrokes: 900 }),
      },
    };
    expect(validateViewportReport(hybrid)).toEqual([
      expect.stringContaining('must not mix archived canvasArcs counters'),
    ]);
  });

  it('PF6 flags a verdict, a percentile order or a sample count that contradicts the data', () => {
    const report = cleanReport();
    const wrongVerdict = { ...report, pass: false };
    expect(validateViewportReport(wrongVerdict)).toEqual([expect.stringContaining('verdict')]);

    const badOrder = { ...report, results: { ...report.results, pan: { ...report.results.pan, p50: report.results.pan.max + 1 } } };
    expect(validateViewportReport(badOrder)).toEqual([expect.stringContaining('pan percentiles')]);

    const short = { ...report, results: { ...report.results, zoom: { ...report.results.zoom, count: SAMPLES_PER_CLASS - 1 } } };
    expect(validateViewportReport(short)).toEqual([expect.stringContaining('zoom count')]);
  });

  it('PF7 accepts a red verdict when the data really is red', () => {
    const slow = cleanReport();
    const red = {
      ...slow,
      ...buildReport({
        fixtureId: slow.fixtureId,
        seed: slow.seed,
        hardwareNote: slow.hardwareNote,
        protocol: PROTOCOL,
        samples: { pan: [150, 150, 150, 150, 150, 150], zoom: [36, 36, 36, 36, 36, 36], 'marker-add': [40, 40, 40, 40, 40, 40], 'marker-drag': [40, 40, 40, 40, 40, 40] },
      }),
      scene: slow.scene,
      frameCounters: slow.frameCounters,
    };
    expect(red.pass).toBe(false);
    expect(validateViewportReport(red)).toEqual([]);
  });

  it('PF9 reports synchronous frame work, which cannot exceed the input-to-frame latency it is part of', () => {
    const report = cleanReport();
    // A report read from disk can lack a class; the typed shape cannot express that, so the
    // cast is deliberate: it is exactly the input the validator must reject.
    const missing = { ...report, frameWork: { ...report.frameWork, zoom: undefined } } as unknown as ViewportBenchReport;
    expect(validateViewportReport(missing)).toEqual([expect.stringContaining('zoom frame work')]);

    const slowerThanFrame = {
      ...report,
      frameWork: { ...report.frameWork, pan: { ...report.frameWork.pan, p95: report.results.pan.p95 + 1, max: report.results.pan.p95 + 1 } },
    };
    expect(validateViewportReport(slowerThanFrame)).toEqual([expect.stringContaining('pan frame work')]);
  });

  it('PF10 requires the probe to have been shown to count every frame counter', () => {
    const report = cleanReport();
    const blind: ViewportBenchReport = { ...report, probeCheck: { blindSpots: ['storeNotifications'] } };
    expect(validateViewportReport(blind)).toEqual([expect.stringContaining('probe cannot see storeNotifications')]);
  });

  it('PF11 refuses a scene below the 500-Pin F2 floor the frame claim is made for', () => {
    const report = cleanReport();
    const small: ViewportBenchReport = { ...report, scene: { ...report.scene, pinCount: 499 } };
    expect(validateViewportReport(small)).toEqual([expect.stringContaining('500-Pin F2 floor')]);
  });

  it('PF8 the committed F2 report is valid and its prose names the same fixture and verdict', () => {
    expect(existsSync(REPORT_PATH), 'run npm run bench:viewport and commit docs/perf').toBe(true);
    const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as ViewportBenchReport;
    expect(validateViewportReport(report)).toEqual([]);
    expect(report.fixtureId).toMatch(/^F2-seed\d+-[a-f0-9]{12}$/);

    const prose = readFileSync(REPORT_DOC, 'utf8');
    expect(prose).toContain(report.fixtureId);
    expect(prose).toContain(report.pass ? 'Verdict: GREEN' : 'Verdict: RED');
  });
});
