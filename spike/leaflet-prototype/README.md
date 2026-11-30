# Leaflet CRS.Simple Measurement Prototype — DISPOSABLE (pp-00002)

> **Quarantine notice:** this directory is a Stage 0 measurement
> attraction. It is not production code, it is not imported by
> `src/`, `tests/`, or anything else in the repo, and nothing here
> graduates into Stage 1 except the numbers archived in
> [`docs/spike/`](../../docs/spike/G4-REPORT.md). It deliberately
> has no schema, no persistence, no seams, no store.

## What it is

A minimal Leaflet map used solely as the G4 measurement target
(Tech Spec v1.1 §7, P-1/P-2: p95 input-to-frame < 100 ms per
interaction class at ≥ 8000×6000 px on F2):

- Leaflet 1.9.4, `CRS.Simple`, one full-raster `L.imageOverlay`
  (generated 8000×6000 px PNG, no tiling)
- 550 Pins from the F2 fixture (`tests/fixtures/F2.campaign.json`,
  root: `npm run fixture:f2`) on Leaflet's built-in canvas renderer
- Instrumentation hooks (`window.__G4_PROTO__`) for the four
  interaction classes: `pan`, `zoom`, `marker-add`, `marker-drag`
  (code names; user-facing copy would say "Pin")

## How to run

```bash
# from repo root first:
npm run fixture:f2
cd spike/leaflet-prototype
npm install
npx playwright install chromium
npm run measure   # build + measure -> ../../docs/spike/g4-report.json
npm run serve     # or just serve it and open the page manually
```

`npm run build` generates (gitignored, never committed):
`vendor/leaflet.{js,css}` (vendored locally — the prototype makes
zero network requests), `f2-data.js` (F2 Pin coordinates), and
`raster-8000x6000.png` (full raster).

## Layers

| File | Role |
|---|---|
| `index.html` / `prototype.js` | The prototype + `__G4_PROTO__` hooks |
| `generate-raster.mjs` | 8000×6000 PNG generator (node:zlib only) |
| `build.mjs` | Vendors Leaflet, extracts F2 coordinates, generates raster |
| `serve.mjs` | Localhost-only static server (node:http) |
| `measure-g4.mjs` | Playwright sampler + pp-00001 protocol (imports the root harness, does not reimplement it) |

## Caveats

See [`docs/spike/G4-REPORT.md`](../../docs/spike/G4-REPORT.md):
two-rAF frame-interval floor (~30 ms at 60 Hz, conservative),
API-dispatched (not pointer-synthesized) interactions, headless
GPU-less Chromium, prototype ≠ production viewport.
