/**
 * Shape and consistency rules for the advisory F2 browser report (pp-00049, #84).
 *
 * The browser bench (`tests/perf/browser/`) measures input-to-frame in a real
 * Chromium page and counts what the frame path touched. This module owns the
 * vocabulary of those counters and the rules a published report must satisfy. It
 * imports nothing from the browser bench, so both sides can use it.
 */
import {
  G4_P95_BUDGET_MS,
  INTERACTION_CLASSES,
  assertProtocol,
  type ClassSummary,
  type G4Report,
  type InteractionClass,
} from './harness.js';

/** Counters the bench records around every measured interaction. */
export const FRAME_COUNTER_NAMES = [
  'storeNotifications',
  'jsonParse',
  'jsonStringify',
  'reactCommits',
  'rasterReads',
  'objectUrlsCreated',
  'settles',
  'moveends',
  'canvasPinStrokes',
] as const;

export type FrameCounterName = (typeof FRAME_COUNTER_NAMES)[number];
type FrameCounterBase = Readonly<Record<Exclude<FrameCounterName, 'canvasPinStrokes'>, number>>;
export type FrameCounters = FrameCounterBase & { readonly canvasPinStrokes: number };

/**
 * Reports archived before the 2026-12-26 Pin icon renderer recorded Pin draws
 * as `canvasArcs` and carry no `canvasPinStrokes` key at all. Only historical
 * reports use this shape; live probes always produce `FrameCounters`.
 */
export type ArchivedFrameCounters = FrameCounterBase & { readonly canvasArcs: number };
export type PublishedFrameCounters = FrameCounters | ArchivedFrameCounters;

/**
 * Pin paints observed in one class: the current counter when the report has
 * one, the archived name otherwise. A present-but-zero current counter stays
 * zero, so the vacuous-frame guard cannot be satisfied by a stale legacy key.
 */
function pinDraws(counters: PublishedFrameCounters): number {
  if ('canvasPinStrokes' in counters) return counters.canvasPinStrokes;
  return 'canvasArcs' in counters ? counters.canvasArcs : 0;
}

/** Work a pan or zoom frame must never do: the frame-path discipline (ADR-002). */
export const FRAME_PATH_FORBIDDEN_COUNTERS = [
  'storeNotifications',
  'jsonParse',
  'jsonStringify',
  'reactCommits',
  'rasterReads',
  'objectUrlsCreated',
] as const;

/** The interactions the frame-path claim covers (Pin-set updates are measured, not claimed). */
const FRAME_PATH_CLASSES: readonly InteractionClass[] = ['pan', 'zoom'];

const FIXTURE_ID = /^F2-seed\d+-[a-f0-9]{12}$/;

/** Tech Spec §8 defines F2 as 500+ Pins; a smaller scene does not support the #84 claim. */
const F2_PIN_FLOOR = 500;

