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

Multi-user, VTT features, cloud sync, player view, georeferencing (OQ6 default: no), plugins, mobile, arbitrary HTML in panels.

---

## 3. Options Considered

Four architectural forks needed resolution. Everything else had a single viable path.

### 3.1 Fork A — Who owns the filesystem?

The atomic-write pipeline (tmp → fsync → rename → rotate `.bak` → fsync dir) is the most correctness-critical code in the app.

| Option | Description | Cost | Risk |
|---|---|---|---|
| **A1: Rust core owns writes** | Tauri commands (`load_campaign`, `save_campaign`) implemented in Rust; fsync/rename/lock in one place; WebView gets a typed RPC client | Moderate: small Rust surface (~300 lines), bridge error mapping | Team must maintain two languages — mitigated: Rust layer is deliberately dumb (I/O only, zero domain logic) |
| **A2: TS via `tauri-plugin-fs`** | Storage seam written purely in TypeScript using the FS plugin | Low initially | Plugin offers rename/write but **no fsync guarantee** and no directory-fsync; crash semantics differ per OS; INV-1 becomes unverifiable. Fatal flaw |
| **A3: Hybrid (TS writes, Rust fsyncs)** | Split pipeline across the boundary | Highest | Two owners for one atomic operation = race conditions and blame ambiguity. Rejected outright |

**Decision: A1.** Data durability semantics are OS-sensitive; centralizing them in Rust makes INV-1..3 testable with native crash injection (kill -9 at syscall boundaries) and keeps the TS storage seam a thin, mockable async client.

### 3.2 Fork B — Marker rendering strategy

| Option | Description | Cost | Risk |
|---|---|---|---|
| **B1: DOM/SVG markers** (Leaflet default) | Each marker = DOM node, browser handles hit-testing | Lowest code | 500+ DOM nodes with CSS transitions + transform churn measurably degrades pan/zoom at F2 scale; G4 risk concentrated in exactly the interaction classes we must pass |
| **B2: Canvas layer** (`Leaflet.Canvas-Markers` pattern, first-party) | Markers drawn into one canvas overlay; hit-testing via spatial index (rbush) | Moderate: own hit-test + hover/click logic | Accessibility loss (no DOM nodes) — mitigated via keyboard-driven marker list and lookup bar |
| **B3: WebGL overlay** (PixiJS) | GPU rendering, thousands of markers free | High | Overkill for 500 markers; dependency weight contradicts solo-maintainability; debugging opacity. Rejected |

**Decision: B2.** Single draw path from day one (no DOM/canvas threshold switch = one code path to test), predictable perf at F2, and — critically — the Stage 0 spike measures this exact configuration, so the G4 gate is measured on the chosen architecture, not a proxy. WebGL remains a documented escape hatch only if F2 adversarial variants (10k markers) ever become a real requirement — none exists today.

### 3.3 Fork C — React ↔ Leaflet integration

| Option | Description | Cost | Risk |
|---|---|---|---|
| **C1: `react-leaflet`** declarative components | Markers/view state as React elements; library syncs to map | Low upfront | React re-render cycle sits between input and frame for every pan/zoom; virtualization of high-frequency viewport events requires fighting the library; a second dependency in the hottest path |
| **C2: Imperative bridge** | Leaflet instance owned by one `MapViewport` component via `ref`; React never touches the map imperatively during gestures; a subscribe/notify ring keeps Leaflet state and store eventually-consistent | Moderate: hand-written bridge (~150 lines) | Bridge drift bugs — mitigated by typed events and one-directional flow (React → commands for authoring, Leaflet → events for viewport) |

**Decision: C2.** The frame path must contain zero React reconciliation (tech spec §6 FR-1); react-leaflet puts reconciliation *inside* the frame path by design. The bridge is small, explicit, and testable without a DOM via the seam interface.

### 3.4 Fork D — Undo model

| Option | Description | Cost | Risk |
|---|---|---|---|
| **D1: Snapshot undo** | Push deep-cloned store state before each mutation; undo = restore | Trivial to implement | Panels contain arbitrary markdown; F2 = 500 markers → snapshot-per-keystroke is memory-heavy and coarse (undo granularity unusable in editors) |
| **D2: Command pattern with inverses** | Every domain mutation returns its inverse; undo pops and applies | Higher: every command needs an inverse (but the mutation set is small: add/remove/update/move/link) | Inverse bugs corrupt state silently — mitigated: every undo round-trip is property-tested (apply ∘ inverse = identity) |
| **D3: No undo; rely on `.bak`** | Cheapest | Lowest | Violates the product's interaction promise ("delete is undoable in session", tech spec §5.5/INV-4). Rejected |

