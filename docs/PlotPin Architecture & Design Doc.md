# PlotPin — Architecture & Design Document

**Companion to:** Technical Specification v1.0 (`plotpin-tech-spec`)
**Status:** Draft for review — refines §3 (Architecture) and §6 (Functional Requirements) of the tech spec
**Owner:** Dev Team PlotPin · **Reviewers:** PM, Brondan (CEO)

---

## 1. Summary

PlotPin is a local-first, single-user Tauri 2 application: a Leaflet-based map viewport in `CRS.Simple` where GMs pin markers to fantasy campaign maps, attach markdown panels, and navigate everything through a ≤3-interaction lookup. This document resolves the remaining architectural forks left open by the tech spec: **who owns filesystem writes** (Rust core, not the WebView), **how markers are rendered** (canvas layer, not DOM), **how React talks to Leaflet** (imperative bridge, not react-leaflet), and **how undo composes with the atomic persistence pipeline** (command pattern with inverse operations, not snapshots). Each decision is backed by an options table, and the design section specifies the seam interfaces, data flow, and store shape precisely enough to start writing code.

---

## 2. Context and Goals

### 2.1 Goals

- **G-Persist:** Zero data loss under any crash (automatically verified, INV-1..4 from the tech spec).
- **G-Perf:** p95 input-to-frame < 100 ms at 8000×6000 px with 500+ markers (fixture F2 is the gate).
- **G-Simplicity:** A solo maintainer (with AI-assisted development) must be able to reason about the whole app; two seams, no layers beyond necessity.
- **G-Seams:** Storage and Viewport are the *only* permitted module boundaries; R1.4 Tiling drops in later without touching callers.

### 2.2 Constraints

- Tauri 2 + React 18 + TypeScript strict; Leaflet 1.9 with `CRS.Simple`; no databases, no network.
- Schema v1 freeze at Stage 0; additive-only evolution afterwards.
- Stage 1 window per Roadmap v1.1; Kill-Criterion and §7 red path remain in force.
- All persistence invariants must be testable without a GUI.

### 2.3 Non-Goals (do not design for these)

Multi-user, VTT features, cloud sync, remote player view (local Player Mode is in scope), georeferencing (OQ6 default: no), plugins, mobile, arbitrary HTML in panels. The binding non-goal register lives in **Technical Specification §11**; this list is a convenience summary, not a second source of truth.

---

## 3. Options Considered

Four architectural forks were resolved before implementation. The full option/risk
tables live in the decision records; this section keeps only the outcomes so the
always-relevant design reads without them.

| Fork | Decision | Record |
|---|---|---|
| **A — Who owns the filesystem?** | **Rust core owns writes** (A1): Tauri commands implement the atomic pipeline; the TS `StorageClient` is the only door and carries bytes + paths only. Rejected: TS via `tauri-plugin-fs` (no fsync guarantee — INV-1 unverifiable) and hybrid split (two owners, races). | ADR-001 |
| **B — Marker rendering** | **Canvas layer** (B2) with rbush hit-testing, one draw path from day one. Rejected: DOM/SVG markers (perf at F2) and WebGL/PixiJS (dependency weight). | ADR-002 |
| **C — React ↔ Leaflet** | **Imperative bridge** (C2), one owning component via `ref`, zero React reconciliation in the frame path. Rejected: `react-leaflet` (reconciliation inside the hot path). | ADR-002 |
| **D — Undo model** | **Command pattern with inverses** (D2); note drafts commit as one command on Save. Rejected: snapshot undo (memory/coarseness) and no-undo (violates INV-4). | store shape §5.5 |

Full tables and consequences: `docs/ADRs/ADR-001-storage-seam.md`,
`docs/ADRs/ADR-002-viewport-seam.md`, and §5.5 below.

---

## 4. Decision Summary

1. **Two-process architecture:** WebView (UI + TS domain) ↔ Rust core (I/O, locking, atomic pipeline). Domain logic lives entirely in TypeScript; Rust is a dumb, thoroughly-tested pipe.
2. **Canvas marker layer** with own hit-testing; one rendering path, spike-validated.
3. **Imperative React↔Leaflet bridge**; zero React in the frame path.
4. **Command-pattern undo** with property-tested inverses; note drafts commit as one command on Save.
5. Persisted storage = Rust-owned atomic pipeline; TS `StorageClient` is the only door (mockable in unit tests, real in integration tests).
6. All authoring flows through **domain commands** — the single choke point where undo, dirty-tracking, and autosave scheduling attach.

---

## 5. Design

### 5.1 Component overview

