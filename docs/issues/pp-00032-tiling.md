[pp-00032] Implement tiling raster source behind the Viewport Seam

## Description

Milestone M4. Implements tiling (requirement R1.4) per Technical Specification v1.1 §7/§11 — deliberately deferred to here, behind the seam, per the approved prioritization (paying the abstraction twice was rejected; only a Stage 0 G4-red with the Tiling-pivot decision could have pulled it earlier — that did not happen).

Scope:
- Tile pyramid generation for imported maps (deterministic generator, writes into `maps/<map-id>/tiles/` — the directory the reader reserved from day one).
- Tiled `RasterSource` implementation behind the unchanged seam interface from [pp-00018]; swap is signature-compatible by contract.
- Fallback: flat-raster source retained for smaller maps (threshold documented); tiling activates above the threshold or on explicit choice.
- No geo context: pixel coordinates only (OQ6 standing decision).
- Frame-path discipline (T1–T4 spirit): tile fetch/decode must not run in the interaction frame path beyond Leaflet's native tile handling.
- Must not delay M0-contracted work: this is the M4 slot as originally planned and confirmed in the breakdown.

Success bar: 12000x9000 px maps pan/zoom fluidly without violating the P-1 budget (the F4 advisory profile becomes testable).

Epic: perf. Depends on [pp-00018] (seam contract).

*Source: Technical Specification v1.1 §7, §11 (Stage 1 scope: tiling inside Stage 1, behind the seam); Breakdown PP-043.*

## Acceptance Criteria

- [ ] Tile pyramid generator produces a deterministic tile set for any imported map size; output lands in `maps/<map-id>/tiles/`.
- [ ] Tiled raster source implements the [pp-00018] seam interface without signature changes; fallback threshold to flat raster is documented and configurable.
- [ ] F4 profile (12000x9000) pans and zooms within the P-1 budget on the reference machine (measured with the [pp-00001] harness).
- [ ] Coordinate space remains pure pixel (`CRS.Simple`); no geo metadata is introduced (OQ6 respected).
- [ ] Existing seam tests and P-1 assertions remain green with the tiled source active.

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Perf results recorded against F4 and merged into the [pp-00035] gate data.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §7, §11; Breakdown PP-043.*
