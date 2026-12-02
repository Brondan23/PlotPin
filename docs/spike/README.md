# Stage 0 Spike Reports (pp-00002)

Archived exit artifacts of the Stage 0 spike window (Tech Spec v1.1 §10).
The G4 measurement report lives here (committed, unlike the regenerable
`tests/perf/reports/` output):

| Report | File | Status |
|---|---|---|
| G4 Leaflet CRS.Simple prototype measurement | [`G4-REPORT.md`](./G4-REPORT.md) + [`g4-report.json`](./g4-report.json) | **Green** — p95 < 100 ms on all four classes |
| Canvas keyboard-focus verdict (pp-00006) | [`canvas-keyboard-focus.md`](./canvas-keyboard-focus.md) | **Feasible** — single focus proxy + virtual cursor; PoC in [`spike/canvas-keyboard-focus/`](../../spike/canvas-keyboard-focus/README.md) |
| Persistence design specification (pp-00003) | [`../design/persistence-design.md`](../design/persistence-design.md) | **Accepted** — PM sign-off 2026-11-30 (PR #43) |

The disposable prototype that produced it is quarantined in
[`spike/leaflet-prototype/`](../../spike/leaflet-prototype/README.md);
nothing from it graduates to Stage 1 except the numbers.