```
┌─ WebView process ──────────────────────────────────────────────┐
│                                                                │
│  React UI                 Zustand store                        │
│  ┌──────────────┐        ┌───────────────────────────┐         │
│  │ MapViewport  │◀──ref──│ uiSlice   campaignSlice   │         │
│  │ (bridge)     │        │ undoSlice (stack, redo)   │         │
│  │ PanelEditor  │        │ statusSlice (dirty, save) │         │
│  │ LookupBar    │        └─────────▲─────────────────┘         │
│  │ Sidebar…     │                  │ commands                   │
│  └──────┬───────┘        ┌─────────┴─────────────────┐         │
│         │ events         │ domain/ (pure TS)        │         │
│         ▼                │ + storage/ (TS client)   │         │
│  ┌─────────────────────────────────┐                 │         │
│  │ viewport/ (CanvasLayer, HitTest,│                 │         │
│  │ RasterSource, CoordMapper)     │                 │         │
│  └─────────────────────────────────┘                 │         │
└───────────────────────┬──────────────────────────────┘         │
                        │  Tauri IPC (typed commands, no domain types cross)
┌───────────────────────┴──────────────────────────────┐         │
│  Rust core (src-tauri)                                        │
│  commands: load_campaign, save_campaign, lock, unlock,        │
│  read_asset, attach_asset, home_dir, list_campaign_dir,       │
│  last_campaign_dir, remember_campaign_dir ·                   │
│  + atomic pipeline, recovery, watch? (no)                     │
└───────────────────────────────────────────────────────────────┘
```

**Rule of engagement:** the IPC boundary carries only JSON strings and paths — no domain types leak into Rust, so schema evolution never requires Rust changes.

### 5.2 Rust core — commands & pipeline

```rust
// Error surface (serde-serializable, mirrors TS union)
#[derive(Serialize)]
#[serde(tag = "kind")]
pub enum CoreError {
  InvalidPath { detail: String },        // includes path-traversal rejection
  LockHeld { pid: u32, since: String },
  SchemaRejected { detail: String },     // JSON Schema validation failure
  IoFailure { op: String, errno: String },
}

#[tauri::command]
async fn load_campaign(dir: PathBuf, state: State<AppState>) -> Result<LoadOutcome, CoreError>;

#[tauri::command]
async fn save_campaign(dir: PathBuf, json: String, state: State<AppState>)
  -> Result<SaveReceipt, CoreError>;

#[tauri::command]
async fn read_asset(dir: String, path: String) -> Result<AssetResponse, CoreError>;

#[tauri::command]
fn home_dir() -> Result<String, CoreError>;

#[tauri::command]
async fn list_campaign_dir(dir: String) -> Result<Vec<CampaignDirEntry>, CoreError>;

// Last-opened Campaign memory: shell resolves the app config directory and runs
// the core preference read/write on a blocking task like every other storage command.
#[tauri::command]
async fn last_campaign_dir(app: AppHandle) -> Result<Option<String>, CoreError>;

#[tauri::command]
async fn remember_campaign_dir(app: AppHandle, dir: String) -> Result<(), CoreError>;
```

**Save pipeline (Rust, normative):**

```
save_campaign(dir, json):
  1  validate(json)                       // JSON Schema, reject early
  2  resolve+containment-check all asset paths in json
  3  tmp := dir/campaign.json.tmp         // exclusive create
  4  write(tmp, json); fsync(tmp)
  5  if exists(dir/campaign.json):
       copy-if-needed → dir/campaign.json.bak    // see §5.4
  6  rename(tmp → dir/campaign.json)      // atomic, same volume
  7  fsync_dir(dir)
  8  return SaveReceipt { savedAt, bytes, previousBakAt }
```

Any failure before step 6 leaves the old live file untouched (INV-1 by construction). Failure at 6 is impossible within one volume on POSIX/NTFS; the `.bak` from step 5 survives regardless. Note step 5 rotates the *.previous live file* into `.bak` *before* rename — so the invariant "live and .bak are never both invalid" holds at every instruction pointer, which is what the crash-injection property tests assert.

**Load pipeline (Rust):**

```
load_campaign(dir):
  1  inspect lock (campaign.lock: host, pid, startedAt, lastHeartbeat, token)
     and report none | live | stale | unreadable — load never acquires, takes
     over or deletes it; read-only enforcement and the takeover prompt are
     explicit commands (pp-00013)
  2  read dir/campaign.json
  3  on parse/validate failure → read dir/campaign.json.bak
       → both invalid: return SafeModeOutcome (raw text, never auto-empty)
  4  containment-check every referenced path (imagePath, assetPaths)
  5  return Loaded { json, warnings[] } | Recoverable { live_error, bak_json } | SafeMode { raw }
```

Containment check (security-critical, see §6): every `imagePath`/`assetPath` is canonicalized and must resolve inside `dir`; `..` segments and symlinks escaping the campaign folder are rejected as `InvalidPath`.

### 5.3 TypeScript seams — normative interfaces

