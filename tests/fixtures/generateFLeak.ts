/**
 * Deterministic F-leak fixture CLI (Tech Spec v1.1 §8, issue pp-00016).
 *
 * Default invocation writes the packaged adversarial visibility document
 * (seed 15) to `tests/fixtures/F-leak.campaign.json`. The `--corpus` form
 * writes the full deterministic 50-document property corpus plus its manifest
 * (`manifest.json`: names, seeds and SHA-256 hashes) to a directory. Same seed
 * => byte-identical output.
 *
 * Usage:
 *   npm run fixture:f-leak [-- <output-path> <seed>]
 *   npm run fixture:f-leak -- --corpus <dir> [<seed>]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LEAK_CORPUS_SIZE,
  LEAK_DEFAULT_SEED,
  generateLeakDoc,
  generateLeakManifest,
  serializeLeakDoc,
  serializeLeakManifest,
} from './leakCases.js';
import { isGeneratorEntryPoint, parseFixtureSeed } from './shared.js';

export function writeLeakCorpus(
  outputDir: string,
  seed: number = LEAK_DEFAULT_SEED,
  count: number = LEAK_CORPUS_SIZE,
): void {
  const dir = resolve(outputDir);
  mkdirSync(dir, { recursive: true });
  const manifest = generateLeakManifest(seed, count);
  for (const entry of manifest.documents) {
    writeFileSync(
      join(dir, entry.file),
      serializeLeakDoc(generateLeakDoc(entry.seed)),
      'utf8',
    );
  }
  writeFileSync(join(dir, 'manifest.json'), serializeLeakManifest(manifest), 'utf8');
}

function runCli(): void {
  if (!isGeneratorEntryPoint(import.meta.url)) return;

  const args = process.argv.slice(2);
  if (args[0] === '--corpus') {
    const dirArg = args[1];
    if (dirArg === undefined) {
      throw new Error('usage: generateFLeak.ts --corpus <dir> [<seed>]');
    }
    const seed = parseFixtureSeed(args[2], LEAK_DEFAULT_SEED);
    writeLeakCorpus(dirArg, seed);
    console.log(`F-leak corpus seed=${String(seed)} -> ${resolve(dirArg)}`);
    return;
  }

  const [outputArg, seedArg] = args;
  const seed = parseFixtureSeed(seedArg, LEAK_DEFAULT_SEED);
  const here = dirname(fileURLToPath(import.meta.url));
  const outputPath = resolve(outputArg ?? join(here, 'F-leak.campaign.json'));
  writeFileSync(outputPath, serializeLeakDoc(generateLeakDoc(seed)), 'utf8');
  console.log(`F-leak seed=${String(seed)} -> ${outputPath}`);
}

runCli();
