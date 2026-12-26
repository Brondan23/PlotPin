/**
 * Shared assertions for the canvas Pin renderer tests.
 *
 * The renderer paints one casing stroke per Pin, then the icon itself; these
 * helpers read that paint stream so tests can talk about "the Pin drawn here"
 * instead of raw canvas calls.
 */
import type { Marker } from '../../src/domain/campaign.js';
import { PIN_ICON_BOX } from '../../src/viewport/pinIcons.js';
import {
  PIN_ICON_CASING_WIDTH,
  PIN_ICON_INK,
  pinIconBox,
  pinVisualFor,
} from '../../src/viewport/pinTokens.js';
import type { RecordedPaint } from './canvasMock.js';

/** The dark casing stroke of every drawn Pin, in paint order. */
export const casingPaints = (paints: readonly RecordedPaint[]): RecordedPaint[] =>
  paints.filter(
    (paint) =>
      paint.kind === 'stroke'
      && paint.strokeStyle === PIN_ICON_INK
      && paint.lineWidth === PIN_ICON_CASING_WIDTH,
  );

/** The first point of a painted path. */
export function pathOrigin(paint: RecordedPaint): [number, number] {
  const first = paint.path[0];
  if (first === undefined || first.op !== 'move') throw new Error('expected a path origin');
  return [first.args[0] ?? Number.NaN, first.args[1] ?? Number.NaN];
}

/** Where the icon path of `pin` starts when the Pin is drawn at container `at`. */
export function iconPathOrigin(pin: Marker, at: { x: number; y: number }): [number, number] {
  const visual = pinVisualFor(pin);
  const box = pinIconBox(at, visual);
  const scale = visual.size / PIN_ICON_BOX;
  const first = visual.icon.commands[0];
  if (first === undefined) throw new Error('icon has no commands');
  if (first.kind === 'move') return [box.left + first.x * scale, box.top + first.y * scale];
  if (first.kind === 'circle') {
    return [box.left + (first.cx - first.r) * scale, box.top + first.cy * scale];
  }
  throw new Error('an icon must start with a move or a circle');
}