```typescript
// storage/StorageClient.ts — the ONLY door to disk (WebView side)
export interface StorageClient {
  // Campaign JSON travels as text; store/campaignLoader.ts parses it through the
  // domain loader, so storage/ still depends on domain types only.
  load(dir: string): Promise<LoadOutcome>;
  // json is the serialized output of serializeCampaignDoc() (domain writer
  // guard, INV-2); pp-00012 implements this client.
  save(dir: string, json: string): Promise<SaveReceipt>;
  restoreBackup(dir: string): Promise<RestoreReceipt>;     // bak → live; corrupt evidence preserved
  // Contained raster read for the Viewport Seam (pp-00044). The Rust core proves
  // containment and media type; TS receives bytes only, never a filesystem path.
  readAsset(dir: string, path: string): Promise<AssetBytes>;
  // Contained panel-image copy (pp-00021). The Rust core proves the extension and
  // signature, sanitizes the source name and commits a collision-free path under
  // assets/; the WebView never chooses the final path or writes the file.
  attachAsset(dir: string, fileName: string, dataBase64: string): Promise<AssetAttachReceipt>;
  // Campaign Chooser: the user's home directory as the mouse-driven starting
  // folder, and a read-only metadata listing of one directory's subfolders.
  homeDir(): Promise<string>;
  listCampaignDir(dir: string): Promise<readonly CampaignDirEntry[]>;
  // Last opened Campaign memory: advisory preference so startup can skip the
  // chooser; null when nothing was remembered.
  lastCampaignDir(): Promise<string | null>;
  rememberCampaignDir(dir: string): Promise<void>;
}

interface AssetBytes {
  mediaType: "image/png" | "image/jpeg" | "image/webp";
  bytes: Uint8Array;                                // base64-decoded IPC payload
}

interface AssetAttachReceipt { path: string }       // Campaign-relative path under assets/

interface CampaignDirEntry {
  name: string;                                     // folder name inside the listed directory
  isCampaign: boolean;                              // folder contains a campaign.json
  campaignName: string | null;                      // meta.name from that file when readable
}

type LoadOutcome =
  | { kind: "loaded"; json: string; warnings: string[]; lock: LockStatus }
  | { kind: "recoverable"; liveError: string; bakJson: string;
      bakRotatedAt: string | null; warnings: string[]; lock: LockStatus }
  | { kind: "safeMode"; liveError: string; bakError: string | null;
      rawLive: string | null; lock: LockStatus };

type LockStatus =
  | { state: "none" }
  | { state: "live" | "stale"; host: string; pid: number;
      startedAt: string; lastHeartbeat: string; token: string }
  | { state: "unreadable"; detail: string };

interface RestoreReceipt { restoredAt: string; corruptFile: string | null }
```

`load` reports the lock it observed but never acquires, takes over or deletes it;
takeover stays an explicit command (pp-00013). A `recoverable` outcome is an offer,
not a mutation: the caller must confirm before `restoreBackup` writes anything.
Test doubles: `InMemoryStorageClient` (unit), the real client via Tauri
(integration/E2E).

`readAsset` is deliberately narrower than the document loader: the caller names a
Campaign-relative path, and the core (`plotpin_core::read_asset`) re-validates it
with the same grammar and containment rule the save pipeline applies, then resolves
symlinks and requires the bytes to carry the signature their extension promises.
Unsupported types, traversal, symlink escapes and missing files reject with a typed
`InvalidPath`. The command returns `{ mediaType, dataBase64 }` so the Tauri shell and
the process-level probe share one JSON envelope; the adapter decodes it once per Map
load, never on the frame path. The Viewport Seam receives the bytes through an
injected reader port, so `ui/` never imports image-loading code and `viewport/` never
imports `storage/`.

`attachAsset` is the write half for panel images (pp-00021). The panel editor stages
the picked file locally and, on Save note, hands its bytes and source name to
`plotpin_core::attach_asset`; the core proves the media type from the extension and
signature, sanitizes the name to a safe stem, requires `assets/` to resolve inside
the canonical Campaign folder, and commits the bytes through the same
tmp → fsync → rename → fsync-dir sequence as the Campaign document. The target name carries a short random id so an existing asset is never
overwritten, and the returned path is always relative (`assets/<stem>-<id>.<ext>`),
so moving the Campaign folder keeps attachments working. The editor reaches it
through the store's `PanelAssetPort`, keeping `ui/` off `storage/` and off the
filesystem.

