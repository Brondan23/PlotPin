# PlotPin ADR-002 — Viewport Seam: canvas layer + imperative bridge

- Status: Accepted
- Date: 2026-11-29
- Context: Tech Spec §6 FR-1 + Architecture Doc §3.2 / §3.3 / §5.6
- Decision: Single canvas overlay with rbush hit-testing from day one;
  Leaflet instance owned by one `MapViewport` component via `ref`
  (imperative bridge, ~150 lines). Zero React reconciliation in the frame
  path. `CoordMapper` owns all screen ⇄ map-pixel arithmetic and is the
  only module that multiplies by zoom factors; results cached per
  `(mapId, transformVersion)`.
- Consequences: One rendering path to test; predictable F2 perf.
  Accessibility loss compensated by keyboard-driven Pin list + lookup bar.
  R1.4 tiling drops in behind `RasterSource` without touching callers.
- Rejected: DOM/SVG markers (500+ node churn at F2); WebGL overlay
  (overkill for 500 Pins, dependency weight); `react-leaflet`
  (reconciliation inside the frame path by design).
