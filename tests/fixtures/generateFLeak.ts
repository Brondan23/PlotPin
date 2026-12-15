/**
 * Deterministic F-leak fixture CLI (Tech Spec v1.1 §8, issue pp-00016).
 *
 * Writes the default adversarial visibility document (seed 15) to
 * `tests/fixtures/F-leak.campaign.json`; the full 50-document property corpus
 * and its manifest are produced by `leakCases.ts` (`generateLeakDocs`,
 * `generateLeakManifest`). Same seed => byte-identical output.
 *
 * Usage:
 *   npm run fixture:f-leak [-- <output-path> <seed>]
 */
import { LEAK_DEFAULT_SEED, generateLeakDoc, serializeLeakDoc } from './leakCases.js';
import { runFixtureGenerator } from './shared.js';

runFixtureGenerator(generateLeakDoc, LEAK_DEFAULT_SEED, 'F-leak', serializeLeakDoc);
