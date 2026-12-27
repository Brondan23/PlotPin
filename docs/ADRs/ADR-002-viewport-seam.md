# PlotPin ADR-002 — Viewport Seam: raster, coordinate mapping, and overlays

- Status: Accepted
- Date: 2026-11-29
- Owners: pp-00018 (viewport seam / raster + interaction plumbing), pp-00032 (tiling, deferred)
- Frozen sources: Tech Spec v1.1 §3.1, §3 (Georef ruling, OQ6), §6 FR-1, §7 (P-1/P-2), §8 (F2/F4), §10, §11 (R1.4 inside Stage 1), §13; Architecture & Design Doc §3.1–§3.2, §4 (decision B), §5.3–§5.6; ADR-004 (OQ6 Step 1, no georeferencing in v1); Visual UX Wireframes Iteration 4 (viewport layout).

## Context

The viewport must render a fantasy-map raster in `CRS.Simple` pixel space, place
Pins/routes/party overlays over it, and stay fluid on the F2 reference fixture
(P-1 < 100 ms p95 for pan/zoom). The architecture allows exactly two seams; the
viewport seam isolates raster loading and coordinate transforms so rendering can
evolve (notably tiling R1.4) without leaking image/transform details into UI or
domain code (Tech Spec §3.1, Architecture Doc §3.1).

OQ6 Step 1 is decided: no georeferencing in v1 (ADR-004). Pixel coordinates are
the only spatial contract. Any future reversal is constrained by T1–T4.

## Decision

The Viewport Seam is the only module that owns:

- **Raster source abstraction.** `RasterSource` (`viewport/RasterSource.ts`) loads
  a map and returns a `LoadedRaster` that can be mounted as a Leaflet layer.
  v1 uses a full-image source (`L.ImageOverlay`); the consumer-facing contract is
  `load(map, basePath) -> LoadedRaster` / `toTileLayer()` and nothing outside
  `viewport/` knows whether the raster is one image or many tiles.
- **Coordinate mapping.** `CoordMapper` (screen ⇄ map-pixel ⇄ marker geometry) is
  the only home of image-to-screen arithmetic. No component outside `viewport/`
  multiplies by zoom factors or reimplements image bounds/scale math.
- **Viewport interaction plumbing.** Pan (drag), wheel/pinch zoom (0.1x–4x),
  keyboard pan, and +/- zoom are Leaflet interactions wired through the seam;
  the frame path performs no JSON reads and no React reconciliation.
- **Overlay placement contract.** Pin/route/party overlays consume seam
  coordinates; the renderer reads store-derived state but does not own transform
  math. Mode switches (GM/Player) re-project state; they never reload the map.

A single canvas overlay with rbush hit-testing is the rendering strategy (F2,
500 Pins). The Leaflet instance is owned by one `MapViewport` component via an
imperative ref/bridge; React drives authoring through commands, Leaflet drives
viewport through events.

### Contained asset read (pp-00044, binding)

The Campaign folder stays the only source of image bytes, and the Storage Seam stays
the only door to it:

- `StorageClient.readAsset(dir, path) -> { mediaType, bytes }` is the consumer-facing
  contract. The Rust core (`read_asset`) re-applies the asset-path grammar, rejects
  absolute/drive/UNC paths and parent-directory segments, canonicalizes the resolved
  file so a symlink escape is caught, requires a regular file, and requires the bytes
  to carry the signature of PNG, JPEG or WebP. Anything else is a typed `InvalidPath`.
- The IPC payload is `{ mediaType, dataBase64 }`. Base64 keeps one identical envelope
  for the Tauri shell and the process-level probe (which speaks JSON lines); the
  WebView decodes it once per Map load, never on the frame path.
- The Viewport Seam receives an injected `ReadAsset` port rather than importing the
  Storage Seam, so `viewport/` still depends on domain types only and `ui/` never
  imports image-loading code.
- The v1 full-image source converts the bytes into a local object URL
  (`Blob` → `URL.createObjectURL`), mounts one `L.ImageOverlay` with bounds derived
  from the Map's declared pixel dimensions, and revokes the URL through
  `LoadedRaster.release()`. No fetch, no sockets and no Tauri asset protocol is
  involved, so the zero-network rule is unchanged.
- `RasterSource.load`, `LoadedRaster.toTileLayer()` and the consumer signatures remain compatible with R1.4 (which swaps implementations); `LoadedRaster.release()` revokes the object URL once its layer is gone (idempotent).

### Pan and zoom (pp-00045)

`maps[].initialView.zoom` is a **scale multiplier** (1 = 100%; 0.5 = half size),
not a Leaflet zoom level. The seam owns the conversion and the clamp; nothing
outside `viewport/` does zoom arithmetic:

