/**
 * F2 browser viewport benchmark CLI (pp-00049, GitHub #84). Advisory, not a CI gate.
 *
 *   npm run bench:viewport [-- <report-path> <seed>]
 *
 * Builds the bench page with the production bundler, drives it in headless Chromium
 * through the thermal-drift protocol (tests/perf/README.md), and writes a
 * machine-readable report. Exits non-zero when the verdict is red, when the report is
 * internally inconsistent (nothing is written in that case), or when the page throws.
 * CI wiring is pp-00035.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import type { CampaignMap } from '../../../src/domain/campaign.js';
import { F2_DEFAULT_SEED, fixtureIdFor, generateF2, serializeF2 } from '../../fixtures/generateF2.js';
import {
  DEFAULT_PROTOCOL,
  G4_P95_BUDGET_MS,
  INTERACTION_CLASSES,
  buildReport,
  summarizeClasses,
} from '../harness.js';
import { hardwareNote } from '../run.js';
import { validateViewportReport, type ViewportBenchReport } from '../viewportReport.js';
import type { BenchPrepareInput, BenchPrepared, BenchRunResult } from './benchPage.js';
import { launchSpikeChromium, serveDirectory, type BenchPage } from './browserHarness.js';
import { generateGridPng } from './f2Raster.js';

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(here, '../../..');
const DEFAULT_REPORT = resolve(REPO_ROOT, 'docs/perf/f2-viewport-report.json');
const BUNDLE_DIR = resolve(REPO_ROOT, 'node_modules/.cache/plotpin-viewport-bench');
const VIEWPORT = { width: 1920, height: 1080 };
const SAMPLER_NAME = 'playwright-viewport';
/** Written into every report so a copied JSON cannot be read as the reference-machine result. */
const SCOPE_STATEMENT =
  'Advisory: headless Chromium on the reference host. The #84 reference-machine criterion (WebKitGTK, the shipped webview) is not measured by this report.';

async function buildBenchPage(): Promise<void> {
  await build({
    configFile: resolve(here, 'vite.config.ts'),
    logLevel: 'warn',
    build: { outDir: BUNDLE_DIR, emptyOutDir: true },
  });
}

interface Measured {
  readonly prepared: BenchPrepared;
  readonly result: BenchRunResult;
  /** Uncaught errors the page threw while it was measured. Any entry invalidates the run. */
  readonly pageErrors: readonly string[];
}

const UNKNOWN_OS = 'unknown-os';

/** Host OS as the distribution names itself, e.g. "CachyOS". Read once by `main`. */
function readHostOsName(): string {
  try {
    const match = /^PRETTY_NAME="?([^"\n]+)"?$/m.exec(readFileSync('/etc/os-release', 'utf8'));
    return match?.[1] ?? UNKNOWN_OS;
  } catch {
    return UNKNOWN_OS;
  }
}

/** Drives one page through prepare and run; the caller owns the browser and the server. */
async function measureInBrowser(page: BenchPage, url: string, input: BenchPrepareInput): Promise<Measured> {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });
  await page.goto(url);
  const prepared: BenchPrepared = await page.evaluate((arg) => window.__PP_BENCH__.prepare(arg), input);
  if (prepared.reactCommitsSeen === 0) {
    throw new Error('the React commit hook saw no commits, so the frame counters cannot be trusted');
  }
  const result: BenchRunResult = await page.evaluate(
    (protocol) => window.__PP_BENCH__.run(protocol),
    DEFAULT_PROTOCOL,
  );
  return { prepared, result, pageErrors };
}

function assembleReport(args: {
  fixtureId: string;
  seed: number;
  hostOs: string;
  browserVersion: string;
  map: CampaignMap;
  measured: Measured;
}): ViewportBenchReport {
  const { prepared, result } = args.measured;
  return {
    scope: SCOPE_STATEMENT,
    ...buildReport({
      fixtureId: args.fixtureId,
      seed: args.seed,
      hardwareNote: `${hardwareNote()} os="${args.hostOs}" browser=chromium/${args.browserVersion} leaflet=${prepared.leafletVersion} sampler=${SAMPLER_NAME}`,
      protocol: DEFAULT_PROTOCOL,
      samples: result.samples,
    }),
    scene: {
      mapWidth: args.map.imageWidth,
      mapHeight: args.map.imageHeight,
      pinCount: prepared.pinCount,
      viewportWidth: prepared.containerWidth,
      viewportHeight: prepared.containerHeight,
    },
    frameWork: summarizeClasses(result.frameWork),
    frameCounters: result.frameCounters,
    probeCheck: { blindSpots: prepared.probeBlindSpots },
  };
}

function printSummary(report: ViewportBenchReport, reportPath: string): void {
  for (const cls of INTERACTION_CLASSES) {
    const result = report.results[cls];
    const work = report.frameWork[cls];
    console.log(
      `${cls.padEnd(11)} p50=${result.p50.toFixed(3)}ms p95=${result.p95.toFixed(3)}ms max=${result.max.toFixed(3)}ms n=${String(result.count)}` +
        `  | frame work p95=${work.p95.toFixed(3)}ms`,
    );
  }
  console.log(
    `fixture=${report.fixtureId} budget_p95<${String(G4_P95_BUDGET_MS)}ms pass=${String(report.pass)} -> ${reportPath}`,
  );
}

async function main(): Promise<void> {
  const [reportArg, seedArg] = process.argv.slice(2);
  const seed = seedArg === undefined ? F2_DEFAULT_SEED : Number.parseInt(seedArg, 10);
  if (!Number.isInteger(seed)) throw new Error(`seed must be an integer, got: ${seedArg ?? ''}`);
  const reportPath = resolve(reportArg ?? DEFAULT_REPORT);

  const campaign = generateF2(seed);
  const fixtureId = fixtureIdFor(seed, serializeF2(campaign));
  const map = campaign.maps[0];
  if (map === undefined) throw new Error('F2 campaign has no Map');
  const rasterPngBase64 = generateGridPng(map.imageWidth, map.imageHeight).toString('base64');

  await buildBenchPage();
  const server = await serveDirectory(BUNDLE_DIR);
  const browser = await launchSpikeChromium();
  try {
    const page = await browser.newPage({ viewport: VIEWPORT });
    const measured = await measureInBrowser(page, server.url, { campaign, rasterPngBase64 });
    const report = assembleReport({
      fixtureId,
      seed,
      hostOs: readHostOsName(),
      browserVersion: browser.version(),
      map,
      measured,
    });

    const problems = [
      ...measured.pageErrors.map((message) => `page error: ${message}`),
      ...validateViewportReport(report),
    ];
    if (problems.length > 0) {
      // An inconsistent report is never published; the committed one stays as it was.
      for (const problem of problems) console.error(problem);
      process.exitCode = 1;
      return;
    }

    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    printSummary(report, reportPath);
    if (!report.pass) process.exitCode = 1;
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