`homeDir` and `listCampaignDir` feed the Campaign Chooser (`OpenCampaignPanel`), so
the GM opens a Campaign with the mouse instead of typing an absolute path. `homeDir`
resolves the shell's user-home folder through `dirs`; `listCampaignDir` calls
`plotpin_core::list_campaign_dir`, a read-only metadata scan that lists real
(non-hidden, non-symlink) subfolders alphabetically, marks folders containing
`campaign.json` as Campaign candidates, and attaches `meta.name` when that file
parses. The scan never validates, opens or writes a Campaign: clicking a candidate
still goes through `store.openCampaign` and the normal load/recovery pipeline (with
the flush-before-switch guard for an already-open Campaign). Browsing is same-volume
and non-hidden: hidden dot-folders and symlinks are skipped, and on Windows Up stops
at the home drive's root, so a Campaign on another drive is not offered until a
drive picker exists.

`lastCampaignDir` and `rememberCampaignDir` feed the last-opened Campaign memory. The
Rust core proves the remembered folder exists and is a directory, then stores one
advisory JSON record (`last-campaign.json`) in the shell's app config directory through
the shared atomic commit; a missing or malformed record reads as `null` so startup
falls back to the chooser. `store.openCampaign` remembers the
folder for every non-failed load decision (hydrated or recovery), and a failed
preference write never fails the Campaign open. On first launch the welcome
`OpenCampaignPanel` asks for the remembered folder and opens it directly; if that
fails (for example the folder moved) it dismisses the failed load and shows the home
chooser, while recoverable, Safe Mode and load-stop outcomes stay on their recovery
surface. Switching Campaigns from the Campaign menu still opens the chooser, and the
newly selected Campaign becomes the remembered one for the next launch.

```typescript
// viewport/RasterSource.ts — the ONLY raster abstraction (R1.4 swap point)
export interface RasterSource {
  readonly kind: "single-image" | "tiled";          // diagnostic only
  load(map: RasterMapRef, basePath: string): Promise<LoadedRaster>;
}
export interface LoadedRaster {
  width: number; height: number;                    // pixel space definition
  toTileLayer(): L.Layer;                           // v1: L.ImageOverlay; v2: grid
  release(): void;                                  // idempotent object-URL revocation
}
```

The single secret the Viewport Seam protects: **nothing outside `viewport/` knows whether the map is one image or ten thousand tiles.** `CoordMapper` (screen ⇄ map-pixel ⇄ marker geometry) is the second export of the seam and owns *all* arithmetic — no component ever multiplies by zoom factors itself. This is where T1–T4 (transform-never-in-render-path) is enforceable by lint rule: `CoordMapper` results are cached per `(mapId, transformVersion)` and recomputed only on `moveend`-class events.

```typescript
// viewport/coordMapper.ts — pan/zoom (pp-00045)
export const MIN_SCALE = 0.1;                 // FR-1: 0.1x–4x
export const MAX_SCALE = 4;
export const MIN_ZOOM = Math.log2(MIN_SCALE);
export const MAX_ZOOM = Math.log2(MAX_SCALE);
export const KEY_ZOOM_STEP = 0.5;             // zoom levels per +/- keypress
export const KEY_PAN_DELTA_PX = 80;           // Shift+Arrow pan distance

export function scaleToZoom(scale: number): number;   // clamped log2
export function zoomToScale(zoom: number): number;
export function pixelToLatLng(x: number, y: number, imageHeight: number): [number, number];
// Live container ↔ image-pixel conversion delegates to the current Leaflet view.
export function mapPixelToContainerPoint(map: L.Map, x: number, y: number, imageHeight: number): L.Point;
export function containerPointToMapPixel(map: L.Map, point: L.PointExpression, imageHeight: number): { x: number; y: number };

// Settled-view cache; refreshed on moveend / show, never per frame.
export interface CoordMapper {
  settle(mapId: string, center: readonly [number, number], zoom: number): SettledView;
  get(mapId: string): SettledView | null;     // null until the first settle
  forget(mapId?: string): void;               // all maps when omitted
}
// SettledView = { mapId, transformVersion, center: [lat, lng], zoom, scale }.
// transformVersion bumps only when the settled view actually changed.
```

Pan/zoom for the active Map is wired inside the seam (`leafletMapSurface.ts`):
it applies `maps[].initialView` (`zoom` is a scale multiplier → `log2`), clamps to
0.1x–4x with `zoomSnap: 0`, disables Leaflet's built-in keyboard / double-click /
box-zoom / zoom-fade animations / drag inertia, and owns the keyboard handler
(`+` / `-` zoom, Shift+Arrow pan; plain arrows, Enter and Escape belong to the
"Browse pins" focus proxy, pp-00048). The frame path performs no store, JSON or
React work; only `moveend` refreshes the settled-view cache.