- `zoom = log2(clamp(scale, 0.1, 4))` — i.e. `MIN_ZOOM = log2(0.1)`, `MAX_ZOOM = 2`.
  Leaflet runs with `zoomSnap: 0` so fractional zoom survives (WebKitGTK reports
  `Browser.any3d`, and Leaflet only honours `zoomSnap` then; the jsdom test suite
  stubs `WebKitCSSMatrix` to exercise the fractional path).
- `initialView.x`/`y` are image pixels, origin top-left, y down. The view is
  applied as `setView([imageHeight - y, x], zoom)` — CRS.Simple, y axis flipped.
- Built-in Leaflet interactions that would fight the seam are disabled:
  `keyboard` (replaced by the seam handler below), `doubleClickZoom`,
  `boxZoom`, `zoomAnimation`, `fadeAnimation`, `markerZoomAnimation`, and
  drag `inertia` (settle stays deterministic). Wheel, pinch and drag stay on.
- Viewport keys: `+`/`=`/`-` zoom by `KEY_ZOOM_STEP` (0.5), `Shift+Arrow` pans by
  `KEY_PAN_DELTA_PX` (80). They are one key model, `MapSurface.handleKey(event)`,
  reached from the "Browse pins" focus proxy (pp-00048), which forwards every key
  it does not own. The Leaflet container is not a keyboard stop.
- The frame path is unchanged: pan/zoom frames do no store, JSON or React work.
  `CoordMapper` (`src/viewport/coordMapper.ts`) is the seam's settled-view cache;
  it is refreshed only on `moveend` (Leaflet fires it synchronously from `setView`,
  which is how `show()` settles the cache before returning), keyed per Map with a
  `transformVersion` that bumps only when the view actually changed. `clear()`
  forgets the cleared Map's entry. The Pin overlay uses separate live Leaflet
  conversions during gestures and does not change the settled-view cache.
