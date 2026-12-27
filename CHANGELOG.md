# Changelog

Notable changes to PlotPin. Dates are UTC. The frozen contracts in `docs/` and `AGENTS.md` outrank anything written here.

## 2026-12-26 — Pin icon system and cartographer's palette (ui-improvements)

- Replaced the round, colour-coded Pin glyph with one icon per Pin type — flag (Location), figure (NPC), exclamation mark (Quest), keyhole (Secret) — drawn on an ink casing in a single parchment/ink palette (`src/viewport/pinIcons.ts`, `src/viewport/pinTokens.ts`, `src/viewport/pinLayer.ts`). Shape, not colour, identifies a type; GM-only Pins keep the reserved meaning as the same icon drawn outlined and 4 px larger. Picking, hovering, snapping and the two-tone focus frame now work on the icon's box.
- `ui/icons.tsx` renders the same geometry through `PinGlyph`, so lists, category chips, the status legend and Quick Lookup show exactly what the Map draws.
- Repainted the studio shell on a cartographer's palette: warm ink and leather surfaces, parchment text, brass actions, moss success and ember danger, with river and plum reserved for links and secrets. Category chips no longer carry per-type colours, and the Inspector's round identity plate is gone.
- The frame-path probe counts Pin strokes (`canvasPinStrokes`) instead of arcs. The archived F2 browser report predates the icon renderer, keeps its `canvasArcs` counts as historical evidence, and has **not** been re-measured — that is the open follow-up for the Tech Spec §7 frame-path evidence.
- Amended Technical Specification FR-2, ADR-002, Architecture & Design Doc §5.6, the viewport test matrix (PR1–PR11, PK1, PK11) and the wireframe banner; the Inspector's Pin Directory now carries a four-icon key so the shapes are learnable without colour.

## 2026-12-21 — Frozen Pin renderer: double-ring palette and reserved hollow (pp-00020, #17, M2)

- Added `src/viewport/pinTokens.ts`: frozen Design Handoff tokens for player-visible Pins (2 px dark outer ring `#121215`, 2 px light halo `#f0f0f4`, shadow, 4-category fills remapped by role: location `#4f9ee0`, npc `#e05555`, quest `#e0a02e`, note `#9a5fd0`) and one `pinVisualFor` decision. The reserved hollow for GM-only Pins (`playerVisible !== true`, fail-safe S7) uses the same category hue at alpha 0.28, +2 px radii and brighter rings (`#3b3b46` / `#ffffff`).
- `pinLayer` paints halo (with shadow), outer ring and core per Pin; query padding and pick reach cover the largest GM-only glyph, and the focus ring radius moves to 18 so the two-tone ring clears it. Added `MapSurface.onPinHover` (reported in container pixels; null on leave, drag, map movement) and the GM hover tooltip in `MapViewport`/`usePinTooltip` (direct DOM writes, no React render per pointer move). Shared labels make the tooltip and Inspector card echo visibility redundantly with the hollow glyph.
- Added PR1–PR11 cases (`tests/viewport/pinVisual.test.ts`, extended `tests/viewport/pinLayer.test.ts`, new `tests/ui/pinTooltip.test.tsx`) and documented them with a frozen-token and GM-only amendment checklist in `docs/design/viewport-testing.md`; amended FR-2, ADR-002 and the Architecture & Design Doc seam notes. No Player Mode, projection, schema, persistence or Rust changes.
- Re-ran `npm run bench:viewport` after the renderer change: all classes p95 ≈33 ms on F2 (synchronous frame work p95 ≤1.1 ms), verdict unchanged (advisory green, Chromium caveat kept); `docs/perf/f2-viewport-report.json` and `docs/perf/F2-VIEWPORT-REPORT.md` updated.

## 2026-12-17 — F2 frame-path proof and advisory browser report (pp-00049, #84, M2)

