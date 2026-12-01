[pp-00035] Add hard performance regression gate (p95 thresholds on F2)

## Description

Milestone M5. Promotes performance from measured-and-reported to merge-blocking, per Technical Specification v1.1 §7 (P-1/P-2) and §13:

- Hard CI gate on F2: p95 input-to-frame < 100 ms per interaction class (pan, zoom, pin-add, pin-drag) with the thermal-drift protocol applied (warm-up, interleaved runs).
- Threshold breaches **block the merge automatically** — no discussion round; the gate is the productization of the Stage 0 red-line in CI form.
- Baselines come from the [pp-00001] harness ported to the production app; the gate runs on the reference machine profile documented in the harness README.
- Startup budget P-5 (cold start <= 3 s on F2) joins the gate.
- Budget constants live in one documented place, so adjusting them is a visible decision, not a silent slip.

Epic: perf. Depends on [pp-00033] (measurement plumbing in CI), M2–M4 features being measured (viewport, pins, tiling).

*Source: Technical Specification v1.1 §7 (P-1, P-2, P-5), §13; Breakdown PP-052.*

## Acceptance Criteria

- [ ] CI job fails the build when p95 input-to-frame exceeds 100 ms for any interaction class on F2, with the thermal-drift protocol applied.
- [ ] Cold-start measurement (app start to interactive map on F2) is gated at 3 s.
- [ ] Threshold constants are centralized, documented, and changing them requires a visible commit (no env-var override that hides the change).
- [ ] The gate runs on the reference machine configuration documented in the harness README; runners/CI config pin the environment.
- [ ] A deliberate threshold breach (forced slow build) is demonstrated once to verify the gate actually blocks.

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Gate is active on the default branch; bypass policy documented (if any bypass exists, it is time-boxed and logged — recommended: none).
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §7, §13; Breakdown PP-052.*