- **Escape hatches.** `MapSurface` exposes `readonly mapper` (the settled-view cache)
  and `readonly leaflet` (the Leaflet instance) for seam-internal consumers and
  tests — the canvas overlay (#82) needs both. `ui/` must not read either; the seam
  remains the only supported path into Leaflet for the rest of the app. There is no
  lint gate for this yet; it is a contract, reviewed in PR review.

### Pin renderer: neutral to frozen (pp-00047, pp-00020)

The surface owns one non-interactive, `aria-hidden` canvas. It receives the
active Map's Pin snapshot through `setMarkers(mapId, markers)`, independently of
raster loading. An RBush of image-pixel positions is rebuilt when the snapshot
changes; a padded viewport query limits the Pins painted on each redraw.

`viewport/pinIcons.ts` owns the four Pin shapes — flag (Location), figure
(NPC), exclamation mark (Quest) and keyhole (Secret) — in one 24×24 design box
whose anchor point sits on the Pin's map position; `viewport/pinTokens.ts` owns
the icon palette and `pinVisualFor`. Player-visible Pins draw the icon filled in
parchment (`#f3e6c4`) on a 5 px ink casing (`#1a120c`) with the drop shadow.
GM-only Pins (hidden from players, `playerVisible !== true`, fail-safe S7)
reserve the outline construction: the same icon with no fill, 4 px larger
(`PIN_GM_ONLY_ICON_SIZE`). No category, presentation state or decoration selects
the outline. `pinLayer.ts` paints the casing (with shadow), then the icon;
query bounds and the pick box use the largest GM-only icon, and the two-tone
rounded focus frame clears it. The layer reports hover through
`MapSurface.onPinHover(listener)` as the Pin under the pointer plus its icon's
top-centre (null on leave, while dragging, or between `movestart` and
`moveend`). The UI shows the GM hover tooltip by writing the shared label
directly into a ref'd DOM node, with no React render per pointer move. The
outlined icon is echoed redundantly in the tooltip and Pin card via the shared
visibility label.

*(Amended 2026-12-26: the frozen colour-coded round Pin glyph is superseded by
the icon system — shape, not colour, identifies a Pin type, and the reserved
GM-only meaning moves from a hollow circle to an outlined icon. The wireframe
remains historical evidence; Technical Specification FR-2 carries the same dated
amendment.)*

### Pin selection: click, virtual cursor, focus frame (pp-00048)

The pp-00006 verdict is implemented behind the seam, so click and keyboard
selection resolve through one coordinate mapping:

- **Hit-testing** stays in the canvas layer. A canvas click is resolved through
  Leaflet's `click` event (which suppresses the click after a drag) and
  `containerPointToMapPixel`; reach is the Pin's icon box plus 4 px, converted
  once per click so it survives every zoom level. `MapSurface.onPinPick(listener)` reports the
  Pin, or null for empty map.
- **Virtual cursor.** `nearestPin()` starts at the Pin nearest the middle of the
  view; `stepPinCursor(from, direction)` moves to the nearest Pin in a direction
  (lateral offset weighted so straight-ahead wins; document order breaks ties).
  Both work on image pixels, which are uniformly scaled, so no zoom arithmetic
  leaves `CoordMapper`.
- **Focus frame.** `focusPin(pinId)` paints a two-tone rounded frame (dark
  casing, then a high-contrast stroke) 6 px outside the Pin's icon box on the
  same canvas and pans the Pin into view with a margin (WCAG 2.4.11). The
  surface never decides which Pin is framed: the UI passes the cursor Pin, or
  the selected Pin when nothing is browsed.
- **Focus proxy.** One visually hidden button, accessible name "Browse pins", is the only
  Tab stop for Pins. Plain arrows step the cursor, Enter selects the Pin under it
  (or starts browsing when the cursor is nowhere), Escape clears the selection
  and the cursor and returns focus to the proxy; other keys are forwarded to
  `handleKey`. Activating the proxy starts browsing and never moves a cursor
  that already exists. A press on the Map is default-prevented on `mousedown`
  and hands focus to the proxy, so Escape and the viewport keys still work after
  a drag-pan (Leaflet fires no click after a drag). A polite, atomic live region
  announces the cursor Pin after a short pause. The canvas stays `aria-hidden`;
  the proxy and the live region carry the meaning.
- **Selection is session state.** `store.selectPin(pinId)` sets `ui.selection`
  and nothing else: no command, no dirty flag, no autosave.

Manual assistive-technology testing (NVDA/Orca/VoiceOver) and a forced-colors
frame fallback remain open before accessibility conformance is claimed (pp-00006
caveats); DD-5, DD-6 and DD-7 are untouched.

The canvas is fixed to the Map container, not the moving Leaflet pane. Mapper
conversion functions use Leaflet's current container transform for drawing and
windowing, including in-progress gestures; they do not update the settled-view
cache. Movement and resize redraw imperatively without React or store work. The
renderer accepts only the Pin snapshot supplied by its caller: a future Player
Mode caller must supply projected Pins, never the GM document.

### Tiling swap contract (R1.4, binding)

Tiling is inside Stage 1 but deferred behind this seam (Tech Spec §7/§11,
pp-00032). The swap is signature-compatible:

- `RasterSource.load` and `LoadedRaster.toTileLayer()` keep their signatures.
- A tiled implementation may replace the v1 full-image source by returning a
  `L.GridLayer`/tile layer through the same interface.
- Callers (`ui/`, `store/`, `domain/`) must not branch on `kind` for behavior,
  must not load images directly, and must not compute tile coordinates.
- Flat-raster fallback remains selectable for small maps; threshold/config is a
  viewport concern, not a UI concern.
- Existing seam tests and P-1 assertions must remain green with the tiled source
  active (pp-00032 acceptance).

### Georeferencing / render-path prohibition (OQ6, T1–T4, binding)

Per Tech Spec §3 and ADR-004, v1 has no georeferencing and marker geometry stays
in source-image pixels (`CRS.Simple`). Binding conditions:

- **T1 — No geo/render transform in the frame path.** No geo reprojection, no
  CRS conversion, and no georef transform runs during pan/zoom/draw/hit-test.
- **T2 — Pixel space is authoritative in v1.** `CoordMapper` inputs/outputs are
  pixel/screen coordinates only. No lon/lat fields or geo literals enter the
  render path.
- **T3 — Reversal is sidecar-only.** If OQ6 Step 1 is ever reversed, georef
  enters as an optional sidecar field (e.g. `maps[].georef` / sidecar data),
  never as a structural change to existing entities and never as a
  render-path computation.
- **T4 — Transform ownership and cache boundary.** Any future georef transform is
  computed once at load (or map-change), cached, and invalidated only on map
  change / `transformVersion`; it may feed `CoordMapper` inputs but must never be
  executed inside pan/zoom frame handling or per-frame overlay drawing.

These conditions make "never in the render path" enforceable by review and by a
grep/lint gate (no geo-coordinate schema/literals in viewport render modules).

## Consequences

- One rendering path to test; predictable F2 perf (P-1/P-2).
- Raster implementation can change (full image → tiles) without touching callers.
- Accessibility loss from canvas is compensated outside the canvas draw path by
  keyboard-driven Pin list + lookup bar (pp-00006 verdict / product contract).
- Coordinate correctness has one owner (`CoordMapper`), reducing hit-test drift.

## Alternatives rejected

- **DOM/SVG markers.** Rejected: 500+ node churn at F2 makes P-1 risky and puts
  rendering work in the React/DOM path.
- **`react-leaflet` declarative wrapper.** Rejected: React reconciliation in the
  hot frame path conflicts with the measured G4 frame-path discipline.
- **WebGL overlay.** Rejected: dependency and complexity overkill for 500 Pins;
  canvas is sufficient for the frozen budgets.
- **Baking georef/tiling into callers now.** Rejected: violates the seam's
  single-secret rule and would force signature/logic changes for R1.4 or any OQ6
  reversal.
