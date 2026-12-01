[pp-00006] Run canvas keyboard-focus spike and deliver accessibility verdict

## Description

Stage 0 spike agenda item (added by PM directive from the design review). The wireframes assume pins are keyboard-focusable, but PlotPin plans a canvas renderer for high pin densities (500+ markers on F2). Canvas elements are not natively focusable — this is a genuine feasibility question, not a styling question, and it must be answered with a verdict, not an opinion.

This spike investigates:
- Whether Leaflet canvas-rendered markers can be keyboard-focusable (focus rings, Tab traversal, Enter activation) within acceptable complexity.
- Candidate techniques: DOM overlay for the focused marker only; ARIA live-region announcement; roving tabindex over the marker collection.
- Cost estimate for the winning technique, to be compared against the P-1 latency budget (keyboard focus must not poison the frame path).

The verdict flows into the design track (Design Handoff Rev. 2 / Wireframe Iteration 5) and into the accessibility requirements of M2 pin work.

Part of Milestone M0 (Stage 0 Spike, 2026-12-01 to 2026-12-05). Runs parallel to [pp-00001]/[pp-00002]; does not gate G4.

*Source: Design Handoff review rounds (PM directive: keyboard focus classified as spike, not design question); Breakdown PP-006.*

## Acceptance Criteria

- [ ] A proof-of-concept sketch demonstrates at least one technique for keyboard-focusing a canvas-rendered marker (Tab, focus ring visible, Enter opens pin card).
- [ ] Two alternatives are evaluated and compared (complexity, latency impact, a11y conformance risk) in a short written comparison.
- [ ] A verdict is recorded: feasible (with which technique and estimated cost), or not feasible without switching renderer strategy (with the consequence spelled out).
- [ ] The verdict and PoC sketch are handed over to the design track (Design Handoff Rev. 2 / Iteration 5 input) and referenced from the M2 pin issues.

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Verdict document archived in the repo (suggested `docs/spike/canvas-keyboard-focus.md`).
- [ ] Related documentation/index updated (if the repo keeps one).

*Source: Breakdown PP-006; design review directive.*
