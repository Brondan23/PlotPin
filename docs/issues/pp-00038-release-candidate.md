[pp-00038] Cut v1.0.0 release candidate with release notes and roadmap sign-off

## Description

Milestone M5 closer — the release candidate step per Technical Specification v1.1 §11 and the breakdown's M5 exit:

- Tag the RC (`v1.0.0-rc.1`) only after the full release-gate suite ([pp-00034]) is green and the perf gate ([pp-00035]) is active on the tagged commit.
- Release notes: what ships (GM core flow, multi-map, Player Mode, Ghost Preview, containment guarantees), what is explicitly deferred (shortcuts, overlap-rule final form, DD-1 resolution, auto-update, signing per OQ4), and the two hard guarantees with their proof status (INV-1..4 automated; INV-5/6 release-blocking suites).
- Example campaign (fixture-derived) bundled or linked for first-contact testing.
- **Roadmap reconciliation**: PM's "internally usable" date must be confirmed against the actual RC date — the roadmap dating discrepancy flagged in Tech-Spec §12 (22 Feb vs 7 Mar) is resolved here; the RC report states the delta openly.
- The RC is the deliverable PM declares as "internally usable" — the definition is the green gate, not a calendar wish.

Epic: release. Depends on [pp-00034], [pp-00035], [pp-00037].

*Source: Technical Specification v1.1 §11, §12 (flag); Breakdown PP-055.*

## Acceptance Criteria

- [ ] `v1.0.0-rc.1` tag exists; the release-gate suite and perf gate are green on that commit (evidence linked in the RC report).
- [ ] Release notes document shipped scope, explicit deferrals, and the guarantee status for INV-1..4 and INV-5/6.
- [ ] Example campaign included/linked, generated from the fixture tooling.
- [ ] RC report records the actual RC date against the PM roadmap expectation and states any delta from the 22 Feb / 7 Mar discrepancy resolution.
- [ ] PM sign-off on the RC recorded (approver, date, conditions if any).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Artifacts built per [pp-00037] from the RC tag; smoke results attached.
- [ ] Related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §11–§12; Breakdown PP-055.*
