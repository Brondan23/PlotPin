/**
 * G4 harness CLI (issue pp-00001).
 *
 *   npm run bench:g4 [-- <report-path> <seed>]
 *
 * Generates F2 in memory, runs warm-up + interleaved passes with the
 * local reference sampler, writes a machine-readable JSON report, and
 * exits non-zero if any class p95 >= 100 ms (G4 red path, Tech Spec §7).
 * Fully offline; only reads/writes local files.
 */
import { arch, cpus, platform } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtureIdFor, generateF2, serializeF2, F2_DEFAULT_SEED } from '../fixtures/generateF2.js';
import { buildReport, runHarness, createLocalSampler, DEFAULT_PROTOCOL, G4_P95_BUDGET_MS } from './harness.js';

export function hardwareNote(): string {
  const cpu = cpus()[0]?.model.trim() ?? 'unknown-cpu';
  return `${platform()}/${arch()} ${cpu} cores=${String(cpus().length)} node=${process.version}`;
}

/** Shared runner for the G4 benchmark CLI (avoids duplicating CLI boilerplate). */
export function runBenchmark(reportArg?: string, seedArg?: string): string {
  const seed = seedArg === undefined ? F2_DEFAULT_SEED : Number.parseInt(seedArg, 10);
  if (!Number.isInteger(seed)) throw new Error(`seed must be an integer, got: ${seedArg ?? ''}`);
  const here = dirname(fileURLToPath(import.meta.url));
  const reportPath = resolve(reportArg ?? `${here}/reports/g4-report.json`);

  const serialized = serializeF2(generateF2(seed));
  const doc = generateF2(seed);
  const started = performance.now();
  const samples = runHarness(createLocalSampler(doc));
  const report = buildReport({
    fixtureId: fixtureIdFor(seed, serialized),
    seed,
    hardwareNote: hardwareNote(),
    protocol: DEFAULT_PROTOCOL,
    samples,
  });

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const wallMs = (performance.now() - started).toFixed(1);
  for (const cls of Object.keys(report.results) as Array<keyof typeof report.results>) {
    const r = report.results[cls];
    console.log(
      `${cls.padEnd(11)} p50=${r.p50.toFixed(3)}ms p95=${r.p95.toFixed(3)}ms max=${r.max.toFixed(3)}ms n=${String(r.count)}`,
    );
  }
  console.log(
    `fixture=${report.fixtureId} budget_p95<${String(G4_P95_BUDGET_MS)}ms pass=${String(report.pass)} ` +
      `wall=${wallMs}ms hardware="${report.hardwareNote}" -> ${reportPath}`,
  );
  if (!report.pass) process.exitCode = 1;
  return reportPath;
}

function main(): void {
  runBenchmark(...process.argv.slice(2) as [string?, string?]);
}

const invokedAsScript =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedAsScript) main();
