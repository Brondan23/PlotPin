# F2 Viewport Frame-Path Report — browser, advisory (pp-00049, #84)

Machine-readable companion: [`f2-viewport-report.json`](./f2-viewport-report.json).
Produced by `npm run bench:viewport` (`tests/perf/browser/`). Protocol:
[`tests/perf/README.md`](../../tests/perf/README.md) (thermal-drift, binding).

## Verdict: GREEN (advisory, not a CI gate); reference-machine criterion NOT MET

Every interaction class is below the **100 ms p95** budget (G4 / P-1) on the F2
fixture, measured in the production viewport path (`MapViewport`, the Leaflet
surface and the contained raster read) in headless Chromium. The frame-path
counters show no store, React or raster work during pan or zoom frames, and no JSON calls through the globals the probe wraps (see *Counters see only global calls* below).

**Not met yet: the #84 / pp-00018 criterion "500 Pins under 100 ms p95 on the
reference machine".** This run used the reference host (CachyOS, the machine the
CHANGELOG 2026-12-03 entry calls the reference machine) but a different engine:
headless Chromium, not the Tauri WebKitGTK webview that ships. That criterion stays
open until the same protocol runs in WebKitGTK. The 500-Pin figure is also met by
the F2 fixture's 550 Pins, which is within the "500+" F2 definition in Tech Spec §8.

This report is evidence toward the pp-00035 hard CI gate. It is **not** that gate:
it runs on one machine, is not wired into CI, and its numbers are only comparable
within the hardware note below.

## Measurement

