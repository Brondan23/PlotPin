import { F4_DEFAULT_SEED, F4_SPEC, generateF4, serializeF4 } from './generateF4.js';
import { describeProfileFixture } from './profileFixtureSuite.js';

describeProfileFixture({
  fixtureId: 'F4',
  spec: F4_SPEC,
  defaultSeed: F4_DEFAULT_SEED,
  generate: generateF4,
  serialize: serializeF4,
});