`MapSurface` also exposes two read-only escape hatches for seam-internal consumers
and tests: `readonly mapper` (the settled-view cache) and `readonly leaflet` (the
Leaflet instance) — the canvas overlay (pp-00047) needs both. `ui/` must not read
either; the seam is the only supported path into Leaflet for the rest of the app.
The surface accepts `setMarkers(mapId, markers)` to replace a Map's Pin snapshot
without reloading its raster. The live conversion functions delegate to Leaflet
for the current gesture without settling or mutating the cached view.

Pin selection (pp-00048) is routed through the same surface so click and
keyboard selection share one coordinate mapping: `onPinPick(listener)` reports
the Pin under a canvas click (null for empty map), `nearestPin()` and
`stepPinCursor(from, direction)` move the virtual cursor over image pixels,
`focusPin(pinId)` rings one Pin on the canvas and pans it into view, and
`handleKey(event)` is the viewport's key model. The surface never decides which
Pin is selected: `ui.selection` is session state set through
`store.selectPin(pinId)`, which mutates nothing in the Campaign document and
triggers no save.

Pin authoring (pp-00019) uses the same surface and never touches the document:
`onPinDrag(listener)` reports a finished drag with the Pin id, the position in
image pixels and the Pin it snapped to — snapping within the documented
`PIN_SNAP_SCREEN_PX = 8` screen px, and clamping a release outside the raster to
the image bounds. `onDoubleClick(listener)` reports a double-click on empty Map
in image pixels, `onContextMenu(listener)` reports the Pin under the pointer (or
null) plus the container point, `imagePointToContainer(position)` /
`viewCentre()` place an overlay or the "Add Pin" action, and `zoomIn()`,
`zoomOut()`, `resetView()` plus `onViewSettled(listener)` drive viewport zoom
controls and settled scale chrome via DOM refs without touching `leaflet` or
`mapper` from `ui/`. The UI turns each gesture into a command; the seam only
reports.

Pin rendering and hover (pp-00020, amended 2026-12-26) stay behind the same
surface: the canvas paints the Pin icon system (`viewport/pinIcons.ts` +
`viewport/pinTokens.ts`) — one icon per type (flag, figure, exclamation mark,
keyhole) on an ink casing, and GM-only hidden Pins (Option B) as the reserved
outlined variant, 4 px larger — and `onPinHover(listener)` reports the Pin under
the pointer plus its icon position (null on leave, drag or Map movement) so the
UI can show the hover tooltip without a React render per pointer move. Player
Mode never reads this layer; it renders only from the projection.

### 5.4 `.bak` rotation — precise semantics (D15 hardened)

Rotation semantics are normative in **Technical Specification §5.4**. Implementation
note: rotation writes `campaign.json.bak.meta` `{ rotatedAt, previousSize }` for the
Recovery Mode banner; single slot, no history stack (v1 — OS/user backups own deeper
history, documented in the README).

### 5.5 Store shape & data flow

```typescript
interface RootStore {
  ui:        { activeMapId: Uuid | null; selection: Uuid[]; lookup: { open: boolean; query: string } };
  campaign:  CampaignDoc | null;                 // hydrated domain state, serializable 1:1
  status:    {
    dirty: boolean;
    saving: 'idle' | 'saving' | 'failed';
    lastSavedAt: IsoTimestamp | null;
    dir: string | null;                          // hydrated campaign's folder; saveNow refuses others
    lock: LockStatus;                            // last observed lock; load never acquires it
    recovery: RecoveryState;                     // discriminated; kind 'none' when healthy
  };
  undo:      { past: CampaignCommand[]; future: CampaignCommand[] };  // GM stack mirror of deletionSession
  deletionSession: DeletionSessionState | null;     // INV-4 soft-delete tracking; null until hydrated
}
```

The store also carries the `SessionActions` (`openCampaign`, `dismissFailedLoad`,
`restoreBackup`, `retryLoad`, `attachStorage`, `detachStorage`, `flushAutosave`,
`dispatch`, `addPin`, `addPanel`, `requestDelete`, `confirmDelete`, `confirmPendingDeletions`,
`undoCommand`, `redoCommand`, `saveNow`, `setActiveMap`, `selectPin`,
`setLookupOpen`, `setLookupQuery`) defined
alongside the shape in `src/store/index.ts`. `openCampaign` remembers every non-failed
folder through `StorageClient.rememberCampaignDir`; `dismissFailedLoad` clears only a
failed load so startup can fall back to the welcome chooser without disturbing a
recovery surface. `dispatch(command)` is the single
entry for the GM command vocabulary in `src/domain/commands.ts` (`addPin`,
`movePin`, `updatePin`, `delete`, `restore`; `restorePin` is the inverse of
move/update and is never dispatched by the UI). Every command applies immutably,
pushes its inverse on the one GM undo stack, clears redo, marks dirty and arms the
autosave; Pin edits and soft-deletions share that stack. `addPin` builds the Pin
with `newPin` and dispatches it; `confirmDelete(target)` soft-deletes and confirms
in one step for the delete dialog. `undoCommand` and `redoCommand` walk the same
stack, so undoing a deletion restores the entity and its Event Links. Player Mode
performs no commands (INV-5).