| Field | Value |
|---|---|
| Fixture | `F2-seed42-d57a7b916bd0` (seed 42, 8000×6000 px Map, 550 Pins) |
| Hardware note | `linux/x64 12th Gen Intel(R) Core(TM) i7-12800H cores=20 node=v26.15.0 os="CachyOS" browser=chromium/159.0.8154.6 leaflet=1.9.4 sampler=playwright-viewport` (verbatim from the JSON) |
| Browser / Leaflet | Chromium 159.0.8154.6 (headless, no GPU) / Leaflet 1.9.4 |
| Viewport | 1920×1080 window; map container 1600×1080 (the app grid's 20 rem inspector column is reserved but left empty, so the map has the app's width) |
| Protocol | 25 warm-up runs per class (discarded), then 3 interleaved passes × 30 samples per class (90 measured per class) |
| Sample | dispatch → two painted frames (`requestAnimationFrame`×2), as in the G4 spike |
| Production code | `MapViewport`, `createLeafletMapSurface`, `createFullImageRasterSource`, `CoordMapper`, `pinLayer`, run from a production bundle of the bench page (React and Leaflet minified, via the bench's own Vite config in `tests/perf/browser/`) |
| Renderer | Frozen double-ring palette (pp-00020), including the larger brighter-ring GM-only variant: three `arc` passes per Pin (halo, outer ring, core). **This archived run predates the 2026-12-26 Pin icon renderer**; its `canvasArcs` counts are historical and have not been re-measured for the icon renderer |
| Host | CachyOS (reference host), recorded as `os=` in the hardware note |

Re-measured 2026-12-21 after the pp-00020 frozen Pin renderer (including the
GM-only larger/brighter variant) replaced the neutral single-glyph renderer.
The advisory verdict and WebKitGTK caveat are unchanged.

### Input-to-frame latency (ms)

| Class | n | p50 | p95 | max | mean | Budget p95 | Result |
|---|---|---|---|---|---|---|---|
| pan | 90 | 33.300 | 33.555 | 33.700 | 33.246 | < 100 | pass |
| zoom | 90 | 33.300 | 33.500 | 33.600 | 33.301 | < 100 | pass |
| marker-add | 90 | 32.350 | 33.055 | 33.500 | 32.362 | < 100 | pass |
| marker-drag | 90 | 32.500 | 32.955 | 33.300 | 32.448 | < 100 | pass |

Every class sits on the two-frame floor (about 33 ms at 60 Hz). The floor is the
measurement's, not the viewport's: see the synchronous-work table below.

### Synchronous frame work (ms)

Time from dispatch until the input handlers, the seam and the canvas redraw return,
before any frame is painted. This is the JavaScript cost of the frame path itself.

| Class | p50 | p95 | max | mean |
|---|---|---|---|---|
| pan | 0.600 | 0.800 | 1.100 | 0.607 |
| zoom | 0.450 | 0.655 | 1.600 | 0.476 |
| marker-add | 0.800 | 1.000 | 1.300 | 0.763 |
| marker-drag | 0.700 | 1.100 | 1.500 | 0.701 |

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
| Canvas Pin draws (`arc`, 3 per Pin; the icon renderer now counts `canvasPinStrokes`) | 13635 (≈152 per sample) | 38340 (≈426 per sample) | 14040 (≈156 per sample) | 14040 (≈156 per sample) |

- `settle` equals `moveend` and both equal the sample count: one settled-view refresh
  per completed move, none per frame (ADR-002, pp-00045).
- Pins are really painted on every sample (the canvas draws the windowed Pins), so the
  zero work counters are not the result of a view with nothing on screen.
- The frozen renderer (pp-00020) paints three `arc` passes per Pin (halo ring, dark
  outer ring, core), so the arc counter triples from the pp-00049 neutral-glyph
  baseline (4545 pan / 12780 zoom / 4680 add / 4680 drag). Each glyph still averages
  ≈50 per pan sample and ≈142 per zoom sample, and synchronous frame work stays
  under 2 ms p95.
- Zoom samples draw about 2.8× the Pins of pan samples. The probe counts draws, not
  redraws, so the split between redraws and visible Pin count is not broken out here.

**Positive control.** Before measuring, the page fires each counted event once
(JSON parse and stringify, a store update, an object URL, a canvas arc, a raster
read, a settle, a `moveend`, and a forced synchronous React re-render of the same tree).
Every counter moved (`probeCheck.blindSpots` is empty). A blind probe would show the same
zeros as a clean frame, so this check is what makes the zeros evidence.

## What this does and does not show

**Shows:** on this machine and fixture, the production viewport keeps the F2 frame
path well inside the 100 ms p95 budget; pan and zoom run no store, React or
raster work per frame; each completed move refreshes the settled view once.

**Does not show:**

- **Input-to-frame is floored at two frame intervals.** The ~33 ms numbers are mostly
  that floor. The frame-work table is the JavaScript cost; canvas rasterisation and
  compositing happen after the handlers return and are inside the latency number.
- **Inputs are DOM events, not OS input.** Pan and zoom are dispatched as keydown
  events on the "Browse pins" focus proxy, so the React handler, `handleKey` and Leaflet
  run exactly as for a key press. Pointer drag and wheel/pinch are not measured here;
  they remain manual checks (pp-00018 covers wheel zoom, so that criterion stays open too).
- **The add and drag classes are Pin-set updates, not CRUD or a drag gesture.** The
  `marker-add` and `marker-drag` classes call the seam's `setMarkers` port with 551 Pins
  (add) or one Pin moved (drag). Pin creation, editing and drag belong to #16, #17 and #19.
- **Counters see only global calls.** The probe wraps `JSON.parse`, `JSON.stringify`,
  `URL.createObjectURL` and the canvas `stroke` on their globals. A caller that captured
  a reference before the probe was installed would not be counted. The positive
  control proves the probe sees calls through the globals, not every possible path.
- **Headless and GPU-less.** A desktop GPU, WebKitGTK (the Tauri webview) or a
  different display may change the absolute numbers. Re-measure there before quoting
  them for the reference machine.
- **The page is the viewport, not the whole app.** It mounts `MapViewport` in the app's
  layout classes without the top bar or inspector. The React commit counter covers
  this subtree and any other React root in the page.
- **Single run.** The protocol's warm-up and interleaved passes control thermal drift
  within the run. Variation between runs or machines is not measured here.

## Verification

Heavy-tier gates for pp-00049, as run during development:

- On the final code of this branch: `npm run typecheck`, `npm run lint`, `npm test`
  (362 unit tests), `npm run bench:g4` and `npm run bench:viewport` (this report).
- On the first commit of this branch (`8eb193f`): `npm run schema:check`,
  `npm run test:core`, `npm run test:persistence`, `npm run test:leak` and
  `npm run frontend:build`, all green. The later review fixes changed only test
  tooling, docs and the bench page, so no Rust, `src/` or schema code changed since.
  CI re-runs all of them on the pull request.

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
