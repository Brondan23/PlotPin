# Viewport Seam testing — case matrix (pp-00044)

Traceability for the Viewport Seam's slices: contained raster reads, the
full-image raster adapter, the Leaflet bridge, the React mount, Pin selection
through the canvas layer and the "Browse pins" focus proxy, and the frozen Pin
renderer + hover tooltip (pp-00020, pp-00044, pp-00045, pp-00046, pp-00047,
pp-00048). Guarded by MT1/MT2 in `tests/meta/case-matrix.test.ts`.

Seams under test (and what they miss):

| Seam | Catches | Misses |
|---|---|---|
| `plotpin_core::read_asset` / `attach_asset` (AR) | containment, symlink escapes, media proof, base64 envelope, name sanitization, collision-free asset copy | Tauri IPC transport |
| `TauriStorageClient.readAsset` (RA) | payload shape, base64 decoding, typed failures | real core behaviour (stubbed `invoke`) |
| `viewport/fullImageRasterSource` (RS) | declared-bounds contract, one read, URL lifecycle | real disk or IPC |
| `viewport/coordMapper` (CM) | scale↔zoom math, pixel→CRS.Simple, settle cache | DOM/Leaflet rendering |
| `viewport/leafletMapSurface` (MS, PZ) | one layer at a time, clear/destroy, clamps, keyboard, settle events | real input handling (touch/pinch, pp-00084) |
| `ui/MapViewport` (MV, FP) | load/clear ordering, stale-load release, failure surface, frame-path budget | Leaflet internals |
| `store.selectPin` (PS) | selection is session state; no Campaign mutation, no save | React wiring (covered by AX) |
| `viewport/pinLayer` (PK) | click pick, virtual cursor stepping, focus frame, pan-into-view | screen-reader output (manual AT pass before alpha) |
| `viewport/pinIcons` + `viewport/pinTokens` + `viewport/pinLayer` (PR) | icon geometry per Pin type, ink/parchment icon palette, reserved outline semantics, GM-only larger variant, hover report | real GPU rasterization / visual screenshot diff |
| `ui/MapViewport` focus proxy (PB) | one "Browse pins" stop, key model, live region, frame fallback | real Leaflet hit-testing (covered by PK) |
| hover tooltip + labels (`tests/ui/pinTooltip.test.tsx`) | visibility echo in tooltip and card, terminology spot check, no React render on hover | real pointer-over-tooltip geometry |
| `App` selection wiring (AX) | inspector echo, store round trip, no save | styling |
| process-level E2E (VE) | full path: disk → core → adapter → seam → real layer | Tauri IPC transport only |

## Asset containment, read and attach (`src-tauri/core/src/asset.rs`)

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
| AR14 | `asset::tests::ar14_attach_copies_png_jpeg_and_webp_under_assets_and_reads_back` | copied PNG/JPEG/WebP assets sit under `assets/` and read back with their media type and bytes |
| AR15 | `asset::tests::ar15_attach_never_overwrites_an_existing_asset` | two copies of the same name get distinct paths and both files remain |
| AR16 | `asset::tests::ar16_attach_sanitizes_hostile_file_names` | traversal and Windows-style names cannot escape `assets/` |
| AR17 | `asset::tests::ar17_attach_rejects_bad_payloads_and_unsupported_types` | invalid base64, empty payloads, signature mismatch and unsupported extensions are rejected |
| AR18 | `asset::tests::ar18_attach_rejects_an_assets_folder_that_escapes_through_a_symlink` | a symlinked `assets/` outside the Campaign folder is rejected without writes |
| AR19 | `asset::tests::ar19_attach_rejects_an_unusable_campaign_folder` | non-directory campaign folders are rejected |
| AR20 | `asset::tests::ar20_attached_asset_survives_moving_the_campaign_folder` | the relative path resolves after the Campaign folder is renamed |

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
| PZ8 | `Pan and zoom plumbing (pp-00045) > PZ8 ignores keys after destroy` | `handleKey` is inert after `destroy()` |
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

## Pin selection (pp-00048)

Selecting a Pin is UI/session state, never a Campaign mutation. Click and
keyboard selection resolve through the same seam mapping (`PK11`, `PB10`).

### Session state (`tests/store/pinSelection.test.ts`)

| Case | Test | Expectation |
|---|---|---|
| PS1 | `PS1 selects one Pin and changes nothing but the selection` | `ui.selection` becomes `[pinId]`; document, dirty state, undo, deletion session and lookup unchanged |
| PS2 | `PS2 selecting another Pin replaces the selection` | one Pin selected at a time |
| PS3 | `PS3 clears the selection when given no Pin` | `selectPin(null)` yields `[]` |
| PS4 | `PS4 ignores a Pin that is not in the Campaign` | an unknown id leaves the session untouched |
| PS5 | `PS5 does nothing while no Campaign is hydrated` | no selection before hydration |
| PS6 | `PS6 never triggers a save or autosave` | no storage call |

