/**
 * Deterministic F3 fixture generator (Tech Spec v1.1 §8, issue pp-00016).
 *
 * F3 is the advisory mid-size campaign profile: three Maps, fewer Pins/panels
 * and Event Links than F2 (the perf gate), with mixed visibility and routes
 * spread across the Maps. Schema-valid and integrity-clean by construction;
 * this is an advisory input, not a perf gate.
 *
 * Usage:
 *   npm run fixture:f3 [-- <output-path> <seed>]
 * Default output: tests/fixtures/F3.campaign.json
 */
import type { CampaignDoc } from '../../src/domain/campaign.js';
import {
  generateProfileFixture,
  serializeProfileFixture,
  type ProfileFixtureSpec,
} from './profileFixture.js';
import { runFixtureGenerator } from './shared.js';

export const F3_DEFAULT_SEED = 73;

export const F3_SPEC = {
  fixtureId: 'F3',
  campaignName: 'F3 mid-size campaign fixture',
  maps: [
    { name: 'F3 Region', width: 4096, height: 3072, imagePath: 'maps/f3-region/image.png' },
    { name: 'F3 Town', width: 3200, height: 2400, imagePath: 'maps/f3-town/image.png' },
    { name: 'F3 Dungeon', width: 2560, height: 1920, imagePath: 'maps/f3-dungeon/image.png' },
  ],
  markerCount: 220,
  panelCount: 120,
  journalLinkCount: 320,
  routeCount: 4,
  playerVisibleRatio: 0.4,
} as const satisfies ProfileFixtureSpec;

export function generateF3(seed: number = F3_DEFAULT_SEED): CampaignDoc {
  return generateProfileFixture(F3_SPEC, seed);
}

export function serializeF3(doc: CampaignDoc): string {
  return serializeProfileFixture(doc);
}

runFixtureGenerator({
  moduleUrl: import.meta.url,
  generate: generateF3,
  defaultSeed: F3_DEFAULT_SEED,
  label: 'F3',
  serializer: serializeF3,
});
