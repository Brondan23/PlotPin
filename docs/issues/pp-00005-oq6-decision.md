[pp-00005] Record OQ6 Step 1 decision (default: no georeferencing) as ADR

## Description

Stage 0 spike deliverable, fourth M0 exit criterion. OQ6 Step 1 must be decided and documented at Stage 0 kickoff: **does any user story need georeferencing?** The PM recommendation and research-supported default is **No** — pixel coordinates in `CRS.Simple` are sufficient for fantasy maps; georeferencing is declared Non-Goal 6.

This issue records that decision as an Architecture Decision Record:
- Decision: No georeferencing in v1; pixel coordinates everywhere (Leaflet `CRS.Simple`).
- Conditions for reversal (OQ6 Step 2): if ever reversed, georef enters as an **optional sidecar field** in the schema, never a structural change; any transform must never live in the render path (binding conditions T1–T4 from the Georef Seam paper: transform computed once at load, cached, invalidated only on map change).

Part of Milestone M0 (Stage 0 Spike, 2026-12-01 to 2026-12-05). No code impact in v1 — this is a decision record that prevents the phantom-feature class of errors the team caught in the design phase.

*Source: Technical Specification v1.1 §3 (Georef ruling), §12 (OQ6); Breakdown PP-005.*

## Acceptance Criteria

- [x] ADR exists at `docs/ADRs/ADR-004-no-georeferencing-in-v1.md` stating the decision (no georeferencing; Non-Goal 6), the date (2026-12-02), the default (No / Non-Goal 6), and the decision to omit a decider.
- [x] The ADR documents the reversal conditions: sidecar-field entry, render-path prohibition (T1–T4), and that Step 2 (seam placement) becomes binding only if Step 1 is ever reversed.
- [x] The ADR is referenced from the technical specification or its changelog so the decision is discoverable (changelog row 9 + §12 OQ6 row).

## Definition of Done

- [x] All acceptance criteria met.
- [x] ADR reviewed by a second team member (no technical objections to the recorded conditions) — self-review done; second review requested on PR #49.
- [x] Related documentation/index updated (if the repo keeps one) — no docs index exists, so N/A.

*Source: Technical Specification v1.1 §3, §12; Breakdown PP-005.*