- Added `npm run bench:viewport`: drives the production `MapViewport`, Leaflet surface and contained raster read in headless Chromium on the F2 fixture, through the binding thermal-drift protocol. It reports input-to-frame p50/p95/max/mean, the synchronous frame work per interaction, and frame-path counters (store notifications, JSON parse/stringify, React commits, raster reads, object URLs, settles, `moveend`s and canvas Pin draws). A positive control must move every probed counter before a zero is accepted.
- Published `docs/perf/f2-viewport-report.json` and `docs/perf/F2-VIEWPORT-REPORT.md`: **advisory green** (every class below 100 ms p95; zero store, React and raster work during pan or zoom, and no JSON calls through the globals the probe wraps; one settle per completed move). Advisory until the pp-00035 CI gate. **The 500-Pin, 100 ms p95 criterion on the reference machine is not met yet**: the run used Chromium, not the WebKitGTK webview that ships. Not measured here: WebKitGTK, pointer drag and wheel/pinch.
- `runHarnessAsync` shares the thermal-drift schedule with `runHarness`, so the local and browser samplers cannot drift apart. Local sampler behaviour and the archived spike verdict are unchanged; the spike's `PlaywrightSampler` placeholder type is replaced by `AsyncSampler`.
- Dev-only: the browser bench loads its Playwright from the quarantined spike install; the root package gains no dependency.

## 2026-12-15 — Complete generated fixture set (pp-00016, M1)

- Added deterministic `generateF3.ts` (advisory mid-size 3-map campaign: 220 Pins, 120 panels, 320 Event Links, 4 routes) and `generateF4.ts` (advisory extreme single 12000×9000 image: 350 Pins, 150 panels, 450 Event Links, 2 routes), sharing the seeded `profileFixture.ts` builder and one parameterized fixture suite; both schema-valid, integrity-clean and unit-tested. F0 now meets the issue's 1000×800 tiny-map dimensions.
- Packaged F-leak under the generated-artifact policy: deterministic CLI (`fixture:f-leak`, plus `--corpus <dir>` emitting 50 documents + `manifest.json` with names/seeds/SHA-256 hashes) verified byte-identically in CI, explicit GM-only-panel link from a visible Pin, schema/integrity/determinism tests. Ghost Preview remains runtime-only; no schema field was added and Tech Spec §8 was reconciled with FR-8's runtime boundary (LK11/LK12 guards).
- Expanded `crashCases.ts` into a typed F-crash manifest covering JSON cases (including `valid-json-invalid-schema`) and filesystem scenarios (`tmp-leftover`, `stale-lock`, `corrupted-live-file` with valid backup + rotation metadata, and `corrupted-live-and-backup` for Safe Mode); load and persistence E2E tests consume it instead of inline payloads, and persistence E2E generates F1 in-process.
- CI now verifies byte-identical generator output for F0–F4 and F-leak (default document and full corpus/manifest) offline, keeps F2 wired as the `bench:g4` input, and the fixture artifact policy is documented in `tests/fixtures/README.md`.

## 2026-12-14 — Additive panel visibility override (pp-00043, S9)

- Added optional `panels[].playerVisible` as an S1-additive S9 tri-state: absent derives from referencing Pins (union rule), `false` force-hides even on a player-visible Pin, `true` is a documented no-op and never widens visibility. No `schemaVersion` bump, no migration, no Rust logic change.
- `projectPlayerView` now includes a panel only when a referencing Pin is player-visible and the panel is not force-hidden; projected Pin `panelIds` are filtered to included panels so a hidden panel id cannot leak.
- Extended the leak matrix LK2/LK3/LK6/LK9/LK13 and the F-leak fixture with force-hidden and true-no-op panels; added TS schema/writer round-trip tests, a PE16 atomic-write round-trip, and Rust `sc14` (panel tri-state). The panel predicate is fail-closed (`playerVisible === undefined || playerVisible === true`), matching S7's posture.
- Amended Tech Spec §4.2/§5.6/§5.7, ADR-003 and the schema freeze-review amendment.

## 2026-12-11 — PlayerProjection INV-5/INV-6 boundary (pp-00015, M1)