**Decision: D2**, with **coalescing** for high-frequency text edits (debounced 500 ms inside panel editors so undo steps are words/phrases, not keystrokes).

---

## 4. Decision Summary

1. **Two-process architecture:** WebView (UI + TS domain) ↔ Rust core (I/O, locking, atomic pipeline). Domain logic lives entirely in TypeScript; Rust is a dumb, thoroughly-tested pipe.
2. **Canvas marker layer** with own hit-testing; one rendering path, spike-validated.
3. **Imperative React↔Leaflet bridge**; zero React in the frame path.
4. **Command-pattern undo** with property-tested inverses, coalesced text edits.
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
│  probe_asset · + atomic pipeline, recovery, watch? (no)        │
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

```typescript
// viewport/RasterSource.ts — the ONLY raster abstraction (R1.4 swap point)
export interface RasterSource {
  readonly kind: "single-image" | "tiled";          // diagnostic only
  load(map: MapRef, basePath: string): Promise<LoadedRaster>;
}
export interface LoadedRaster {
  width: number; height: number;                    // pixel space definition
  drawAt?( /* for tiled: nothing — Leaflet L.GridLayer subclass */ ): never;
  toTileLayer(): L.Layer;                           // v1: L.ImageOverlay; v2: grid
}
```

The single secret the Viewport Seam protects: **nothing outside `viewport/` knows whether the map is one image or ten thousand tiles.** `CoordMapper` (screen ⇄ map-pixel ⇄ marker geometry) is the second export of the seam and owns *all* arithmetic — no component ever multiplies by zoom factors itself. This is where T1–T4 (transform-never-in-render-path) is enforceable by lint rule: `CoordMapper` results are cached per `(mapId, transformVersion)` and recomputed only on `moveend`-class events.

### 5.4 `.bak` rotation — precise semantics (D15 hardened)

Contrary to naive last-write rotation, `.bak` holds **the newest file proven hydratable**:

- On save: step 5 copies current live → `.bak` **only after the live file is assessed
  as hydratable: the same schema and containment checks as a save, plus no hard
  integrity finding** (`GLOSSARY.md`). A live file that fails is preserved as
  `campaign.json.corrupt-<ts>`; the existing `.bak` is kept (OR20/OR22/RE5).
  Quarantine-class findings do not block rotation; the load side repairs and reports
  them (OR23).
- On load-recovery: after user confirms "restore backup", the *broken* live file is preserved as `campaign.json.corrupt-<ts>` before `.bak` overwrites live — a corrupted file is evidence, never deleted by us.
- Timestamps: rotation writes `campaign.json.bak.meta` `{ rotatedAt, previousSize }` for Recovery Mode UI.
- Single slot, no history stack (v1; OS/user backups own deeper history — documented in README).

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
  undo:      { past: unknown[]; future: unknown[] };  // entry type owned by the command layer
  deletionSession: DeletionSessionState | null;     // INV-4 soft-delete tracking; null until hydrated
}
```

The store also carries the `SessionActions` (`openCampaign`, `restoreBackup`,
`retryLoad`, `requestDelete`, `undoDelete`, `redoDelete`, `confirmPendingDeletions`,
`saveNow`) defined alongside the shape in `src/store/index.ts`. `campaign` mirrors
`deletionSession.doc` after hydration; saves serialize `documentForSave(session)` so
unconfirmed deletions never reach disk, and `markSaveSucceeded(session, savedJson)`
hardens confirmed deletions only when the written bytes match.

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
map "moveend"     → CoordMapper recompute (cached)
                 → store.ui.viewportRatio = … (throttled, non-dirty)
marker hit-test   → rbush query on canvas click → dispatch(select)
```

The only React re-renders caused by the map are on `moveend`-derived, throttled UI chrome (zoom %, minimap) — never the map layers themselves.

### 5.6 Canvas marker layer

