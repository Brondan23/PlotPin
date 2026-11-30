# G4 Measurement Report — Leaflet CRS.Simple Prototype (pp-00002)

Stage 0 spike, exit artifact 1 of 4 (Tech Spec v1.1 §10). Companion
machine-readable report: [`g4-report.json`](./g4-report.json) (same
directory, committed). Protocol: [`tests/perf/README.md`](../../tests/perf/README.md).

## Verdict: GREEN

**p95 input-to-frame < 100 ms on all four interaction classes** on
the F2 fixture, under the thermal-drift protocol. No red-path
trigger (Kill / Tiling pivot) resulted from this run. This verdict
covers the disposable prototype configuration below — it does not
certify the Stage 1 production viewport, which must re-measure
(P-1/P-2 CI gates) once built.

| Interaction class | n | p50 (ms) | p95 (ms) | max (ms) | mean (ms) | Budget p95 | Result |
|---|---|---|---|---|---|---|---|
| pan | 90 | 30.300 | 30.800 | 30.900 | 30.050 | < 100 ms | pass |
| zoom | 90 | 30.500 | 30.800 | 31.000 | 30.349 | < 100 ms | pass |
| marker-add (Pin-add) | 90 | 30.100 | 30.655 | 30.800 | 29.879 | < 100 ms | pass |
| marker-drag (Pin-drag) | 90 | 29.450 | 30.500 | 30.700 | 29.291 | < 100 ms | pass |

Failed classes: **none.**

## Measurement setup (what was actually measured)

- **Prototype:** `spike/leaflet-prototype/` — disposable, quarantined
  from production code (no `src/` import; its own `package.json`).
  Nothing in it graduates to Stage 1 except these numbers.
- **Map:** Leaflet 1.9.4, `CRS.Simple`, one full-raster
  `L.imageOverlay` of a generated 8000×6000 px PNG (grayscale grid,
  no tiling), `fitBounds` to the full map.
- **Pins:** 550 `L.circleMarker`s from the F2 fixture
  (`F2-seed42-d57a7b916bd0`, seed 42) on Leaflet's built-in canvas
  renderer (`L.canvas`) — one canvas, the disposable stand-in for
  the production canvas-layer path (Architecture Doc fork B2).
  DOM markers were deliberately not used: that rendering strategy
  was already rejected for Stage 1.
- **Instrumentation:** `window.__G4_PROTO__.measureSample(cls)` in
  `prototype.js`. Each sample dispatches the interaction through
  the Leaflet map API (`setView` / `setZoom` / add Pin / move Pin
  one drag step), then waits two `requestAnimationFrame`s, so the
  sample is input → painted frame. The Playwright sampler
  (`measure-g4.mjs`) is the `PlaywrightSampler` promised by
  pp-00001; protocol, statistics, and report come from the root
  harness (`tests/perf/harness.ts`, imported, not reimplemented).
- **Protocol (binding, pp-00001):** warm-up 25 runs per class
  (discarded), then 3 interleaved passes × 30 samples per class
  (90 samples per class). A single cold run is never a pass and
  `assertProtocol` enforces it in the runner.

## Environment

Hardware / versions are recorded verbatim in `g4-report.json`
(`hardwareNote`); summary for this run:

- Hardware: `linux/x64 12th Gen Intel(R) Core(TM) i7-12800H cores=20 node=v26.13.0`
- Browser: Chromium 159.0.8154.6 (Playwright headless), viewport 1920×1080
- Leaflet: 1.9.4 · Fixture: `F2-seed42-d57a7b916bd0` (seed 42)
- Sampler: `playwright-prototype` · Date: 2026-11-30

Numbers are only comparable within the same hardware note; re-measure
when hardware, OS, browser, or Leaflet changes.

## Caveats (read before citing the numbers)

1. **Frame-interval floor.** Two rAFs at ~60 Hz impose a ~30 ms
   floor (2 × 16.7 ms). Observed p50/p95 ≈ 28–31 ms sit at that
   floor, i.e. the frame-path *work* component is small relative to
   the wait — the measurement is conservative (it overestimates
   work), and the 100 ms budget is cleared with ~3× margin. It
   does not discriminate work below the frame interval; Stage 1 CI
   should keep the same method so numbers stay comparable.
2. **API-dispatched, not pointer-synthesized.** Pan/zoom/drag are
   dispatched through the Leaflet API, not synthesized mouse
   events. The frame path (transform + raster + canvas redraw) is
   measured honestly; pointer-event dispatch overhead is not.
3. **Headless, GPU-less.** Headless Chromium without a GPU. A
   GPU-backed desktop run can only be expected to be faster on
   raster composition, but that is an expectation, not a measurement.
4. **Prototype ≠ production viewport.** Production will add the
   canvas layer, `CoordMapper`, hit-testing, and React shell.
   Those are new work and must pass the same G4 gates on F2 before
   Stage 1 exit (Tech Spec §7, P-1/P-2).

## Reproduce

```bash
# from repo root
npm run fixture:f2            # deterministic F2 fixture (seed 42)
cd spike/leaflet-prototype
npm install                   # spike-local deps only (leaflet, playwright)
npx playwright install chromium
npm run measure               # build + run; writes ../../docs/spike/g4-report.json
```

Exit code is non-zero on red (any class p95 ≥ 100 ms), matching
`npm run bench:g4` (pp-00001 local sampler, which remains a
different, cheaper signal — CPU-work only, no browser).

## Red-path consequence

Green ⇒ the red path (Kill, or one time-boxed 2-day Tiling pivot;
second red kills — Tech Spec §7) is **not triggered** by this
spike. Tiling (R1.4) remains a Stage 1 option behind the Viewport
Seam, not a spike outcome.
