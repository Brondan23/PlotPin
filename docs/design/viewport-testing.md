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
| `viewport/leafletMapSurface` (MS) | one layer at a time, clear/destroy | real input handling (pp-00045) |
| `ui/MapViewport` (MV) | load/clear ordering, stale-load release, failure surface | Leaflet internals |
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

## React bridge (`tests/ui/MapViewport.test.tsx`)

| Case | Test | Expectation |
|---|---|---|
| MV1 | `shows the placeholder and loads nothing without an active Map` | no raster work while empty |
| MV2 | `loads the active Map raster and shows it on the surface` | seam called with Map + folder |
| MV3 | `reports a read failure instead of mounting a broken raster` | failure is surfaced, not mounted |
| MV4 | `clears the surface when the active Map goes away` | active-Map loss clears the layer |
| MV5 | `releases a raster that resolves after unmount` | no mount after unmount, URL released |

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
