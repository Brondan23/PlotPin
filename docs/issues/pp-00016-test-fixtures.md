[pp-00016] Generate and version test fixtures F0–F4, F-crash, F-leak

## Description

Milestone M1. Lands the complete fixture set from Technical Specification v1.1 §8 as generated, versioned, CI-usable artifacts. Fixtures are deterministically generated (committed generator script alongside), never hand-edited:

- **F0** smoke: tiny map (1000x800), 5 markers, 3 panels, 2 links, mixed `playerVisible`.
- **F1** referential stress: orphaned links, unknown fields (minor-version compat), missing `playerVisible` (reads false per S7).
- **F2** perf gate: 8000x6000 map, 500+ markers, 300+ panels, dense links, mixed visibility + 3 routes.
- **F3/F4** advisory perf: mid-size campaign / extreme single-image (12000x9000) load profile.
- **F-crash** persistence tests: truncated JSON, zero-byte file, valid-JSON-invalid-schema, tmp leftover, stale lock, corrupted-live-file variant.
- **F-leak** INV-5/6 tests: adversarial visibility mixes — nested GM-only panels linked from visible pins, ghost-enabled documents, edge cases of derived projections.

The F2 generator originates in the Stage 0 spike ([pp-00001]); this issue migrates it into the production repo layout and adds the missing fixture classes.

Epic: tests. Depends on [pp-00012] and [pp-00015] (fixture consumers defined).

*Source: Technical Specification v1.1 §8; Breakdown PP-016.*

## Acceptance Criteria

- [ ] All seven fixture classes (F0, F1, F2, F3, F4, F-crash, F-leak) are generated deterministically; same seed produces identical output.
- [ ] Generator script is committed and runs in CI without network access; F0–F1 generation under 60 s, F2 under 60 s on the reference machine.
- [ ] Every fixture validates against the frozen schema where validity is intended (F-crash/F-leak invalid variants fail *by design*, asserted explicitly).
- [ ] Existing tests ([pp-00011]..[pp-00015]) run against the real fixtures instead of ad-hoc inline data.
- [ ] F2 is wired as the input for the CI perf monitoring referenced by [pp-00035]; F-crash variants enumerated in a manifest consumed by the persistence test suite.

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Generator unit-tested (schema validity, determinism); fixtures committed or generated in CI by documented policy.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §8; Breakdown PP-016.*
