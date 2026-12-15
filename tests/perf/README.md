# G4 Timing Harness — Measurement Protocol (pp-00001)

Goal **G4** (Tech Spec v1.1 §7): p95 input-to-frame latency **< 100 ms per
interaction class** — pan / zoom / Pin-add / Pin-drag (code names
`pan`, `zoom`, `marker-add`, `marker-drag`) — on the **F2** fixture
(8000×6000 px map, 550 Pins, 320 panels, 900 Event Links, mixed
`playerVisible`, 3 routes), with the thermal-drift protocol below.

## Thermal-drift protocol (binding)

1. **Warm-up:** `warmupRuns` iterations per interaction class
   (default 25) run before any measurement and are **discarded**.
   This brings CPU/GPU and allocator state to steady state.
2. **Interleaved passes:** `interleavedPasses` (default 3) measurement
   passes. Within each pass, classes run in fixed order
   `pan → zoom → marker-add → marker-drag`, each taking
   `samplesPerPass` (default 30) samples. Interleaving spreads thermal
   drift evenly across classes instead of confounding it with class order.
3. **A single cold run is never a pass.** `assertProtocol()` in
   `harness.ts` rejects `warmupRuns < 1`, `interleavedPasses < 2`, or
   `samplesPerPass < 1` — the runner throws before measuring. Reviewers
   must reject any G4 claim based on one cold burst.
4. **Hardware note:** every report records platform/arch/CPU/cores/Node
   version. Numbers are only comparable within the same note; re-measure
   when hardware, OS, or Node changes.

## Running

```bash
npm run fixture:f2          # regenerate tests/fixtures/F2.campaign.json
npm run bench:g4            # run harness, write tests/perf/reports/g4-report.json
npm run bench:g4 -- tests/perf/reports/g4-report.json 7   # custom path/seed
```

Advisory load-profile generators (not perf gates): `npm run fixture:f3` (mid-size
3-map campaign) and `npm run fixture:f4` (single 12000×9000 image), as documented in
[`tests/fixtures/README.md`](../fixtures/README.md). F2 remains the sole `bench:g4`
input wired in CI for pp-00035 monitoring.

The generator and harness run fully offline and finish in seconds
(budget: 60 s wall clock). The harness exits non-zero when any class
p95 ≥ 100 ms — that is the G4 red path (Tech Spec §7: Kill or one
time-boxed 2-day Tiling pivot; second red kills).

## Report format (machine-readable JSON)

```jsonc
{
  "fixtureId": "F2-seed42-<sha256[:12]>",   // identifies exact fixture bytes
  "seed": 42,
  "hardwareNote": "linux/x64 … cores=… node=v22.x",
  "protocol": { "warmupRuns": 25, "interleavedPasses": 3, "samplesPerPass": 30 },
  "results": {
    "pan":        { "interactionClass": "pan",        "count": 90, "p50": 0.1, "p95": 0.3, "max": 1.2, "mean": 0.2 },
    "zoom":       { "interactionClass": "zoom",       "count": 90, "p50": …, "p95": …, "max": …, "mean": … },
    "marker-add": { "interactionClass": "marker-add", "count": 90, "p50": …, "p95": …, "max": …, "mean": … },
    "marker-drag":{ "interactionClass": "marker-drag","count": 90, "p50": …, "p95": …, "max": …, "mean": … }
  },
  "pass": true                                  // true iff all p95 < 100 ms
}
```

## Current scope & next step

Until the map prototype (pp-00002) exists, the harness measures the
**reference workload** per interaction over the F2 marker set
(coordinate transform + bounds-window culling; spatial-index rebuild
for Pin-add; nearest-Pin hit-test for Pin-drag) via `Sampler` in
`harness.ts`.

**Update (pp-00002 landed):** the disposable prototype lives in
`spike/leaflet-prototype/` and its Playwright sampler
(`measure-g4.mjs`) measures real browser input-to-frame behind the
same protocol/statistics/report — it imports `harness.ts`, it does
not reimplement it. Archived verdict: [`docs/spike/G4-REPORT.md`](../../docs/spike/G4-REPORT.md)
(**green**). The local sampler below remains as the cheap,
browser-less signal (`npm run bench:g4`); the two are different
measurements and must not be quoted interchangeably.
