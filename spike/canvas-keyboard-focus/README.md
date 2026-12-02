# Canvas Keyboard-Focus PoC — DISPOSABLE (pp-00006)

> **Quarantine notice:** this directory is a Stage 0 research spike.
> It is not production code, is not imported by `src/`, `tests/`, or
> anything else in the repo, and nothing here graduates into Stage 1
> except the verdict in
> [`docs/spike/canvas-keyboard-focus.md`](../../docs/spike/canvas-keyboard-focus.md).

## What it is

A single-page Leaflet 1.9.4 `CRS.Simple` map with 550 canvas-rendered
Pins over a real example raster (`wilderness.jpg`, 1200×717), used to
answer whether a canvas Pin layer can be keyboard-operable without
switching to DOM/SVG markers.

The demonstrated technique is:

- one DOM focus proxy (the visible **Pins** button);
- a virtual cursor moved with the arrow keys;
- a high-contrast focus ring painted by the canvas;
- a polite live region announcing the active Pin;
- Enter opening a mock read-only Pin card; Escape returning focus;
- a left click on a Pin opening the same card (no zoom on click);
- zoom via the mouse wheel or `+` / `-`; double-click zoom and shift-drag
  box zoom are disabled;
- arrows always move between Pins, wherever focus sits;
- Shift+Arrow pans the map, so arrows never mean two things;
- the card stays in sync: arrows keep moving between Pins while it is open,
  and clicking another Pin updates the open card in place;
- `aria-hidden="true"` on the canvas, since the proxy carries the
  semantics.

There are **not** 550 Tab stops. Tab reaches the Pin browser once;
arrows move within it. This is the composite-widget model the verdict
recommends for Stage 1.

## How to run

The PoC reuses the neighbouring G4 spike's local Leaflet install so it
makes zero network requests:

```bash
# from repo root, once:
cd spike/leaflet-prototype
npm install
npx playwright install chromium   # only needed for verify.mjs

# run the PoC:
cd ../canvas-keyboard-focus
node build.mjs                    # copies Leaflet into gitignored vendor/
node serve.mjs                    # http://127.0.0.1:4173/
```

Manual check: click a Pin, then use the arrow keys, press Enter, then
Escape. A visible panel on the left lists the key model; the gold ring
follows the active Pin and the status chip shows the Pin name and draw
time. The **Pins** button stays Tab-reachable for screen readers, but the
hint no longer teaches Tab or Home/End — they are not part of the model.

The map is the supplied `wilderness.jpg` (1200×717) drawn by an
`L.imageOverlay`; the Pin canvas is transparent above it, so the raster
looks exactly as it does in Photoshop while the Pins stay screen-space
widgets.

## Verify

```bash
cd spike/canvas-keyboard-focus
node verify.mjs
```

`verify.mjs` is a spike check, not a production test suite. It asserts
one focus proxy, canvas hidden from assistive technology, arrow movement,
movement, live-region announcement, Enter/Escape card focus, and a
focus-move draw p95 under the 100 ms P-1 budget. It does not replace a
manual screen-reader pass (NVDA/Orca/VoiceOver).

## Files

| File | Role |
|---|---|
| `index.html` | Page shell, visible Pin browser, help text, live region, Pin card |
| `poc.js` | Leaflet map, canvas Pin layer, virtual cursor, focus ring, announcements |
| `build.mjs` | Copies Leaflet 1.9.4 from the G4 spike into gitignored `vendor/` |
| `serve.mjs` | Localhost-only static server (Node built-ins only) |
| `verify.mjs` | Playwright keyboard/focus smoke check |
