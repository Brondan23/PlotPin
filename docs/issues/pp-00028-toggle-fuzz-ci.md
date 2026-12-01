[pp-00028] Implement rapid-toggle fuzz CI guard for INV-5

## Description

Milestone M3. Automates the leak defense in CI per Technical Specification v1.1 §5.6 — verification item 2:

- **Rapid-toggle fuzzing**: a CI job hammers the GM↔Player toggle with randomized sequences and interleaved state mutations (edits, saves, mode flips) while asserting per-frame/per-render snapshots: the rendered state in Player Mode matches the projection, never raw campaign state.
- Assertion strategy: render-tree snapshot comparison against `PlayerProjection` output for the same document state — any GM-only entity appearing in the Player tree fails the job.
- The fuzz job is **release-blocking** (part of the [pp-00035] release-gate suite), classified at the same severity as persistence INV-1..4: a spoiler leak is a data-loss-class damage event, not a cosmetic bug.
- Deterministic seeds for reproducibility; failures print the seed, the mutation sequence, and the diff of leaked entities.
- This issue builds the harness; Player Mode UI dependencies exist ([pp-00027]/[pp-00031]), but the assertion core (projection comparison) can be developed incrementally with property-test fixtures.

Epic: leak. Depends on [pp-00015], [pp-00027].

*Source: Technical Specification v1.1 §5.6 (verification 2); Breakdown PP-034.*

## Acceptance Criteria

- [ ] CI job exists that performs rapid-toggle fuzzing: randomized toggle sequences with interleaved document mutations, fixed seed set documented.
- [ ] Per-render assertion compares the Player Mode render tree against the projection; any GM-only entity in the tree fails the job.
- [ ] Failures are reproducible: the report includes seed, mutation sequence, and the leaked-entity diff.
- [ ] The job is release-blocking: merged into the gate suite; a failing run blocks merges per policy.
- [ ] Runtime budget: full fuzz sweep completes within the CI time budget (target < 5 min; budget documented).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Job wired into the release-gate suite list maintained by [pp-00035].
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §5.6; Breakdown PP-034.*
