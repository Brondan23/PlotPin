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

/** Every stroke painted with one colour and width, in paint order. */
export const strokesWith = (
  paints: readonly RecordedPaint[],
  strokeStyle: string,
  lineWidth: number,
): RecordedPaint[] =>
  paints.filter(
    (paint) =>
      paint.kind === 'stroke' && paint.strokeStyle === strokeStyle && paint.lineWidth === lineWidth,
  );

/** The dark casing stroke of every drawn Pin. */
export const casingPaints = (paints: readonly RecordedPaint[]): RecordedPaint[] =>
  strokesWith(paints, PIN_ICON_INK, PIN_ICON_CASING_WIDTH);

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
  const first = visual.icon.commands[0];
  if (first?.kind !== 'move') throw new Error('every icon must start with a move command');
  const scale = visual.size / PIN_ICON_BOX;
  return [box.left + first.x * scale, box.top + first.y * scale];
}
