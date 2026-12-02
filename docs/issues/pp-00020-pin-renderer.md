[pp-00020] Implement frozen pin renderer with double-ring palette and reserved hollow semantics

## Description

Milestone M2. Implements the visual pin layer exactly as frozen in the Design Handoff (token freeze: double-ring construction, palette with 3-case contrast proof dark / mid-tone / parchment):

- **Double-ring treatment**: dark outer ring + light halo ring; the color core never carries contrast alone (constructive principle from the frozen palette review).
- **Reserved hollow meaning (Option B, ratified)**: hollow = "hidden from players" (`playerVisible === false`) in GM Mode. Hollow is a *reserved* semantic — never decorative — and it is echoed redundantly in tooltip and pin card (the redundancy is part of the ratified decision).
- This rendering belongs in GM Mode; Player Mode renders exclusively from the projection ([pp-00015]/[pp-00031]), where GM-only pins are structurally absent.

Note: the reserved-hollow rule means no category, state, or decoration variant may collide with the hollow construction — enforced by test, not convention.

Keyboard focus ring follows the pp-00006 verdict: one DOM focus proxy + virtual cursor, with the ring painted into the canvas using a two-tone treatment that survives the three frozen contrast cases. See [`docs/spike/canvas-keyboard-focus.md`](../spike/canvas-keyboard-focus.md).

Epic: pins. Depends on [pp-00019].

*Source: Technical Specification v1.1 §6 (FR-2 additions), terminology contract; Design Handoff Rev. 0.4 (token freeze, Option B ratification); Breakdown PP-022.*

## Acceptance Criteria

- [ ] Pin rendering uses the frozen double-ring tokens; color categories (location, npc, quest, note) render identically on the three contrast case backgrounds (verification: render test against the three case swatches).
- [ ] GM-only pins render hollow in GM Mode, and hollow is reserved: any other state/category cannot produce the hollow construction (guard test).
- [ ] Tooltip and pin card echo the visibility state (e.g., "Hidden from players") redundantly with the hollow rendering.
- [ ] Rendering meets the P-1 budget on F2 (measured via the [pp-00018] harness; part of the perf gate).
- [ ] No user-facing string contains the word "marker" (terminology contract spot check).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Visual review against the frozen wireframe tokens recorded (screenshot comparison or review checklist).
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §6; Design Handoff Rev. 0.4; Breakdown PP-022.*
