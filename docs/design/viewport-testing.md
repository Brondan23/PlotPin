# Viewport Seam testing — case matrix (pp-00044)

Traceability for the Viewport Seam's first slice: contained raster reads, the
full-image raster adapter, the Leaflet bridge, and the React mount. Guarded by
MT1/MT2 in `tests/meta/case-matrix.test.ts`.

Seams under test (and what they miss):

| Seam | Catches | Misses |
|---|---|---|
| `plotpin_core::read_asset` (AR) | containment, symlink escapes, media proof, base64 envelope | Tauri IPC transport |
| `TauriStorageClient.readAsset` (RA) | payload shape, base64 decoding, typed failures | real core behaviour (stubbed `invoke`) |
| `viewport/fullImageRasterSource` (RS) | declared-bounds contract, one read, URL lifecycle | real disk or IPC |
| `viewport/coordMapper` (CM) | scale↔zoom math, pixel→CRS.Simple, settle cache | DOM/Leaflet rendering |
| `viewport/leafletMapSurface` (MS, PZ) | one layer at a time, clear/destroy, clamps, keyboard, settle events | real input handling (touch/pinch, pp-00084) |
| `ui/MapViewport` (MV, FP) | load/clear ordering, stale-load release, failure surface, frame-path budget | Leaflet internals |
| process-level E2E (VE) | full path: disk → core → adapter → seam → real layer | Tauri IPC transport only |

## Asset containment and read (`src-tauri/core/src/asset.rs`)

| Case | Test | Expectation |
|---|---|---|
| AR1 | `asset::tests::ar1_reads_png_bytes_with_their_media_type` | PNG bytes returned with `image/png` |
| AR2 | `asset::tests::ar2_reads_jpeg_and_webp_and_accepts_uppercase_extensions` | JPEG/WebP accepted; extension is case-insensitive |
| AR3 | `asset::tests::ar3_rejects_parent_dir_traversal` | `../` rejected before touching disk |
| AR4 | `asset::tests::ar4_rejects_absolute_and_windows_prefixed_paths` | absolute, drive and UNC paths rejected on every host |
| AR5 | `asset::tests::ar5_rejects_symlink_escapes` | canonical path outside the folder rejected |
| AR6 | `asset::tests::ar6_accepts_a_symlink_that_stays_inside` | contained symlinks still read |
| AR7 | `asset::tests::ar7_rejects_a_missing_file` | missing file is an `InvalidPath` |
| AR8 | `asset::tests::ar8_rejects_unsupported_extensions` | GIF and extension-less paths rejected |
| AR9 | `asset::tests::ar9_rejects_bytes_that_contradict_the_extension` | signature mismatch rejected |
| AR10 | `asset::tests::ar10_rejects_a_directory` | directories are not assets |
| AR11 | `asset::tests::ar11_rejects_an_unusable_campaign_folder` | non-directory campaign folder rejected |
| AR12 | `asset::tests::ar12_base64_matches_known_vectors` | envelope encoding matches RFC 4648 |
| AR13 | `asset::tests::ar13_response_carries_the_media_type_and_encoded_bytes` | IPC payload keeps media type + bytes |

## Storage adapter (`tests/storage/TauriStorageClient.readAsset.test.ts`)

| Case | Test | Expectation |
|---|---|---|
| RA1 | `invokes read_asset with exactly dir and path` | exact command and arguments |
| RA2 | `decodes the base64 payload and keeps the media type` | bytes decoded, type preserved |
| RA3 | `rejects an unsupported media type as Transport` | unsupported type is a bridge fault |
| RA4 | `rejects undecodable base64 as Transport` | malformed payload never yields a raster |
| RA5 | `rejects a payload with missing fields as Transport` | shape validation |
| RA6 | `preserves a core containment rejection` | typed `InvalidPath` survives |

## Raster adapter and surface (`tests/viewport/`)

| Case | Test | Expectation |
|---|---|---|
| RF1 | `reads the declared image path through the injected port` | one read, `basePath` + `imagePath` |
| RF2 | `defines bounds from the declared pixel dimensions, not from decoding` | `CRS.Simple` bounds `[[0,0],[h,w]]` |
| RF3 | `mounts the object URL created from the read bytes` | layer displays the created URL |
| RF4 | `releases the object URL exactly once when the raster is unmounted` | release is idempotent |
| RF5 | `rejects with the read failure and never creates a URL` | no URL on a failed read |
| MS1 | `mounts one image layer for the shown raster` | one layer per show |
| MS2 | `replaces the previous layer instead of stacking a second one` | map switch replaces the raster |
| MS3 | `clears the layer and treats a repeated clear as inert` | clear is idempotent |
| MS4 | `destroys the map and leaves the container empty` | teardown removes the Leaflet instance |

## Coordinate mapping (`tests/viewport/coordMapper.test.ts`)

