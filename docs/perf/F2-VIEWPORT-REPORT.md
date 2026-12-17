# F2 Viewport Frame-Path Report — browser, advisory (pp-00049, #84)

Machine-readable companion: [`f2-viewport-report.json`](./f2-viewport-report.json).
Produced by `npm run bench:viewport` (`tests/perf/browser/`). Protocol:
[`tests/perf/README.md`](../../tests/perf/README.md) (thermal-drift, binding).

## Verdict: GREEN (advisory, not a CI gate)

Every interaction class is below the **100 ms p95** budget (G4 / P-1) on the F2
fixture, measured in the production viewport path (`MapViewport`, the Leaflet
surface and the contained raster read) in headless Chromium. The frame-path
counters show no store, JSON, React or raster work during pan or zoom frames.

This report is evidence toward the pp-00035 hard CI gate. It is **not** that gate:
it runs on one machine, is not wired into CI, and its numbers are only comparable
within the hardware note below.

## Measurement

| Field | Value |
|---|---|
| Fixture | `F2-seed42-d57a7b916bd0` (seed 42, 8000×6000 px Map, 550 Pins) |
| Hardware note | `linux/x64 12th Gen Intel(R) Core(TM) i7-12800H cores=20 node=v26.15.0` |
| Browser / Leaflet | Chromium 159.0.8154.6 (headless, no GPU) / Leaflet 1.9.4 |
| Viewport | 1920×1080 window; map container 1600×1080 (inspector column of the app grid) |
| Protocol | 25 warm-up runs per class (discarded), then 3 interleaved passes × 30 samples per class (90 measured per class) |
| Sample | dispatch → two painted frames (`requestAnimationFrame`×2), as in the G4 spike |
| Production code | `MapViewport`, `createLeafletMapSurface`, `createFullImageRasterSource`, `CoordMapper`, `pinLayer` — built with the app's Vite/React production toolchain |

### Input-to-frame latency (ms)

| Class | n | p50 | p95 | max | mean | Budget p95 | Result |
|---|---|---|---|---|---|---|---|
| pan | 90 | 33.300 | 33.500 | 33.700 | 33.263 | < 100 | pass |
| zoom | 90 | 33.300 | 33.600 | 33.600 | 33.296 | < 100 | pass |
| marker-add | 90 | 32.600 | 33.200 | 33.600 | 32.561 | < 100 | pass |
| marker-drag | 90 | 32.650 | 33.300 | 33.500 | 32.672 | < 100 | pass |

Every class sits on the two-frame floor (about 33 ms at 60 Hz). The floor is the
measurement's, not the viewport's: see the synchronous-work table below.

### Synchronous frame work (ms)

Time from dispatch until the input handlers, the seam and the canvas redraw return,
before any frame is painted. This is the JavaScript cost of the frame path itself.

| Class | p50 | p95 | max | mean |
|---|---|---|---|---|
| pan | 0.400 | 0.500 | 0.700 | 0.361 |
| zoom | 0.200 | 0.600 | 1.200 | 0.288 |
| marker-add | 0.600 | 1.000 | 1.600 | 0.626 |
| marker-drag | 0.500 | 0.855 | 1.200 | 0.503 |

## Frame-path counters

Totals over the 90 measured samples of each class. Zero means the probe saw the
event fire and nothing else happened; see the positive control below.

| Counter | pan | zoom | marker-add | marker-drag |
|---|---|---|---|---|
| Store notifications | 0 | 0 | 0 | 0 |
| `JSON.parse` / `JSON.stringify` | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| React commits | 0 | 0 | 0 | 0 |
| Raster reads / object URLs created | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| `CoordMapper.settle` | 90 | 90 | — | — |
| Leaflet `moveend` | 90 | 90 | — | — |
| Canvas Pin draws (`arc`) | 4545 (≈50 per sample) | 12780 (≈142 per sample) | 4680 (≈52 per sample) | 4680 (≈52 per sample) |

- `settle` equals `moveend` and both equal the sample count: one settled-view refresh
  per completed move, none per frame (ADR-002, pp-00045).
- Pins are really painted on every sample (the canvas draws the windowed Pins), so the
  zero work counters are not the result of a view with nothing on screen.
- Zoom samples draw about 2.8× the Pins of pan samples. The probe counts draws, not
  redraws, so the split between redraws and visible Pin count is not broken out here.

**Positive control.** Before measuring, the page fires each counted event once
(JSON parse and stringify, a store update, an object URL, a canvas arc, a raster
read, a settle and a `moveend`). Every counter moved (`probeCheck.blindSpots` is empty).
React commits are shown by the mount commit (`reactCommitsSeen > 0`), since a
synthetic commit would itself be work.

## What this does and does not show

**Shows:** on this machine and fixture, the production viewport keeps the F2 frame
path well inside the 100 ms p95 budget; pan and zoom run no store, JSON, React or
raster work per frame; each completed move refreshes the settled view once.

**Does not show:**

- **Input-to-frame is floored at two frame intervals.** The ~33 ms numbers are mostly
  that floor. The frame-work table is the JavaScript cost; canvas rasterisation and
  compositing happen after the handlers return and are inside the latency number.
- **Inputs are DOM events, not OS input.** Pan and zoom are dispatched as keydown
  events on the "Browse pins" focus proxy, so the React handler, `handleKey` and Leaflet
  run exactly as for a key press. Pointer drag and wheel/pinch are not measured here;
  they remain manual checks.
- **marker-add and marker-drag are Pin-set updates, not CRUD or a drag gesture.** They
  call the seam's `setMarkers` port with 551 Pins (add) or one Pin moved (drag). Pin
  creation, editing and drag belong to #16, #17 and #19.
- **Headless and GPU-less.** A desktop GPU, WebKitGTK (the Tauri webview) or a
  different display may change the absolute numbers. Re-measure there before quoting
  them for the reference machine.
- **The page is the viewport, not the whole app.** It mounts `MapViewport` in the app's
  layout classes without the top bar or inspector. The React commit counter covers
  this subtree and any other React root in the page.
- **Single run.** The protocol's warm-up and interleaved passes control thermal drift
  within the run. Variation between runs or machines is not measured here.

## Relationship to other measurements

- [`G4-REPORT.md`](../spike/G4-REPORT.md) is the Stage 0 prototype's verdict on a
  disposable Leaflet page. It is archived evidence, not a production number.
- `npm run bench:g4` is the cheap, browser-less CPU signal over the same F2 Pin
  set. It is not interchangeable with this report.
- Hard CI enforcement of these budgets is pp-00035 (#32).

## Reproduce

```bash
npm run bench:viewport                       # writes docs/perf/f2-viewport-report.json
npm run bench:viewport -- /tmp/f2.json 42    # custom report path and seed
```

Requires the spike's Playwright Chromium (`cd spike/leaflet-prototype && npm install
&& npx playwright install chromium`). The command exits non-zero on a red verdict,
on an inconsistent report, or on any page error.
