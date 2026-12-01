[pp-00029] Build Ghost Preview layer with global kill-switch

## Description

Milestone M4 opener. Implements FR-8 (Q19, accepted by PM **with mandatory equipment** — all three parts are release-blocking, no partial acceptance):

- **Ghost layer (GM Mode):** GM-only pins render as ghost previews at **15 % opacity, non-interactive** (excluded from hit-testing — clicks pass through) so the GM sees what the players won't.
- **Global kill-switch:** in the same top-bar zone as the View Mode Toggle — one action, immediate effect, **no dialog**. Turning it off vanishes all ghosts instantly, including from export/share contexts (enforced jointly with [pp-00030]).
- **Declared INV-6 exception:** the ghost layer is the one formal exception to the projection boundary; its exception status must be typed/documented at the boundary itself ([pp-00015] reserved the type-level distinction). An undocumented exception is a bug waiting for an owner — this issue closes that duty.
- Ghost content exists **only in GM Mode**; combined "Ghost ON + Player Mode active" must be structurally impossible (kill-switch state and mode state interact through one guard).

Epic: ghost. Depends on [pp-00027] (toggle/mode machinery), [pp-00020].

*Source: Technical Specification v1.1 §6 (FR-8), §5.6 (INV-6); Q19 ruling from the freeze review; Breakdown PP-040/PP-041.*

## Acceptance Criteria

- [ ] Ghost rendering: GM-only pins at 15 % opacity in GM Mode when enabled; visually distinguishable per the frozen design (non-interactive, reduced prominence).
- [ ] Hit-testing exclusion verified: clicks/double-clicks on ghost pins hit the map (pin creation) or pass through — never open GM-only content accidentally.
- [ ] Global kill-switch in the top-bar zone: single immediate action toggles all ghosts off with no dialog; state persists across sessions.
- [ ] INV-6 exception is formally documented at the projection boundary (type distinction + code-level documentation), closing the Q19 audit duty.
- [ ] Structural guard: Ghost ON + Player Mode cannot coexist (test: activating Player Mode force-disables ghosts for that view, restoring GM Mode restores the switch state).
- [ ] Leak tests ([pp-00033]/F-leak) extended: ghosts never reach Player Mode, export, screenshot, or clipboard payloads ([pp-00030] completes the export side).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Ghost-related tests are release-blocking classed, part of the [pp-00035] suite.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §6 (FR-8), §5.6; Breakdown PP-040/041.*