- Added `src/domain/playerProjection.ts`: the single `projectPlayerView(doc)` boundary, including player-visible Pins/Routes, union-derived panels, Event-Link endpoint filtering, referenced Maps and `partyPosition`. `GhostPreview` is a typed INV-6 exception (unique-symbol brand) that cannot enter a projection.
- Added the identity-keyed projection cache (`createPlayerProjectionCache`, `getPlayerProjection`) plus shallow freeze depth: projection-owned objects, copied Pins and each Pin's `panelIds`/`geometry`/`journalEntryIds` freeze; doc-owned panels/routes/partyPosition stay mutable.
- Replaced the spoofable `store.campaign` selector with the local `plotpin/no-gm-store-read` ESLint rule: in every player-named module (including viewport overlays and capitalised directory trees) reads of `campaign`, `deletionSession` and `undo` fail on any object, as do destructuring, constant-foldable computed keys, dynamic computed access (fail-closed) and reflective whole-state reads (`getState`, `Reflect.get`, `Object.entries`, …).
- Branded the projected Pin (`ProjectedMarker`) separately from `GhostPreview`, so a ghost Marker cannot be laundered into a PlayerPin; LK11 proves the container, element and brand-required assertions.
- Added the F-leak adversarial generator (`tests/fixtures/leakCases.ts`) and the deterministic 50-document property sweep; pp-00016 will serialise it into committed fixture files.
- Added `docs/design/leak-testing.md` (LK1–LK16) and extended MT1 to guard both matrices; `npm run test:leak` is the named release gate CI now runs.
- Amended Tech Spec §5.6/§5.7 and ADR-003 to include linked maps, the panel union rule, Event Link inclusion and the GM-only slice scope.
- Follow-up: the additive panel visibility override is tracked in <https://github.com/Brondan23/PlotPin/issues/71>.

## 2026-12-05 — Stage 0 closed (spike window 1.–5. Dec 2026)

Stage 0 exit artifacts recorded: G4 measurement report (`docs/spike/G4-REPORT.md`, Go/Kill/Pivot per red path), persistence design spec, frozen `campaign.json` schema v1, and the OQ6 Step 1 decision (no georeferencing). The Tech Spec §10 section is now a closed anchor and carries no forward-looking requirements.

Scope guard (PM directive, still binding in spirit): no Player-Mode implementation may displace spike work; Stage 0 measured the GM core flow and additionally carried the canvas keyboard-focus investigation (verdict in `docs/spike/canvas-keyboard-focus.md`). Design-side parallel track (coordination, not a dev deliverable): motion values stay Draft until spike data replaces them; Iteration 5 backlog = measured motion values, canvas-focus verdict, pin-overlap rule (DD-7), route-recording interaction (DD-6), ghost-preview finalization per Q19 equipment.

## 2026-12-04 — Storage Seam atomic write pipeline (pp-00012, M1)