### Canvas Pin layer and surface (`tests/viewport/pinSelection.test.ts`)

| Case | Test | Expectation |
|---|---|---|
| PK1 | `PK1 frames the focused Pin with a two-tone frame around its icon` | one rounded frame at the seam-mapped icon box; wider dark casing, then the parchment frame stroke |
| PK2 | `PK2 follows the Pin through zoom using the live seam transform` | frame uses the current transform, not the settled cache |
| PK3 | `PK3 draws no frame for no Pin, an unknown Pin, or another Map's Pin` | only a Pin of the active Map's snapshot is framed |
| PK4 | `PK4 brings an off-screen focused Pin into view with a margin` | pans so the frame sits at least `FOCUS_MARGIN_PX` inside the viewport |
| PK5 | `PK5 does not pan when the focused Pin is already visible` | a visible Pin never moves the view |
| PK6 | `PK6 starts at the Pin nearest the view centre` | `nearestPin()` ignores direction |
| PK7 | `PK7 cannot start while the active Map has no Pins` | `nearestPin()` returns null |
| PK8 | `PK8 moves to the nearest Pin in the pressed direction, preferring the same row` | lateral offset is weighted; straight-ahead wins |
| PK9 | `PK9 does not step backwards when no Pin lies in that direction` | null keeps the cursor where it is |
| PK10 | `PK10 has no Pin to move to while the active Map has none` | `stepPinCursor()` returns null |
| PK11 | `PK11 picks the Pin whose icon box is under the click using the live seam transform` | a click inside the icon box (plus 4 px) picks it at every zoom; outside is empty map |
| PK12 | `PK12 stops reporting picks once unsubscribed or destroyed` | no listener call after unsubscribe or `destroy()` |
| PK16 | `PK16 breaks an exact tie in document order` | two Pins equidistant from the click: the earlier Pin in the document is picked, whatever the order they were supplied in |
| PK13 | `PK13 consumes zoom and pan keys and leaves Pin cursor keys to the focus proxy` | `handleKey` consumes `+`/`-`/Shift+Arrow; arrows, Enter, Escape are left to the proxy |
| PK14 | `PK14 makes the focus proxy the only keyboard entry, not the map container` | the Leaflet container has no `tabindex` or `role` |

### Focus proxy (`tests/ui/PinSelection.test.tsx`)

| Case | Test | Expectation |
|---|---|---|
| PB1 | `PB1 is the single keyboard stop for Pins on the Map surface` | one button named "Browse pins" for the Pins, plus the "Add Pin" control (pp-00019); no per-Pin stop |
| PB2 | `PB2 is offered only while a Map is active` | no proxy without a Map |
| PB3 | `PB3 steps from the view centre on the first arrow and frames the Pin it lands on` | first arrow asks for the nearest Pin; later ones step from the cursor |
| PB4 | `PB4 keeps the cursor where it is when no Pin lies in that direction` | a null step does not clear the cursor |
| PB5 | `PB5 starts browsing at the nearest Pin when the proxy is activated` | activating the proxy starts at the nearest Pin |
| PB6 | `PB6 does nothing on a Map without Pins` | no frame, no announcement |
| PB7 | `PB7 announces the cursor Pin politely after a short pause` | name, category, visibility and visited state after the debounce |
| PB8 | `PB8 clears the announcement with the cursor so the same Pin can be announced again` | empty live region after Escape |
| PB9 | `PB9 Enter selects the cursor Pin, or starts browsing while the cursor is nowhere` | Enter is consumed (no native button click); selects the cursor Pin, otherwise starts browsing |
| PB10 | `PB10 a click selects the Pin through the same seam and moves the cursor onto it` | seam pick selects, frames, announces and focuses the proxy; empty click clears |
| PB11 | `PB11 Escape clears the selection and the frame, and returns focus to the proxy` | clears from anywhere on the Map surface |
| PB12 | `PB12 frames the selected Pin when no cursor is on the Map` | frame falls back to `selectedPinId` |
| PB13 | `PB13 forgets the cursor when the active Map changes` | a cursor id that is not in the active Map's Pins is not framed |
| PB14 | `PB14 forwards zoom and pan keys to the seam instead of the Pin cursor` | `handleKey` gets `+`, `-`, Shift+Arrow; the cursor does not |
| PB15 | `PB15 announces the next Pin after the pause once the cursor was cleared` | after Escape, a new cursor Pin waits for the debounce again |
| PB16 | `PB16 moving a press on the Map to the proxy keeps the keys alive after a drag` | mousedown on the Map is default-prevented and focuses the proxy; Escape then clears from the Map |
| PB17 | `PB17 leaves modified arrow chords alone instead of moving the Pin cursor` | Ctrl/Meta/Alt+Arrow are not consumed by the Pin cursor and reach the guarded seam handler |
| PB18 | `PB18 pressing Delete while a Pin is focused opens its delete confirmation` | pressing `Delete` (or `Backspace`) on the focused proxy opens the delete confirmation dialog for the cursor Pin, same as the context-menu key |
| PB19 | `PB19 pressing Delete while a selected Pin is focused opens its delete confirmation for the selected Pin` | pressing `Delete` (or `Backspace`) on the focused proxy opens the delete confirmation for the selected Pin, same as the context-menu key |

