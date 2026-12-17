/**
 * The timed inputs of the F2 viewport bench (pp-00049), one per interaction class.
 *
 * Pure construction: the bench page supplies the two ways it can touch the scene (a
 * key on the focus proxy, a Pin-set update on the seam), so this module never reads
 * the DOM or the surface itself.
 *
 * Classes map onto the frame path as follows (see the report caveats):
 * - pan / zoom: a keydown on the "Browse pins" proxy, the same input a user gives.
 * - marker-add / marker-drag: Pin-set updates through the seam's `setMarkers` port.
 *   There is no Pin CRUD or drag gesture yet (#16, #17, #19).
 */
import type { Marker } from '../../../src/domain/campaign.js';
import type { InteractionClass } from '../harness.js';

/** Pin id for the extra Pin marker-add adds, outside the F2 id space. */
const EXTRA_PIN_ID = '00000000-0000-4000-8000-00000000f2ff';
/** Pixels marker-drag moves the first Pin by, alternating direction. */
const DRAG_OFFSET_PX = 40;

/** Which way a sample steps: pan right or left, zoom in or out, drag right or left. */
export type Direction = 'forward' | 'back';

/** The two ways the bench can change the scene. */
export interface SceneInput {
  /** Dispatches a keydown on the "Browse pins" focus proxy. */
  pressKey(key: string, options: { shiftKey: boolean }): void;
  /** Replaces the active Map's Pin set through the seam's `setMarkers` port. */
  setPins(pins: readonly Marker[]): void;
}

export interface Interaction {
  /** The timed input. Dispatched synchronously; the sample ends after two painted frames. */
  perform(): void;
  /** Returns the scene to its base Pin set after the timed window. Not measured. */
  restore(): void;
}

const NO_RESTORE = (): void => undefined;

/**
 * The input for one measured sample.
 *
 * `forward` alternates on every sample of a class. Pan and zoom step back and forth
 * (so the view stays bounded and needs no restore); the marker classes undo their
 * Pin-set change in `restore`, so every sample starts from `basePins`.
 */
export function interactionFor(
  cls: InteractionClass,
  direction: Direction,
  basePins: readonly Marker[],
  scene: SceneInput,
): Interaction {
  const forward = direction === 'forward';
  switch (cls) {
    case 'pan':
      return {
        perform: () => { scene.pressKey(forward ? 'ArrowRight' : 'ArrowLeft', { shiftKey: true }); },
        restore: NO_RESTORE,
      };
    case 'zoom':
      return {
        perform: () => { scene.pressKey(forward ? '+' : '-', { shiftKey: false }); },
        restore: NO_RESTORE,
      };
    case 'marker-add': {
      const [first] = basePins;
      if (first === undefined) throw new Error('F2 Map has no Pins to add beside');
      const extra: Marker = { ...first, id: EXTRA_PIN_ID };
      const withExtra = [...basePins, extra];
      return {
        perform: () => { scene.setPins(withExtra); },
        restore: () => { scene.setPins(basePins); },
      };
    }
    case 'marker-drag': {
      const [first, ...rest] = basePins;
      if (first === undefined) throw new Error('F2 Map has no Pins to move');
      const offset = forward ? DRAG_OFFSET_PX : -DRAG_OFFSET_PX;
      const moved: Marker = { ...first, geometry: { ...first.geometry, x: first.geometry.x + offset } };
      return {
        perform: () => { scene.setPins([moved, ...rest]); },
        restore: () => { scene.setPins(basePins); },
      };
    }
  }
}
