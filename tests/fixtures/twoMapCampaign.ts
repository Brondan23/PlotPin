/**
 * Two-Map Campaign fixture for active-Map switching tests (pp-00046).
 *
 * F0 carries a single Map; this adds a second declared Map so tests can switch
 * away and back without synthesizing a whole new fixture.
 */
import { generateF0 } from './generateF0.js';

export const SECOND_MAP = {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'F0 Second Map',
  imagePath: 'maps/f0-second/image.png',
  imageWidth: 4000,
  imageHeight: 3000,
  initialView: { x: 2000, y: 1500, zoom: 1 },
};

const F0 = generateF0();

export const TWO_MAP_CAMPAIGN = { ...F0, maps: [...F0.maps, SECOND_MAP] };
export const TWO_MAP_CAMPAIGN_JSON = JSON.stringify(TWO_MAP_CAMPAIGN);