`setActiveMap` is UI/session state only (pp-00046): it switches the active Map
through the Viewport Seam without touching the Campaign document, selection,
dirty state, undo, deletion session or lookup, and never triggers a save or
autosave. `campaign` mirrors
`deletionSession.doc` after hydration; saves serialize `documentForSave(session)` so
unconfirmed deletions never reach disk, and `markSaveSucceeded(session, savedJson)`
hardens confirmed deletions only when the written bytes match. Hardening retires
every stack entry that touches a permanently deleted entity and refreshes the
`undo` mirror, so an earlier edit of a deleted Pin can never throw on undo.
`status.saving = "failed"` drives the persistent unsaved banner, and the top-bar
Undo/Redo buttons plus Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl+Y drive the same stack
(ignored while a text field is focused).

**Authoring flow (normative sequence — every mutation without exception):**

```
gesture (React event)
  → dispatch(command)                    // domain/: pure, returns Inverse
  → store.campaign = apply(command)      // immutable update
  → undo.past.push(inverse)              // (skipped for transient gestures)
  → status.dirty = true
  → AutosaveScheduler.tick()             // 2s idle debounce; cancels on new tick
       → serializeCampaignDoc(store.campaign)   // writer guard (INV-2)
            → StorageClient.save(dir, json)
                → RPC → Rust pipeline → SaveReceipt
       → status.lastSavedAt = receipt.savedAt; dirty = false
```

Three hard rules encoded in one place (`dispatch`):

1. **No component mutates store state directly** — lint-enforced (`no-restricted-syntax` on `set(` outside `domain/commands`).
2. **Autosave serializes the validated store**, and Rust re-validates (defense in depth, INV-2).
3. **A failed save sets `status.saving = "failed"` and re-arms autosave** — UI shows persistent unsaved banner; quitting anyway requires typed confirmation (tech spec §9).

Domain I/O entry points in `src/domain/`: `parseCampaignJson()` is load stage 1 (structural failures reject; integrity issues are surfaced separately for quarantine), and `serializeCampaignDoc()` is the writer guard consumed by the storage seam.

**Viewport flow (frame path — deliberately separate):**

```
pointermove/wheel → Leaflet internal → canvas redraw
     (zero React, zero store reads, zero JSON)
map "moveend"     → CoordMapper settle (cached; moveend only)
                 → (deferred: store.ui.viewportRatio, throttled, non-dirty)
marker hit-test   → rbush query on canvas click → dispatch(select)
```

**Map switching (pp-00046):** switching the active Map is UI/session state
(`setActiveMap`), never a Campaign mutation. The Viewport Seam re-binds the
raster through the same surface — one Leaflet instance, no shell re-init —
and the new Map's declared `initialView` is applied on `show()`, so pan/zoom
position resets to the declared view on switch (each Map keeps no camera
memory in v1). Selection, dirty state, undo, deletion session, lookup and
the Campaign document are preserved; no save or autosave is triggered.

The only React re-renders caused by the map are on `moveend`-derived, throttled UI chrome (zoom %, minimap) — never the map layers themselves. As of pp-00045 the `moveend` hop only refreshes the `CoordMapper` cache. The Viewport HUD reads the settled zoom scale through `MapSurface.onViewSettled` and writes it straight into a ref'd DOM node, so zoom readout updates cause zero React commits per frame; persisting `viewportRatio` in the store remains intentionally deferred.

### 5.6 Canvas marker layer

The pp-00047 slice provides the canvas renderer and its bounds index; pp-00048
adds hit-testing/selection through the same seam; pp-00020 (amended 2026-12-26)
paints the Pin icon system — one icon per type on an ink casing, with the
reserved outlined variant for GM-only Pins — and hover reporting. See ADR-002
for the seam interface detail.

- One `<canvas>` overlay, redrawn on: Leaflet `move` (if visible bounds changed), zoom end, marker-set change. Redraw is **bounds-windowed**: only markers intersecting the padded viewport rect are drawn (typical F2 view: <50 draws).
- Spatial index: RBush rebuilt lazily (dirty-flag) after marker add/remove/move — O(log n) hit-test, O(n) rebuild at 500 markers is <2 ms.
- States: the two-tone rounded focus frame is drawn in-canvas; hover is reported through the seam and rendered as a DOM tooltip (`usePinTooltip`), with no hover ring or selected glow. Pins are vector-drawn icon glyphs — flag, figure, exclamation mark, keyhole — with no per-marker image assets in v1.
- Keyboard affordance compensates accessibility loss: marker list panel (sortable, filterable) with full keyboard nav, and `Ctrl+K` lookup navigates identically.

