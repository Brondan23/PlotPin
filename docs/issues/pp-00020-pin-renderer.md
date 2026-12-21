[pp-00020] Implement frozen pin renderer with double-ring palette and reserved hollow semantics

## Description

Milestone M2. Implements the visual pin layer exactly as frozen in the Design Handoff (token freeze: double-ring construction, palette with 3-case contrast proof dark / mid-tone / parchment):

- **Double-ring treatment**: dark outer ring + light halo ring; the color core never carries contrast alone (constructive principle from the frozen palette review).
- **Reserved hollow meaning (Option B, ratified)**: hollow = "hidden from players" (`playerVisible === false`) in GM Mode. Hollow is a *reserved* semantic — never decorative — and it is echoed redundantly in tooltip and pin card (the redundancy is part of the ratified decision).
- This rendering belongs in GM Mode; Player Mode renders exclusively from the projection ([pp-00015]/[pp-00031]), where GM-only pins are structurally absent.

- **GM-only styling direction (2026-12-21)**: hidden-from-players Pins keep the reserved hollow construction as a category-tinted translucent core (`rgba(r,g,b,0.28)`, same category RGB as player-visible Pins), gain +2 px in every radius (core 11, outer 12, halo 14, glyph 15), and switch to brighter rings (`#3b3b46` outer, `#ffffff` halo). Picking and viewport padding use the largest GM-only radius; the focus ring radius is 18 to clear it. Player-visible tokens are unchanged.

Note: the reserved-hollow rule means no category, state, or decoration variant may collide with the hollow construction — enforced by test, not convention.

Keyboard focus ring follows the pp-00006 verdict: one DOM focus proxy + virtual cursor, with the ring painted into the canvas using a two-tone treatment that survives the three frozen contrast cases. See [`docs/spike/canvas-keyboard-focus.md`](../spike/canvas-keyboard-focus.md).

Epic: pins. Depends on [pp-00019].

*Source: Technical Specification v1.1 §6 (FR-2 additions), terminology contract; Design Handoff Rev. 0.4 (token freeze, Option B ratification); Breakdown PP-022.*

## Acceptance Criteria

- [x] Pin rendering uses the frozen double-ring tokens; color categories (location, npc, quest, note) render identically on the three contrast case backgrounds (verification: render test against the three case swatches). — PR1–PR7 in `tests/viewport/pinVisual.test.ts` and `tests/viewport/pinLayer.test.ts`; PR4 proves both ring pairs separate on each of the three Screen 5 swatches and each category's tinted hollow core keeps a luminance delta from the solid fill; PR7 proves the painted ring/focus recipe is identical across them; category-role mapping recorded in `src/viewport/pinTokens.ts` and the token review checklist in `docs/design/viewport-testing.md`. GM-only styling is a dated amendment recorded in Technical Specification FR-2 and ADR-002 (wireframe remains historical).
- [x] GM-only pins render hollow in GM Mode, and hollow is reserved: any other state/category cannot produce the hollow construction (guard test). — `pinVisualFor` (`playerVisible !== true`, S7 fail-safe) and PR2/PR3/PR6/PR11; only `false`/absent produce the category-tinted hollow, which also carries the larger GM-only radii and brighter rings.
- [x] Tooltip and pin card echo the visibility state (e.g., "Hidden from players") redundantly with the hollow rendering. — `onPinHover` + `usePinTooltip` write `pinTooltipText` directly to the tooltip; PR9 in `tests/ui/pinTooltip.test.tsx` checks tooltip and Inspector card share `pinVisibilityLabel`.
- [x] Rendering meets the P-1 budget on F2 (measured via the [pp-00018] harness; part of the perf gate). — `npm run bench:viewport` re-measured 2026-12-21: all four classes p95 ≈33 ms (<100 ms), synchronous frame work p95 ≤1.1 ms. Satisfied against the advisory Chromium harness; the report records that the WebKitGTK reference-machine CI gate remains open (Chromium-vs-WebKitGTK caveat unchanged). `docs/perf/f2-viewport-report.json` and `docs/perf/F2-VIEWPORT-REPORT.md` updated.
- [x] No user-facing string contains the word "marker" (terminology contract spot check). — PR10 in `tests/ui/pinTooltip.test.tsx` sweeps rendered GM text and accessible labels; new copy says Pin.

## Definition of Done

- [x] All acceptance criteria met.
- [x] Visual review against the frozen wireframe tokens recorded (screenshot comparison or review checklist). — Token mapping and checklist recorded in `docs/design/viewport-testing.md` §"Frozen token review checklist (Wireframe Iteration 4, Screen 5 & 9)"; no automated screenshot diff harness exists in this repo.
- [x] Build green; related documentation/index updated (if the repo keeps one). — `typecheck`, `lint`, full Vitest suite, `schema:check`, `test:leak`, `frontend:build`; ADR-002, Architecture & Design Doc, viewport testing matrix, F2 report and CHANGELOG updated.

*Source: Technical Specification v1.1 §6; Design Handoff Rev. 0.4; Breakdown PP-022.*
