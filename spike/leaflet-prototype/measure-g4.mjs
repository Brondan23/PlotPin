/**
 * G4 measurement runner for the disposable prototype (pp-00002).
 *
 * Drives the real Leaflet prototype in headless Chromium (Playwright)
 * and applies the pp-00001 protocol verbatim: warm-up (discarded),
 * then interleaved passes, statistics + verdict via the root harness
 * (`tests/perf/harness.ts`: assertProtocol/buildReport — imported,
 * not reimplemented, so protocol and report shape cannot drift).
 *
 * The sampler swap promised in tests/perf/README.md: this file is the
 * PlaywrightSampler; the root harness protocol/statistics/report are
 * reused unchanged.
 *
 * Usage (from spike/leaflet-prototype/, after `npm install` there):
 *   node build.mjs && node measure-g4.mjs [report-json-path] [seed]
 * Defaults: writes docs/spike/g4-report.json (repo root) and prints
 * a summary. Exits non-zero on G4 red (any class p95 >= 100 ms),
 * matching `npm run bench:g4` semantics.
 *
 * Environment: requires the F2 fixture at tests/fixtures/F2.campaign.json
 * (root: npm run fixture:f2) and Playwright Chromium
 * (`npx playwright install chromium` inside this spike dir).
 */
import { createHash } from 'node:crypto';
import { arch, cpus, platform } from 'node:os';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startPrototypeServer } from './serve.mjs';
// Root harness (TypeScript, run via Node type-stripping). Imported —
// never copied — so assertProtocol/buildReport stay identical to pp-00001.
import {
  DEFAULT_PROTOCOL,
  G4_P95_BUDGET_MS,
  INTERACTION_CLASSES,
  assertProtocol,
  buildReport,
} from '../../tests/perf/harness.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');

export function hardwareNote() {
  const cpu = cpus()[0]?.model.trim() ?? 'unknown-cpu';
  return `${platform()}/${arch()} ${cpu} cores=${String(cpus().length)} node=${process.version}`;
}

function fixtureIdFor(seed, serialized) {
  const hash = createHash('sha256').update(serialized).digest('hex').slice(0, 12);
  return `F2-seed${String(seed)}-${hash}`;
}

async function main() {
  const [reportArg, seedArg] = process.argv.slice(2);
  const seed = seedArg === undefined ? 42 : Number.parseInt(seedArg, 10);
  if (!Number.isInteger(seed)) throw new Error(`seed must be an integer, got: ${seedArg ?? ''}`);
  const reportPath = resolve(reportArg ?? `${root}/docs/spike/g4-report.json`);

  const f2Serialized = readFileSync(resolve(root, 'tests/fixtures/F2.campaign.json'), 'utf8');
  const fixtureId = fixtureIdFor(seed, f2Serialized);

  const protocol = DEFAULT_PROTOCOL;
  assertProtocol(protocol); // a single cold run is never a pass

  const { server, url } = await startPrototypeServer(here);
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') pageErrors.push(msg.text());
    });

    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => window.__G4_PROTO__.ready);
    const proto = await page.evaluate(() => ({
      markerCount: window.__G4_PROTO__.markerCount,
      raster: window.__G4_PROTO__.raster,
      leafletVersion: window.__G4_PROTO__.leafletVersion,
      userAgent: window.__G4_PROTO__.userAgent,
      errors: window.__G4_PROTO__.errors,
    }));
    const browserVersion = browser.version();
    if (proto.markerCount !== 550 || proto.raster.width !== 8000 || proto.raster.height !== 6000) {
      throw new Error(`prototype did not load F2 correctly: ${JSON.stringify(proto)}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`page errors during load: ${pageErrors.join('; ')}`);
    }

    // PlaywrightSampler: one real input-to-frame sample per call.
    const measureSample = (cls) =>
      page.evaluate(
        (interactionClass) => window.__G4_PROTO__.measureSample(interactionClass),
        cls,
      );

    // Thermal-drift protocol (pp-00001): warm-up discarded, then
    // interleaved passes — identical loop shape to runHarness().
    for (const cls of INTERACTION_CLASSES) {
      for (let i = 0; i < protocol.warmupRuns; i++) await measureSample(cls);
    }
    const samples = { pan: [], zoom: [], 'marker-add': [], 'marker-drag': [] };
    for (let pass = 0; pass < protocol.interleavedPasses; pass++) {
      for (const cls of INTERACTION_CLASSES) {
        for (let i = 0; i < protocol.samplesPerPass; i++) {
          samples[cls].push(await measureSample(cls));
        }
      }
    }

    const report = buildReport({
      fixtureId,
      seed,
      hardwareNote:
        `${hardwareNote()} browser=chromium/${browserVersion} ` +
        `leaflet=${proto.leafletVersion} sampler=playwright-prototype`,
      protocol,
      samples,
    });

    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

    for (const cls of INTERACTION_CLASSES) {
      const r = report.results[cls];
      console.log(
        `${cls.padEnd(11)} p50=${r.p50.toFixed(3)}ms p95=${r.p95.toFixed(3)}ms max=${r.max.toFixed(3)}ms n=${String(r.count)}`,
      );
    }
    console.log(
      `fixture=${report.fixtureId} budget_p95<${String(G4_P95_BUDGET_MS)}ms pass=${String(report.pass)} ` +
        `hardware="${report.hardwareNote}" -> ${reportPath}`,
    );
    if (!report.pass) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
}

const invokedAsScript =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedAsScript) await main();