### 5.7 Lookup (G2) — matching design

`QuickLookupModal` searches Pins (name, category, Map name), Panels (title + body markdown), and Maps (name) across the hydrated Campaign:

- Matching runs against the hydrated document in a memoized pass on each query change — no persisted index yet. At the F2 scale a linear scan stays inside the interactive budget; a load-built index incrementally patched by `dispatch` is deferred until a CI perf guard shows the scan needs it.
- Ranking: exact and word-prefix matches outrank substrings, which outrank secondary-field hits; a 1-edit fuzzy tolerance applies to word starts for queries of ≥4 characters, and an active-Map boost plus a recency boost for the selected Pin (and Panels attached to it) breaks close scores.
- Budget enforcement is mechanical: the lookup budget test asserts the scripted happy path (`Ctrl+K → type "vila" → Enter`) lands on the target Pin within 3 recorded interactions; the Playwright E2E layer (roadmap §13) repeats it against the built app.
- Perf guard: lookup must stay <150 ms on F2 (CI-checked); otherwise build the index above.
- Note rows expose a confirm-gated delete action (INV-4). Deletion keeps the palette open, and cancel, Escape or confirmation returns focus to the search field.

### 5.8 Panel editor & markdown pipeline

```
title / body / picked images ⇄ local PanelEditor draft (no command, no write)
attach image → staged locally with a preview data URL
Save note → PanelAssetPort → StorageClient.attachAsset → Rust `attach_asset` for staged images
          → one `addPanel` (new, attached to the Pin) or `updatePanel` (existing) command
          → dirty state, inverse on the undo stack, 2 s autosave
Cancel or closing discards the draft and staged images (nothing written to the folder)
preview ← marked.parse(body, gfm: false, raw HTML dropped) → DOMPurify tag/attr allowlist
        → policy pass (links, declared `assets/` images) → scoped CSS
```

- Allowlist: headings, em/strong, ul/ol/li, blockquote, code, pre, img (src must resolve into `assets/` — same containment check as Rust, enforced in TS too), links (internal `plotpin://entity/<uuid>` vs external http(s)).
- Raw HTML is dropped at parse time and DOMPurify strips everything outside the tag/attribute allowlist. The policy pass keeps links only for http(s) and valid internal entity URIs (external links get `noopener noreferrer`), and keeps images only when their `src` is a declared `assetPaths` entry under `assets/` whose bytes resolve through `PanelAssetPort`; unresolved images are omitted. Output is deterministic for the same body and options.
- Opening an attached Note shows a read-only `PanelReader` view — title plus sanitized rendered markdown and resolved images — with an Edit button that switches to the existing `PanelEditor`. Creating a new Note opens the editor directly. An open Note (read-only or editing) renders directly beneath its own Notes-list entry, not at the end of the list; while open, its list button reads Close and closes the view when clicked, and no footer buttons are shown under the Note. `Save note` commits the draft and returns to the read-only view; `Cancel` returns to the reader for an existing Note and closes a new draft. Closing the Note or switching away discards an unsaved draft.
- New and existing Note edits stay local drafts until `Save note`; no keystroke dispatches a command, marks the Campaign dirty or arms autosave. Saving submits one ordinary domain command (`addPanel` for a new Note attached to the Pin, `updatePanel` for an existing Note), so dirty state, undo, deletion confirmation (INV-4) and the 2 s autosave share the Pin pipeline; there is no panel-only save path. Deletion is confirm-gated from each note row in the Pin's Notes list and each Note row in Quick Lookup.
- `PanelBody` is a pure renderer of panel-shaped data. GM Mode feeds it from the Campaign document; Player Mode feeds it only panels present in `PlayerProjection`, so a GM-only or force-hidden panel is structurally absent from the player tree. No panel renderer reads the GM store.
- Internal links render as clickable chips navigating to the entity — journal links are authored *inline* via `[[`-autocomplete; the resulting `journalLinks` entries are derived at save time (single source of truth: markdown text; `journalLinks` in JSON is the serialized projection). The chip navigation and `[[`-autocomplete affordances remain deferred beyond pp-00021; the sanitizer already admits the `plotpin://entity/<uuid>` scheme.

> **Migration note for the schema freeze review:** if PM prefers `journalLinks` to be author-editable rather than derived, the derive step becomes bidirectional (parse on load, project on save) — cost is small but the "projection" framing eliminates an entire class of referential-integrity bugs and is our recommendation (recorded as design decision DD-1, pending freeze-review sign-off).

### 5.9 Sequence diagram — recovery path (worst case worth specifying)