- One `<canvas>` overlay, redrawn on: Leaflet `move` (if visible bounds changed), zoom end, marker-set change. Redraw is **bounds-windowed**: only markers intersecting the padded viewport rect are drawn (typical F2 view: <50 draws).
- Spatial index: RBush rebuilt lazily (dirty-flag) after marker add/remove/move — O(log n) hit-test, O(n) rebuild at 500 markers is <2 ms.
- States drawn in-canvas (hover ring, selected glow, category color from a fixed 4-color palette). Marker shapes are vector-drawn glyphs (no per-marker image assets in v1).
- Keyboard affordance compensates accessibility loss: marker list panel (sortable, filterable) with full keyboard nav, and `Ctrl+K` lookup navigates identically.

### 5.7 Lookup (G2) — index design

In-memory inverted index over markers (name), panels (title + body), maps (name):

- Built at load; incrementally patched by `dispatch` (each command declares its index deltas — same choke point as undo).
- Ranking: trigram substring score + recency boost for currently-open entities; fuzzy tolerance = 1 edit distance at ≥4 chars (hand-rolled ~120 lines; **fuse.js rejected** — its scoring is opaque and uninstallable-in-head, violating the solo-maintainer constraint).
- Budget enforcement is mechanical: E2E test asserts the scripted happy path (`Ctrl+K → type "vila" → Enter`) lands on the target marker within 3 recorded interactions.
- Perf guard: index build must be <150 ms on F2 (CI-checked); otherwise fall back to linear scan (which at 500 markers is also fine — the index is a latency insurance, not a feature).

### 5.8 Panel editor & markdown pipeline

```
textarea ⇄ debounced(500ms) coalesced "edit-panel-body" commands
preview ← render(marked.parse(body)) → sanitize(DOMPurify, tag allowlist) → scoped CSS
```

- Allowlist: headings, em/strong, ul/ol/li, blockquote, code, pre, img (src must resolve into `assets/` — same containment check as Rust, enforced in TS too), links (internal `plotpin://entity/<uuid>` vs external http(s)).
- Internal links render as clickable chips navigating to the entity — journal links are authored *inline* via `[[`-autocomplete; the resulting `journalLinks` entries are derived at save time (single source of truth: markdown text; `journalLinks` in JSON is the serialized projection).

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
| **IPC as attack surface** | Medium | Tauri allowlist: only the 5 commands above exposed; args validated (`dir` must exist & be dir); no arbitrary `read_file` command, ever |
| **XSS via panel markdown** | Medium | DOMPurify allowlist post-parse; no `dangerouslySetInnerHTML` outside the sanitized pipeline; image `src` allowlist; CSP forbids remote origins |
| **Crash-injection gaps** (atomicity believed but not proven) | High | INV-1 property tests kill the process at injected syscalls across the pipeline ×100 permutations in CI (native harness, part of Stage 1 DoD) |
| **Canvas hit-test drift** (marker visually here, clickable elsewhere) | Medium | Single shared `CoordMapper` — geometry used for draw and pick is identical by construction; golden-layout tests assert pixel equality |
| **Undo inverse bugs** | Medium | Property tests: `apply(inverse(apply(cmd))) ≡ identity` for every command × F0–F2 states |
| **Leaflet 1.9 maintenance mode** (project effectively frozen upstream) | Low–Med | Documented: CRS.Simple is simple enough to reimplement behind the seam if ever needed; escape hatch = swap Viewport seam implementation, contract stays |
| **Privacy** | — | By construction: no network calls, no telemetry, no auto-update phoning home (Tauri updater disabled); all data in user-chosen folder; verified by CI netstub (any `fetch`/socket import fails lint) |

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

| ID | Question | Needed by |
|---|---|---|
| DD-1 | `journalLinks` as derived projection (recommended) vs author-editable — affects schema freeze wording | Stage 0 freeze review |
| DD-2 | German-first or English-first UI for internal milestone (strings are i18n-ready; pick default locale for Feb usability target) | Early Stage 1 |
| DD-3 | Do we ship `Ctrl+K` fuzzy scoring weights as config (for self-tuning after dogfood weeks) or freeze them? | Post-dogfood, non-blocking |
| DD-4 | Stale-lock threshold (72h proposed) — sane for a desktop box that sleeps? | Before first alpha |

---

*End of design document v1.0. Next: issue & milestone breakdown of Stage 0/1, with this document as the slicing basis.*
