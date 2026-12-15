/**
 * Deterministic F4 fixture generator (Tech Spec v1.1 §8, issue pp-00016).
 *
 * F4 is the advisory extreme single-image load profile: one 12000×9000 Map
 * with a deterministic Pin/panel/Event-Link set and mixed visibility. It is
 * schema-valid and integrity-clean by construction; advisory input, not a
 * perf gate.
 *
 * Usage:
 *   npm run fixture:f4 [-- <output-path> <seed>]
 * Default output: tests/fixtures/F4.campaign.json
 */
import type { CampaignDoc } from '../../src/domain/campaign.js';
import {
  generateProfileFixture,
  serializeProfileFixture,
  type ProfileFixtureSpec,
} from './profileFixture.js';
import { runFixtureGenerator } from './shared.js';

export const F4_DEFAULT_SEED = 84;

export const F4_SPEC = {
  fixtureId: 'F4',
  campaignName: 'F4 extreme single-image fixture',
  maps: [
    {
      name: 'F4 Extreme Map',
      width: 12000,
      height: 9000,
      imagePath: 'maps/f4-extreme/image.png',
    },
  ],
  markerCount: 350,
  panelCount: 150,
  journalLinkCount: 450,
  routeCount: 2,
  playerVisibleRatio: 0.4,
} as const satisfies ProfileFixtureSpec;

export function generateF4(seed: number = F4_DEFAULT_SEED): CampaignDoc {
  return generateProfileFixture(F4_SPEC, seed);
}

export function serializeF4(doc: CampaignDoc): string {
  return serializeProfileFixture(doc);
}

runFixtureGenerator({
  moduleUrl: import.meta.url,
  generate: generateF4,
  defaultSeed: F4_DEFAULT_SEED,
  label: 'F4',
  serializer: serializeF4,
});