### App shell (`tests/ui/AppPinSelection.test.tsx`)

| Case | Test | Expectation |
|---|---|---|
| AX1 | `AX1 echoes a clicked Pin in the inspector and selects it without touching the Campaign` | `ui.selection` set; document, status, undo and deletion session unchanged |
| AX2 | `AX2 selects the browsed Pin on Enter and clears it on Escape` | Enter selects; Escape clears and restores the inspector placeholder |
| AX3 | `AX3 ignores a Pin that the Campaign does not contain` | a foreign Pin id never becomes the selection |

## Pin icon renderer and hover tooltip (pp-00020, amended 2026-12-26)

`viewport/pinIcons.ts` owns the four Pin shapes — flag (Location), figure (NPC),
exclamation mark (Quest) and keyhole (Secret) — in one 24×24 design box, and
`viewport/pinTokens.ts` owns the icon palette and the one `pinVisualFor`
decision: player-visible Pins are filled parchment icons on an ink casing;
GM-only Pins (`playerVisible !== true`, including the S7 fail-safe of an absent
field) keep the reserved *outline* meaning — the same icon drawn outlined and 4 px
larger. Shape, not colour, tells the types apart. `viewport/pinLayer.ts` paints
that recipe on the canvas and reports hover through `MapSurface.onPinHover`;
`ui/hooks/usePinTooltip.ts` writes the shared label into a ref'd DOM node
without a React render.

| Case | Test | Expectation |
|---|---|---|
| PR1 | `PR1 uses one ink/parchment icon palette and gives every Pin type its own icon` | exact icon sizes, casing width, ink/parchment hexes, shadow, and four distinct icon paths anchored on the design box's bottom edge |
| PR2 | `PR2 fills player-visible Pins and outlines hidden or unset ones` | visible Pins are filled at 26 px; `false` and absent (S7) are outlined at 30 px |
| PR3 | `PR3 varies only the icon shape by category and only fill and size by visibility` | the icon differs by category; icon, casing, stroke widths and shadow stay unchanged between visible and hidden of one type; only `playerVisible !== true` produces the outline |
| PR4 | `PR4 keeps the casing and the icon separable on all three contrast cases` | ink and parchment keep ≥7 contrast with each other and ≥4.5 from one colour on every swatch |
| PR5 | `PR5 paints an ink casing with shadow, then the icon itself` | casing stroke + shadow, then fill and icon line; shadow does not leak |
| PR6 | `PR6 fills visible Pins and outlines hidden or unset ones` | exactly one fill for a visible Pin; hidden/unset icons stroke in parchment with no fill |
| PR7 | `PR7 paints the same icon recipe and focus frame on every contrast swatch` | same recipe across the three swatches, a two-tone rounded focus frame, and ≥4.5 contrast from one icon colour on each swatch |
| PR8 | `PR8 reports the hovered Pin at its icon and suppresses hover during drag or map movement` | hover reports the icon's top-centre once per Pin; null on leave, drag, and map movement |
| PR9 | `PR9 echoes "Hidden from players" in the tooltip and the Pin card, matching the outlined icon` | tooltip and inspector share the visibility label; tooltip hides on leave |
| PR10 | `PR10 keeps user-facing GM strings free of the word "marker"` | rendered GM tooltip/card/chrome text and accessible labels contain no "marker" |
| PR11 | `PR11 draws GM-only Pins larger, outlined and pickable across their icon box` | GM-only/unset icons are 30 px outlines; the pick box covers the icon |