```
App start
 → StorageClient.load(dir)
 → Rust: lock OK; campaign.json truncated (parse error)
 → Rust: .bak parses + validates + containment OK
 → returns Recoverable { liveError, bakJson, bakMeta }
 → UI: Recovery Mode banner ("Live file corrupt at …; backup from 14:32;
        changes saved after that time are not included")
     [Restore backup]  → StorageClient.restoreBackup → report entry names the evidence
                       → corrupt live preserved as .corrupt-<ts>
                       → .bak copied to live → reload → normal start
     [Quit]            → close the window; nothing written

 Manual repair lives in Safe Mode: raw JSON read-only view → external repair → Retry load.
```

No branch in this tree ever leaves the folder with fewer valid bytes than it found — that sentence is the acceptance criterion of the persistence test suite.

### 5.10 Module dependency rules (enforceable)

```
ui → store → domain → (nothing)
ui → store → storage (save orchestration only)
ui → viewport (bridge only)
storage(TS client) → domain (types only)   // and nothing above it
viewport → domain (types only)
domain → nothing                    // pure, no imports above it
Rust core → serde/jsonschema only   // no domain knowledge
```

`store → storage` is the save path (`campaignSaver` calls the seam). `storage/` never
reaching upward is an **error** rule (`no-storage-upward-imports`); the domain-types-only
edge is a convention checked at **warn** severity (`storage-types-only`).

Dependency-cruiser enforces this in CI; violations fail the build.

---

## 6. Risks, Security & Privacy

| Risk | Severity | Mitigation |
|---|---|---|
| **Path traversal** via crafted `imagePath`/`assetPath` (a campaign folder is user-shareable data) | High | Double containment check (Rust canonicalize + TS allowlist); Rust rejects any resolved path outside `dir`; symlink escapes rejected; tested with adversarial fixtures |
| **IPC as attack surface** | Medium | Tauri allowlist: only the commands above exposed; args validated (`dir` must exist & be dir, including the remembered Campaign folder); no arbitrary `read_file` command, ever |
| **XSS via panel markdown** | Medium | DOMPurify allowlist post-parse; no `dangerouslySetInnerHTML` outside the sanitized pipeline; image `src` allowlist; CSP forbids remote origins |
| **Crash-injection gaps** (atomicity believed but not proven) | High | INV-1 property tests kill the process at injected syscalls across the pipeline ×100 permutations in CI (native harness, part of Stage 1 DoD) |
| **Canvas hit-test drift** (marker visually here, clickable elsewhere) | Medium | Single shared `CoordMapper` — geometry used for draw and pick is identical by construction; golden-layout tests assert pixel equality |
| **Undo inverse bugs** | Medium | Property tests: `apply(inverse(apply(cmd))) ≡ identity` for every command × F0–F2 states |
| **Leaflet 1.9 maintenance mode** (project effectively frozen upstream) | Low–Med | Documented: CRS.Simple is simple enough to reimplement behind the seam if ever needed; escape hatch = swap Viewport seam implementation, contract stays |
| **Privacy** | — | By construction: no network calls, no telemetry, no auto-update phoning home (Tauri updater disabled); all Campaign data stays in the user-chosen folder, with only the last-opened folder path stored in the app-config `last-campaign.json` preference; verified by CI netstub (any `fetch`/socket import fails lint) |

---

## 7. Rollout & Testing

**Build order (mirrors dependency rules — each step compiles + tests green):**

1. `domain/` (types, schema binding, commands + inverses) — pure unit tests, zero infra.
2. Rust core + `StorageClient` — pipeline unit tests + crash-injection harness (INV-1..3) *before any UI exists*.
3. `viewport/` + canvas layer + spike harness — G4 measurement lands here in Stage 0 with F2/F3/F4.
4. React shell: store wiring, MapViewport bridge, marker authoring (FR-2).
5. Panels, lookup, journal links, recovery UI (FR-3..6).
6. E2E suite (Playwright): onboarding ≤15 min scenario (G1), lookup ≤3 interactions (G2), recovery drill, quit-with-unsaved guard.

**Rollback story:** every layer is independently revertible because each communicates solely through the frozen seam interfaces — a broken canvas layer regresses to the spike harness, a broken save path regresses to the Stage 0 paper pipeline (still shippable as "manual save only" with the dirty banner). Schema rollback is unnecessary in v1 (additive-only evolution, S1).

**CI gates:** strict TS, dependency-cruiser, JSON Schema round-trip tests, perf budget on F2 (P-1) with 10% regression threshold advisory / hard gate at Stage 1 exit, zero-network lint.

---

## 8. Open Questions

The binding open-question register (DD-1..7, OQ1/4/6, and the roadmap dating FLAG)
lives in **Technical Specification §12**. Do not decide any of them unilaterally.

---

*End of design document v1.0. Next: issue & milestone breakdown of Stage 0/1, with this document as the slicing basis.*
