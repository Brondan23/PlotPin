# PlotPin ADR-004 — OQ6 Step 1: no georeferencing in v1

- Status: Accepted
- Date: 2026-12-02
- Context: Tech Spec v1.1 §3 (Georef ruling) and §12 (OQ6); Design Handoff Rev. 0.4 (frozen); Breakdown PP-005. This is Stage 0 spike deliverable #4 of four equal-weight M0 exit criteria.
- Decision: No georeferencing in v1. Marker geometry stays in **source-image pixels** (`CRS.Simple`, flat `point` geometry). No lon/lat fields, no geo-coordinate sidecar, and no transform anywhere in the render path.
- Reversal conditions (OQ6 Step 2 — binding **only if** Step 1 is ever reversed):
  - Georef enters as an **optional sidecar field** in the schema (`maps[].georef.json`), never as a structural change to existing entities.
  - Any transform is computed once at load, cached, and invalidated only on map change (binding conditions T1–T4) — it must never live in the render path.
  - Step 2 activates only when Step 1 has actually been reversed; until then, maps and markers remain pixel-space-only.
- Consequences:
  - Zero geo-coordinate code paths in the render path; no scale/units mismatch risk.
  - Schema stays additive: the optional sidecar is the only entry point for Step 2.
  - `CoordMapper` and all spatial queries keep pixel coordinates; the F2/F4 perf fixtures and harness need no geo unit changes.
- Verification:
  - Grep-gate: no geo-coordinate literals or geo-schema fields in the render path.
  - F2/F4 spatial queries run in pixel space (owned by `CoordMapper`).
  - If Step 2 is ever triggered, reverse the conditions above and re-open this ADR for a new decision.
- Sources: Tech Spec §3 (Georef ruling), §11 (explicit non-goals), §12 (OQ6); Design Handoff Rev. 0.4, D17.