| Case | Test | Expectation |
|---|---|---|
| CM1 | `scale multiplier ↔ zoom > CM1 maps multipliers to log2 zoom levels at the exact boundaries` | 1x→zoom 0, 0.5x→−1, 2x→1; inverse round-trips |
| CM2 | `scale multiplier ↔ zoom > CM2 clamps scales and zooms to the FR-1 0.1x–4x range` | 0.01x/16x clamp to 0.1x/4x; zoom clamped to [log2 0.1, 2] |
| CM3 | `scale multiplier ↔ zoom > CM3 maps image pixels to CRS.Simple lat/lng with y flipped` | (0,0)→lat=height; y axis flipped; NaN falls back to 1x |
| CM4 | `settled-view cache > CM4 bumps the transform version only on a changed settle` | settle bumps `transformVersion` only on change; per-Map versions; forget() drops entries |
| CM5 | `settled-view cache > CM5 clamps the zoom recorded for a settled view` | recorded zoom clamped to [MIN_ZOOM, MAX_ZOOM] |
| CM6 | `settled-view cache > CM6 rejects a non-finite center instead of caching NaN` | `NaN`/`Infinity` center throws RangeError; cache untouched |

## Pan and zoom (`tests/viewport/leafletMapSurface.test.ts`)

| Case | Test | Expectation |
|---|---|---|
| PZ1 | `Pan and zoom plumbing (pp-00045) > PZ1 applies the declared initial view: converted zoom and pixel-flipped center` | `setView` at `log2(initialView.zoom)`; lat = imageHeight − y |
| PZ2 | `Pan and zoom plumbing (pp-00045) > PZ2 clamps to 0.1x–4x and never beyond` | `setZoom(±∞)` and repeated zoomIn/Out stop at the bounds |
| PZ3 | `Pan and zoom plumbing (pp-00045) > PZ3 keeps fractional zoom levels instead of snapping` | `zoomSnap: 0`; −0.75 stays −0.75 |
| PZ4 | `Pan and zoom plumbing (pp-00045) > PZ4 disables Leaflet built-ins the seam replaces` | keyboard/doubleClickZoom/boxZoom/animations/markerAnimation/inertia off; wheel + drag stay on |
| PZ5 | `Pan and zoom plumbing (pp-00045) > PZ5 +/- zoom by one step and clamp at the bounds` | `+`/`=`/`-` step by `KEY_ZOOM_STEP`; clamped at both ends |
| PZ6 | `Pan and zoom plumbing (pp-00045) > PZ6 Shift+Arrow pans by the seam delta and plain arrows do nothing` | Shift+Arrow pans by `KEY_PAN_DELTA_PX`; plain arrows are inert; default-prevented only for handled keys |
| PZ7 | `Pan and zoom plumbing (pp-00045) > PZ7 pans by exactly the keyboard delta through the key handler` | Shift+ArrowRight moves the centre by exactly `KEY_PAN_DELTA_PX / 2^zoom`; lat unchanged |
| PZ8 | `Pan and zoom plumbing (pp-00045) > PZ8 stops listening for keys after destroy` | keydown after destroy is inert |
| PZ9 | `Pan and zoom plumbing (pp-00045) > PZ9 refreshes the mapper on moveend, never per move frame` | 25 `move` events never call `settle`; one `moveend` does |
| PZ10 | `Pan and zoom plumbing (pp-00045) > PZ10 clamps a declared initialView above the maximum scale` | `initialView.zoom` of 16 mounts at MAX_ZOOM (4x) |

## React bridge (`tests/ui/MapViewport.test.tsx`)

| Case | Test | Expectation |
|---|---|---|
| MV1 | `shows the placeholder and loads nothing without an active Map` | no raster work while empty |
| MV2 | `loads the active Map raster and shows it on the surface` | seam called with Map + folder |
| MV3 | `reports a read failure instead of mounting a broken raster` | failure is surfaced, not mounted |
| MV4 | `clears the surface when the active Map goes away` | active-Map loss clears the layer |
| MV5 | `releases a raster that resolves after unmount` | no mount after unmount, URL released |
| MV6 | `rebinds through the seam when the active Map changes, without recreating the surface` | Map switch reuses one surface; seam reloads |
| FP1 | `MapViewport frame path (pp-00045) > FP1 does zero store, JSON or React work per frame; settles only on moveend` | 500 synthetic frames: no React commits, no store notify, no `JSON.parse`; one settle per `moveend`; `status.dirty` stays false |

## Process-level E2E (`tests/e2e/viewport/assetRead.e2e.test.ts`)

Runs the production adapter against the real `plotpin-core` probe binary; the
Tauri IPC transport is the only untested hop.

| Case | Test | Expectation |
|---|---|---|
| VE1 | `reads the active Map raster from the Campaign folder into the rendered Map` | hydrated folder → bytes → rendered `ImageOverlay` |
| VE2 | `rejects a traversal path through the real core` | containment enforced end to end |
| VE3 | `rejects an absolute path through the real core` | containment enforced end to end |
| VE4 | `rejects bytes that contradict the declared raster type` | media proof end to end |
| VE5 | `rejects an unsupported raster type` | extension gate end to end |
| VE6 | `keeps the declared pixel bounds on the mounted layer` | declared dimensions reach the layer |
| VE7 | `rejects a symlink escape through the real core` | containment enforced end to end |
