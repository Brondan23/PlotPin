[pp-00043] Additive panel visibility override (GM-only panel on a visible pin)

## Description

Follow-up from [pp-00015] (`playerProjection`, GitHub #12), tracked on GitHub as
[#71](https://github.com/Brondan23/PlotPin/issues/71). The frozen schema v1 has no
`panels[].playerVisible` field, so the projection derives panel visibility from Pins: a
panel is included iff at least one Pin referencing it is player-visible (union rule).

Consequence: a GM cannot attach a GM-only panel to a player-visible Pin — the panel body
would show to players. This is a product limitation of schema v1, not a projection bug.
pp-00015 records it and deliberately does not paper over it by hiding all shared panels
(that would drop legitimate player content and invert the rule).

`panels[]` nodes have `additionalProperties: true`, so the key already validates and
survives rewrite at `schemaVersion: 1`; the change is additive (S1). It still needs the
full freeze ceremony: schema + Tech Spec §4.2 + types + type-drift test +
freeze-review amendment + PM sign-off.

Proposal — add `panels[].playerVisible?: boolean` as a tri-state:

| value | meaning |
|---|---|
| absent | derive from referencing Pins (current union rule) |
| `false` | force hidden even when a referencing Pin is player-visible |
| `true` | redundant / no-op (a panel can never widen visibility by itself) |

Recommended by the pp-00015 grilling. **Why not `absent = false`:** S7's fail-safe default
would hide every existing panel body in Player Mode and force a data migration that invents
values for panels already intended to be visible. `absent = derive` preserves current
behavior with zero migration.

Epic: leak (schema). Follow-up from [pp-00015]. Does not block pp-00015. Blocks any UI that
must express a GM-only panel on a visible Pin ([pp-00027] Player Mode, [pp-00031] Player
Pin Card). Best resolved before those UI slices freeze their panel affordances.

*Source: GitHub #71; pp-00015 panel union rule (ADR-003 rule 2).*

## Acceptance Criteria

- [x] `panels[].playerVisible` tri-state semantics decided by PM (see open decisions below) and recorded in ADR-003 + Tech Spec §5.6.
- [x] Schema: `schemas/campaign.schema.v1.json` gains optional `panels[].playerVisible` boolean; Tech Spec §4.2 amended in the same change.
- [x] Types: `Panel.playerVisible?: boolean` in `src/domain/campaign.ts`; type-drift test covers the new key.
- [x] Projection: panel filter in `src/domain/playerProjection.ts` (`false` forces hidden; absent derives; `true` is a no-op) plus projected Pin `panelIds` filtering so a force-hidden id never reaches the boundary.
- [x] Leak matrix bump: LK2/LK3/LK6/LK13 updated in `docs/design/leak-testing.md` and `tests/domain/playerProjection.test.ts` for the override semantics.
- [x] Freeze-review amendment in `docs/design/schema-freeze-review.md`; PM sign-off recorded.
- [x] Schema round-trip green (no Rust logic change: Rust picks the schema up via `include_str!`).

## Definition of Done

- [x] All acceptance criteria met.
- [x] Heavy-tier verify green (schema round-trip + leak suite); docs match the contract change in the same commit.

## Decisions (recorded 2026-12-14)

1. **Tri-state accepted:** `absent` derives from referencing Pins (current union rule), `false` force-hides, `true` is a no-op. No materialised default, no migration.
2. **Per-panel flag for pp-00043;** per-attachment visibility deferred. A per-panel flag cannot express different visibility for the same panel on different Pins; a future per-Pin override must be additive and must not change the `panelIds` shape.
3. **`true` accepted as a documented no-op,** not rejected. A panel can never widen visibility by itself.

Recorded in ADR-003 and Tech Spec §4.2/§5.6/§5.7; the schema freeze-review amendment is recorded in `docs/design/schema-freeze-review.md`.

> **Contract path note:** the issue's `docs/PlotPin campaign.json Schema v1.md` reference is stale. The draft is archived at `docs/archive/` and is not a contract; the live grammar is `schemas/campaign.schema.v1.json` plus Tech Spec §4.2.

*Source: GitHub #71.*
