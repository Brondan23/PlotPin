[pp-00018] Build Viewport Seam raster source and interaction plumbing

## Description

Milestone M2 opener, critical path. Implements the Viewport Seam per Technical Specification v1.1 §3.1 and §6 (FR-1): the map viewport displays one raster at a time with pan/zoom, while all image-to-screen coordinate logic lives behind the seam interface — so tiling (R1.4) can swap in later without signature changes anywhere else.

Scope:
- `RasterSource` seam interface (`load(map): Promise<Raster>` per FR-1); v1 implementation loads the full image.
- Coordinate space: `CRS.Simple` pixel coordinates; image bounds define the space exactly.
- Interactions: pan (drag), zoom (wheel/pinch, 0.1x–4x), keyboard pan, +/- zoom; map switch via selector.
- **Frame-path discipline**: pan/zoom must not recompute anything beyond Leaflet's transform — no JSON reads, no store churn per frame (this is what G4 measured; the budget is now CI-enforced).
- Marker rendering hook: a canvas renderer (preferred over SVG DOM for >500 pins, decision recorded) driven from the store, positioned via seam transforms.
- Mode-switch behavior: Player/GM toggles re-project, never re-load the map (feeds [pp-00031]).
- Canvas keyboard access follows the pp-00006 verdict: one DOM focus proxy + virtual cursor, canvas-drawn focus ring, no per-Pin Tab stops. See [`docs/spike/canvas-keyboard-focus.md`](../spike/canvas-keyboard-focus.md).

Numbers from the M0 G4 report are the calibration baseline; P-1 (< 100 ms p95) transfers from measurement to CI gate in [pp-00035].

Epic: viewport. Depends on [pp-00010], validated by M0 measurement data. Blocks [pp-00019], [pp-00022], [pp-00031], [pp-00032].

*Source: Technical Specification v1.1 §3.1, §6 (FR-1), §7; Breakdown PP-020.*

## Acceptance Criteria

- [ ] `RasterSource` interface implemented with a full-image v1 source; the interface is the only consumer-facing contract (no UI component touches image loading or coordinate math directly).
- [ ] Pan, wheel zoom (0.1x–4x), keyboard pan and +/- zoom work on the reference machine; zoom clamps enforced.
- [x] Frame-path discipline verified: no store subscription churn or JSON reads per pan/zoom frame (profiled or asserted by test; the M0 harness from [pp-00001] is reusable here). Evidence: [`docs/perf/F2-VIEWPORT-REPORT.md`](../perf/F2-VIEWPORT-REPORT.md) (pp-00049, #84): zero store, JSON, React and raster work across 90 pan and 90 zoom samples each.
- [ ] Map switching loads another raster through the same seam without state loss in the rest of the app (with [pp-00028]).
- [ ] Canvas marker renderer draws 500 pins (F2) with input-to-frame p95 under 100 ms on the reference machine.

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Build green; perf assertions wired toward the [pp-00035] gate (advisory until that issue lands).
- [x] Related documentation/index updated (if the repo keeps one): README index, `tests/perf/README.md`, `docs/design/viewport-testing.md`, CHANGELOG.

*Source: Technical Specification v1.1 §6 (FR-1), §7; Breakdown PP-020.*