- Added the GUI-free `plotpin-core` crate (`src-tauri/core`, workspace member) implementing Tech Spec v1.1 §5.1 as one deep function, `save_campaign(dir, json)`: schema validation → asset-path containment → stale-tmp cleanup → exclusive tmp write + fsync → `.bak` rotation (with advisory `.bak.meta`) → atomic rename → directory fsync.
- Paths are derived from the campaign folder only, so a cross-volume rename cannot be expressed; the JSON text is written byte-for-byte, so unknown fields, key order and formatting survive (S1).
- Rust re-validates the frozen schema (embedded with `include_str!`) and deliberately does not re-implement referential integrity: the TypeScript writer guard owns S3, and both halves are pinned by tests.
- Added `src/storage/{errors,StorageClient,TauriStorageClient}.ts` and `src/store/{autosaveScheduler,campaignSaver}.ts`: the seam is bytes-only, orchestration lives in `store/`, and all three triggers (2 s autosave, explicit save, save-before-close) share one serialize→save path.
- Added `src-tauri/src/commands/save_campaign.rs` and registered it; `SaveGate` serializes in-process saves (cross-process locking is pp-00013).
- Verification: 137 named cases across `SC`/`CN`/`PA`/`OR`/`FM`/`GA`/`TA`/`AS`/`SV`/`PE`/`MT`, including a real `abort()` crash matrix and an F2-scale save/reload smoke. `npm run test:core`, `npm run test:persistence`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run schema:check` and `npm run frontend:build` are green; CI gates Rust fmt/clippy/tests plus the process E2E.

## 2026-12-03 — Domain schema binding + I/O guards (pp-00011, M1)

- Added `src/domain/load.ts`: parse stage 1 returns typed `parsed` results and surfaces S3 integrity issues for later quarantine, or `rejected` results with readable parse/schema issues. It never throws into UI state.
- Added `src/domain/serialize.ts`: the writer guard validates before serialization and refuses invalid documents (INV-2), preserving unknown fields and absent `playerVisible`.
- Added a handwritten type/schema drift guard (`tests/schema/type-drift.test.ts`) covering property keys, literal value shapes, and required lists for every campaign object.
- Added the minimal deterministic F-crash JSON cases (`tests/fixtures/crashCases.ts`); the filesystem variants remain with pp-00016.
- Verification: `npm run typecheck`, `npm run lint`, `npm run test`, `npm run schema:check`, and `npm run frontend:build` are green.

## 2026-12-03 — Stage 1 app scaffold (pp-00010, M1 opener)

- React 18.3.1 + Zustand 5.1.0 + Vite 7.3.8 frontend with TypeScript strict, a typed store shape, and a jsdom mount smoke test.
- Tauri 2 shell (`src-tauri/`) with a minimal capability (`core:default`), restrictive CSP, provisional `dev.plotpin.desktop` identifier, and placeholder icons; no plugins, no updater, no commands.
- `npm run dev` starts the Tauri window; `npm run frontend:build` checks the bundle without Rust/WebKit. CI now runs the frontend bundle check.
- Native window boot and `tauri build` verified on the CachyOS reference machine; CI green on the scaffold commit.

## 2026-11-30 — `campaign.json` schema v1 **frozen** (pp-00004, Stage 0 exit artifact 3/4)

`schemas/campaign.schema.v1.json` is declared **frozen** for `schemaVersion: 1`.

- Full Tech Spec v1.1 §4.2 structure incl. the D17 additions: `playerVisible` (fail-safe default absent/false, S7), `visitedAt`, `routes[]`, `partyPosition`; `maps` as array (D13/S5); flat discriminated geometry union (S4); UUIDv4 ids (S2); `schemaVersion` const 1 (S1).
- Validator binding `src/domain/schema.ts`: single import for the **load and write** paths (S6) — JSON-Schema structural validation plus referential integrity checks (S3) that report orphans, never silently drop or repair them.
- Word-for-word freeze review against the dev schema draft recorded in `docs/design/schema-freeze-review.md` (discrepancies resolved or explicitly deferred; Tech Spec §4.2 normative on conflicts).
- Fixtures F0 (smoke) and F1 (referential stress) added as deterministic seeded generators; F2 generator refactored onto shared helpers **byte-identically** (sha256 `d57a7b91…` unchanged).
- Tag: `schema-v1-frozen`.

## 2026-11-28 — Technical Specification ratified at v1.1 (D17 Player View, Q19 Ghost Preview)

Moved here from the Tech Spec header (the spec now states only the current contract):

1. Non-goal "player-facing view" replaced by "remote/networked player view"; local **Player Mode** is in scope (FR-7) — D17 ratification.
2. Schema v1 extended: `marker.playerVisible`, `marker.visitedAt`, top-level `routes[]`, `partyPosition`.
3. New release-blocking invariants INV-5 (spoiler-leak boundary) and INV-6 (ghost-preview containment).
4. New functional requirements FR-7 (Player Mode) and FR-8 (Ghost Preview with kill-switch).
5. Terminology contract added (UI: Pin/Map/Campaign/Event; code: marker).
6. Stage 0 scope-guard codified; canvas keyboard-focus added to spike agenda.
7. Stage 1 scope extended by Player Mode components C15–C18.
8. Open questions refreshed (DD-1 still open; roadmap date discrepancy flagged).
9. OQ6 Step 1 decided: no georeferencing in v1 — see `docs/ADRs/ADR-004-no-georeferencing-in-v1.md`.