**Known gap (2026-12-26):** the icon renderer has not been re-measured on F2. The
archived browser report (`docs/perf/f2-viewport-report.json`) predates it and its
`canvasArcs` counts are historical; re-running `npm run bench:viewport` is the
open follow-up for the Tech Spec §7 frame-path evidence.

### Icon token review checklist (amended 2026-12-26)

The frozen wireframe's colour-coded round Pin is superseded by the icon system
(Technical Specification FR-2 and ADR-002, 2026-12-26; the wireframe remains
historical evidence). Screenshot comparison is not automated in this repo; this
checklist plus the PR1–PR11 assertions is the recorded visual review.

| Surface | Token / value | Implementation | Proof |
|---|---|---|---|
| Icon design box | 24×24, anchor on the bottom edge | `PIN_ICON_BOX`, `pinIconFor(...).anchor` | PR1 |
| Icon size | 26 px visible, 30 px GM-only | `PIN_ICON_SIZE`, `PIN_GM_ONLY_ICON_SIZE` | PR1, PR2, PR11 |
| Casing | ink `#1a120c`, 5 px, shadow `0 2px 6px rgba(0,0,0,0.55)` | `PIN_ICON_INK`, `PIN_ICON_CASING_WIDTH`, `PIN_SHADOW_*` | PR1, PR5 |
| Fill / outline | parchment `#f3e6c4` | `PIN_ICON_FILL`, `PIN_ICON_HIDDEN_STROKE` | PR1, PR2, PR6 |
| Icon line | 1.6 px | `PIN_ICON_STROKE_WIDTH` | PR1, PR5 |
| Reserved outline | no fill, same icon, 30 px, only for `playerVisible !== true` | `pinVisualFor` | PR2, PR3, PR6, PR11 |
| Contrast cases | dark `#16161a`, mid-tone `#4a5f44`, parchment `#efe3c6` | one icon colour separates on each | PR4, PR7 |
| Focus frame | two-tone rounded frame 6 px outside the icon box | `FOCUS_RING_*` | PR7, PK1 |
| Tooltip | surface `#2f221b`, border `#4a362a`, radius 6, 12 px | `.pin-tooltip` in `src/ui/App.css` | PR9, PR10 |

### Pin drag and authoring gestures (`tests/viewport/pinDrag.test.ts`, pp-00019)

The seam reports a drag, a double-click and a right-click; the UI decides what they mean.

| Case | Test | Expectation |
|---|---|---|
| DR1 | `DR1 a release within the snap distance moves the Pin onto the other Pin` | release within 8 screen px of another Pin reports that Pin as `snappedTo` |
| DR2 | `DR2 the snap threshold is exactly 8 screen px; beyond it the Pin lands where it is released` | 8 px snaps; 8.5 px does not |
| DR3 | `DR3 a press that stays put is a click, not a move` | below the drag threshold no commit is reported |
| DR4 | `DR4 the dragged Pin follows the pointer on the canvas and the map does not pan` | the Pin is drawn at the pointer; the view centre is unchanged |
| DR5 | `DR5 a double-click on empty Map reports the image position; on a Pin it reports nothing` | empty-Map double-click reports image pixels; on a Pin, nothing |
| DR6 | `DR6 a right-click reports the Pin under the pointer and where the pointer is` | Pin or null, plus the container point |
| DR7 | `DR7 an image point maps to its current screen position while a raster is shown` | `imagePointToContainer` uses the live transform |
| DR8 | `DR8 the click that ends a drag does not pick or deselect` | the click after a drop is swallowed; the next click picks |
| DR9 | `DR9 a release outside the image lands on the nearest image edge` | off-raster drops clamp to the image bounds on every edge |

### Pin authoring overlays (`tests/ui/PinAuthoring.test.tsx`, pp-00019)

Cases are `AU` (not `PA`, which the persistence path rules already use; MT2 forbids a repeated id).

