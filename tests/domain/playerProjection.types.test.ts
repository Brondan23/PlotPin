/**
 * INV-6 type-level guard LK11 (docs/design/leak-testing.md).
 *
 * Runs under `npm run typecheck` as well as Vitest. The `@ts-expect-error` lines are
 * machine-checked statements that neither a GhostPreview nor one of its bare Markers
 * can enter a PlayerProjection — the container and the projected Pin carry distinct
 * module-private brands.
 */
import { describe, expectTypeOf, it } from 'vitest';
import type { Marker } from '../../src/domain/campaign.js';
import type {
  GhostPreview,
  PlayerPin,
  PlayerProjection,
  ProjectedMarker,
} from '../../src/domain/playerProjection.js';

/** `true` only if the ghost-preview container ever becomes a projection member. */
type GhostKeyLeaks = 'ghostPreview' extends keyof PlayerProjection ? true : false;

describe('PlayerProjection types', () => {
  it('LK11 GhostPreview is not assignable to a PlayerProjection member', () => {
    // The read-only marker is a literal type, not a boolean flag.
    expectTypeOf<PlayerProjection['pins'][number]['pinCardReadonly']>().toEqualTypeOf<true>();

    // No ghost-preview key may appear at the boundary.
    expectTypeOf<GhostKeyLeaks>().toEqualTypeOf<false>();
    expectTypeOf<keyof PlayerProjection>().toEqualTypeOf<
      'pins' | 'routes' | 'panels' | 'journalLinks' | 'maps' | 'partyPosition'
    >();

    // The ghost container's Pins are a different type from projected Pins.
    expectTypeOf<GhostPreview['pins']>().not.toEqualTypeOf<PlayerProjection['pins']>();

    // The ghost container's brand is load-bearing: deleting it fails typecheck.
    expectTypeOf<GhostPreview>().not.toEqualTypeOf<{ readonly pins: readonly Marker[] }>();

    // A bare (ghost) Marker has not crossed the INV-5 boundary and cannot fill a
    // projected Pin. Branding only the container would let elements be laundered.
    expectTypeOf<Marker>().not.toExtend<ProjectedMarker>();
    expectTypeOf<GhostPreview['pins'][number]>().not.toExtend<PlayerPin['pin']>();
  });
});

declare const ghostMarker: Marker;

/**
 * Compile-time-only guards: never called at runtime.
 */
function ghostPreviewIsNeverProjectable(ghost: GhostPreview): void {
  // @ts-expect-error -- INV-6: Ghost Preview is GM-only and outside the player boundary.
  const leaked: PlayerProjection['pins'] = ghost.pins;
  expectTypeOf(leaked).toEqualTypeOf<PlayerProjection['pins']>();
}

function ghostMarkerIsNeverProjectable(): void {
  // @ts-expect-error -- INV-6: a bare Marker cannot be laundered into a PlayerPin.
  const smuggled: PlayerPin = { pin: ghostMarker, pinCardReadonly: true };
  expectTypeOf(smuggled).toEqualTypeOf<PlayerPin>();
}

export { ghostMarkerIsNeverProjectable, ghostPreviewIsNeverProjectable };
