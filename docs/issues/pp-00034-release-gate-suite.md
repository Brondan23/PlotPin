[pp-00034] Assemble the E2E release-gate suite

## Description

Milestone M5. Assembles the E2E release-gate suite per Technical Specification v1.1 §13 — the suite is the release definition, not a formality. Composition (individual pieces mostly built earlier; this issue integrates, hardens, and makes the collection authoritative):

- **Onboarding**: G1 acceptance — first campaign to first pinned map in under 15 minutes (scripted, per [pp-00023]).
- **Lookup**: G2 acceptance — open/type/pick at <= 3 interactions (per [pp-00020]).
- **Recovery drill**: corrupted live file → `.bak` recovery → data intact → "Nothing was lost" string present (its conditional gate: INV-1..3 green).
- **Quit-with-unsaved guard**: unsaved changes block close with typed confirmation; failed save blocks close with retry/quit-anyway options.
- **Mode-toggle fuzz drill**: the CI fuzz job from [pp-00028] promoted into the release gate.
- **Ghost-containment drill**: Ghost ON + Player Mode across export/screenshot/clipboard ([pp-00030] test cases).
- Suite result is the gate for the RC tag ([pp-00038]): red anywhere = no RC.

Epic: tests. Depends on M2–M4 deliverables; precedes [pp-00038].

*Source: Technical Specification v1.1 §13; Breakdown PP-050.*

## Acceptance Criteria

- [ ] The six drill classes above run as an integrated suite in CI; each drill asserts outcome, not just absence-of-crash.
- [ ] The suite is the documented release gate: the RC-cut procedure references it, and a red suite blocks the RC step mechanically.
- [ ] "Nothing was lost" ships only when its conditional gate passes (the coupling check runs inside the suite).
- [ ] Suite runtime is budgeted and documented; flaky-test policy: a flaky release-gate test is a defect, retried once then quarantined visibly, never silently skipped.
- [ ] G1 and G2 acceptance thresholds are enforced by the suite (15 min, 3 interactions).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Suite green on a full local run and in CI; suite map documented in the repo.
- [ ] Related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §13; Breakdown PP-050.*