| Case | Test | Expectation |
|---|---|---|
| AU1 | `AU1 a double-click opens the editor and Enter adds the Pin with the typed name and category` | one `addPin` at the clicked point; the new Pin is selected and the Campaign dirty |
| AU2 | `AU2 Escape in the editor cancels: no Pin is added and nothing is dirtied` | no command, no dirty state |
| AU3 | `AU3 Enter with a blank name does not add a Pin` | a blank name keeps the editor open and dispatches nothing |
| AU4 | `AU4 "Add Pin" opens the editor at the centre of the view` | the new Pin lands on the view centre |
| AU5 | `AU5 the Pin menu toggles player visibility and the change is a command (undoable)` | `playerVisible` is written and undo restores it |
| AU6 | `AU6 renaming through the menu changes name and category; Escape closes the menu unchanged` | `updatePin` with name and category; Escape dispatches nothing |
| AU7 | `AU7 the delete dialog lists attached panels and Event Links; Cancel changes nothing` | attached panels and incident links are listed; cancel changes nothing |
| AU8 | `AU8 confirming a delete removes the Pin and its Event Links, and undo restores both` | confirm soft-deletes; undo restores the Pin and every link |
| AU9 | `AU9 a finished drag dispatches one move to the snapped position` | one `movePin` at the reported position |
| AU10 | `AU10 opening the Pin menu moves focus into it, so Escape closes the menu and not the Map` | focus lands on the menu; Escape closes it and leaves the selection alone |
| AU11 | `AU11 the editor's visibility box writes playerVisible on create and on rename` | checked on create writes `true`; clearing it on rename writes an explicit `false` |
| AU12 | `AU12 the context-menu key on the Browse pins proxy opens the cursor Pin menu` | ContextMenu and Shift+F10 open the menu for the cursor Pin; Escape closes it |
| AU13 | `AU13 arrow keys move between items in the Pin menu` | ArrowDown/ArrowUp wrap and Home/End jump among the menuitems |

### Undo/redo controls and save status (`tests/ui/UndoAndSaveStatus.test.tsx`, pp-00019)

The top-bar buttons and Ctrl/Cmd+Z drive the one GM undo stack; the status banner
keeps a dirty or failed save visible to the GM.

| Case | Test | Expectation |
|---|---|---|
| UO1 | `UO1 the Undo and Redo buttons drive the GM stack and reflect what is available` | buttons disable when their stack is empty and apply undo/redo |
| UO2 | `UO2 Ctrl/Cmd+Z undoes and Ctrl/Cmd+Shift+Z or Ctrl+Y redoes` | Ctrl/Cmd+Z undoes; Ctrl/Cmd+Shift+Z and Ctrl+Y redo |
| UO3 | `UO3 Ctrl/Cmd+Z inside a text field leaves the GM stack alone` | typing fields keep their own undo |
| UO4 | `UO4 a failed save shows a persistent alert; a later successful save clears it` | dirty shows status; failed save shows persistent alert; success clears both |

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

## Frame-path proof and advisory F2 report (pp-00049, #84)

Evidence that the production viewport keeps the F2 frame path within budget. The
browser numbers themselves are in [`docs/perf/F2-VIEWPORT-REPORT.md`](../perf/F2-VIEWPORT-REPORT.md);
the rows below pin the rules the harness and the published report must satisfy.

### Async harness runner (`tests/perf/harness.test.ts`)

| Case | Test | Expectation |
|---|---|---|
| HR1 | `HR1 discards warm-up, interleaves passes and keeps only measured samples` | warm-up never recorded; classes run in fixed order per pass |
| HR2 | `HR2 awaits every sample before starting the next one` | at most one sample in flight |
| HR3 | `HR3 refuses a cold protocol before measuring anything` | `warmupRuns: 0` rejects before the first sample |

### Report contract (`tests/perf/viewportReport.test.ts`)

| Case | Test | Expectation |
|---|---|---|
| PF1 | `PF1 sums and diffs frame counters field by field` | counter arithmetic used to attribute work to one interaction |
| PF2 | `PF2 accepts a report that is consistent with its protocol, verdict and frame-path claim` | a clean report validates with no problems |
| PF3 | `PF3 flags any store, JSON, React or raster work during pan or zoom` | each forbidden counter is a separate problem |
| PF4 | `PF4 requires exactly one move and one settle per measured interaction` | settles equal moveends, moveends equal samples |
| PF5 | `PF5 refuses a pan or zoom that drew no Pins, since the frame proof would be vacuous` | Pin paints must be positive (`canvasPinStrokes`, or `canvasArcs` in archived reports) |
| PF6 | `PF6 flags a verdict, a percentile order or a sample count that contradicts the data` | verdict, percentile order and count are checked against the data |
| PF7 | `PF7 accepts a red verdict when the data really is red` | a consistent red report is valid |
| PF8 | `PF8 the committed F2 report is valid and its prose names the same fixture and verdict` | `docs/perf/` JSON validates and the prose matches it |
| PF9 | `PF9 reports synchronous frame work, which cannot exceed the input-to-frame latency it is part of` | work p95 ≤ latency p95 per class; work present for every class |
| PF10 | `PF10 requires the probe to have been shown to count every frame counter` | any blind spot in the positive control is a problem |
| PF11 | `PF11 refuses a scene below the 500-Pin F2 floor the frame claim is made for` | a scene under 500 Pins is a problem, so the claim cannot rest on a smaller fixture |