export interface ViewportBenchScene {
  readonly mapWidth: number;
  readonly mapHeight: number;
  readonly pinCount: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

export interface ViewportBenchReport extends G4Report {
  /**
   * What this run does and does not establish, in one sentence. `pass` is the budget
   * verdict of this run only; it is not the reference-machine criterion.
   */
  readonly scope: string;
  readonly scene: ViewportBenchScene;
  /**
   * Synchronous work per sample: from dispatch until the input handlers and the seam
   * (Leaflet, canvas redraw) return, before any frame is painted. Input-to-frame
   * latency is floored by two frame intervals; this is the JavaScript cost itself.
   */
  readonly frameWork: Readonly<Record<InteractionClass, ClassSummary>>;
  readonly frameCounters: Readonly<Record<InteractionClass, PublishedFrameCounters>>;
  /** Counters the probe failed to register when shown a known event. Must be empty. */
  readonly probeCheck: { readonly blindSpots: readonly FrameCounterName[] };
}

export function emptyFrameCounters(): FrameCounters {
  return Object.fromEntries(FRAME_COUNTER_NAMES.map((name) => [name, 0])) as FrameCounters;
}

function combineCounters(
  left: FrameCounters,
  right: FrameCounters,
  combine: (leftValue: number, rightValue: number) => number,
): FrameCounters {
  return Object.fromEntries(
    FRAME_COUNTER_NAMES.map((name) => [name, combine(left[name], right[name])]),
  ) as FrameCounters;
}

/** What happened between two snapshots of the same live counters. */
export function diffFrameCounters(before: FrameCounters, after: FrameCounters): FrameCounters {
  return combineCounters(after, before, (later, earlier) => later - earlier);
}

export function sumFrameCounters(left: FrameCounters, right: FrameCounters): FrameCounters {
  return combineCounters(left, right, (a, b) => a + b);
}

/** Work is a part of the latency it sits in, so its percentiles cannot exceed the latency's. */
function frameWorkProblems(
  cls: InteractionClass,
  work: ClassSummary | undefined,
  latency: ClassSummary,
  measuredSamples: number,
): string[] {
  if (work === undefined) return [`${cls} frame work is missing from the report`];
  if (work.count !== measuredSamples) {
    return [`${cls} frame work count ${String(work.count)} does not match the protocol (${String(measuredSamples)})`];
  }
  if (work.p95 > latency.p95) {
    return [`${cls} frame work p95 (${work.p95.toFixed(3)} ms) exceeds its input-to-frame p95 (${latency.p95.toFixed(3)} ms)`];
  }
  return [];
}

function frameProblems(
  cls: InteractionClass,
  counters: PublishedFrameCounters,
  measuredSamples: number,
): string[] {
  const problems: string[] = [];
  for (const name of FRAME_PATH_FORBIDDEN_COUNTERS) {
    if (counters[name] !== 0) {
      problems.push(`${cls} ${name} is ${String(counters[name])}; ${cls} frames must do none of this work`);
    }
  }
  if (counters.settles !== counters.moveends) {
    problems.push(`${cls} settles (${String(counters.settles)}) must equal moveends (${String(counters.moveends)})`);
  }
  if (counters.moveends !== measuredSamples) {
    problems.push(`${cls} moveends (${String(counters.moveends)}) must equal measured samples (${String(measuredSamples)})`);
  }
  if (pinDraws(counters) <= 0) {
    problems.push(
      `${cls} recorded no Pin paints, so the frame proof would be vacuous`,
    );
  }
  return problems;
}

/**
 * Every rule a published F2 browser report must meet, as human-readable problems.
 * An empty list means the report is internally consistent. A red latency verdict is
 * consistent when it matches the data; it is not a validation problem.
 */
export function validateViewportReport(report: ViewportBenchReport): string[] {
  const problems: string[] = [];
  try {
    assertProtocol(report.protocol);
  } catch (error: unknown) {
    problems.push(error instanceof Error ? error.message : String(error));
  }

  // A report belongs to either the archived arc era or the current icon era;
  // mixing counter shapes (or carrying both keys in one class) hides which
  // renderer ran.
  const archivedClasses = INTERACTION_CLASSES.filter(
    (cls) =>
      'canvasArcs' in report.frameCounters[cls] && !('canvasPinStrokes' in report.frameCounters[cls]),
  );
  for (const cls of INTERACTION_CLASSES) {
    if ('canvasArcs' in report.frameCounters[cls] && 'canvasPinStrokes' in report.frameCounters[cls]) {
      problems.push(`${cls} carries both archived canvasArcs and current canvasPinStrokes counters`);
    }
  }
  if (archivedClasses.length > 0 && archivedClasses.length < INTERACTION_CLASSES.length) {
    problems.push('a report must not mix archived canvasArcs counters with current canvasPinStrokes counters');
  }

  const measuredSamples = report.protocol.interleavedPasses * report.protocol.samplesPerPass;
  for (const cls of INTERACTION_CLASSES) {
    const summary = report.results[cls];
    if (summary.count !== measuredSamples) {
      problems.push(`${cls} count ${String(summary.count)} does not match the protocol (${String(measuredSamples)})`);
    }
    if (!(summary.p50 <= summary.p95 && summary.p95 <= summary.max)) {
      problems.push(`${cls} percentiles are out of order (p50 <= p95 <= max)`);
    }
    problems.push(...frameWorkProblems(cls, report.frameWork[cls], summary, measuredSamples));
  }

  for (const name of report.probeCheck.blindSpots) {
    problems.push(`probe cannot see ${name}, so its zero counts prove nothing`);
  }

  const allUnderBudget = INTERACTION_CLASSES.every((cls) => report.results[cls].p95 < G4_P95_BUDGET_MS);
  if (report.pass !== allUnderBudget) {
    problems.push(`verdict pass=${String(report.pass)} contradicts the p95 budget (${String(G4_P95_BUDGET_MS)} ms)`);
  }

  for (const cls of FRAME_PATH_CLASSES) {
    problems.push(...frameProblems(cls, report.frameCounters[cls], measuredSamples));
  }

  if (report.scene.pinCount < F2_PIN_FLOOR) {
    problems.push(
      `scene has ${String(report.scene.pinCount)} Pins, below the ${String(F2_PIN_FLOOR)}-Pin F2 floor the frame claim is made for`,
    );
  }
  if (!FIXTURE_ID.test(report.fixtureId)) {
    problems.push(`fixture id ${report.fixtureId} is not F2-seed<n>-<sha256:12>`);
  }
  return problems;
}
