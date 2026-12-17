# PlotPin — Your campaign, pinned.

Local-first, single-user campaign mapper (Tauri 2 + React 18 + TypeScript strict + Leaflet `CRS.Simple`). No database, no network, no telemetry.

## Quickstart

Prerequisites: Node 22 (`.nvmrc`), Rust stable via [rustup](https://rustup.rs/),
and the [Tauri 2 system dependencies](https://v2.tauri.app/start/prerequisites/)
for your platform (on Debian/Ubuntu: `libwebkit2gtk-4.1-dev`, `build-essential`,
`libayatana-appindicator3-dev`, `librsvg2-dev`, `libxdo-dev`, `libssl-dev`).

```bash
nvm use        # pinned in .nvmrc (Node 22)
npm ci
npm run typecheck
npm run lint
npm run test
npm run dev    # Tauri 2 window with the React shell
```

Frontend-only checks (no Rust/WebKit needed):

```bash
npm run frontend:build   # production bundle into dist/
```

Persistence checks (the atomic save pipeline, INV-1/INV-2):

```bash
npm run test:core          # Rust core: schema, containment, pipeline, fault matrix
npm run test:persistence   # process E2E: real core binary, real disk, real loader
```

Both run in CI. `npm test` stays Rust-free so the local loop stays fast. The case
matrix and the known gaps (Tauri IPC transport, non-Linux runtime evidence) are in
[`docs/design/persistence-testing.md`](docs/design/persistence-testing.md).

`npm run frontend:dev` is the internal Vite dev-server hook that
`tauri.conf.json` starts during `npm run dev`; it is not a standalone browser
target. Use `npm run dev` for the app.

`npm run build` is the native Tauri release build and therefore needs the Rust
and system prerequisites above. The app makes no network calls and ships no
updater.

## Frozen contracts (read before coding)

- `docs/PlotPin Technical Specification.md` — build rules, INV-1..6, FR-1..8
- `docs/PlotPin Architecture & Design Doc.md` — seam interfaces, pipelines, store shape
- `schemas/campaign.schema.v1.json` — **FROZEN 2026-11-30** (pp-00004): normative `campaign.json` grammar v1; validation runs on load AND write (S6) via the binding in `src/domain/schema.ts`
- `docs/archive/PlotPin campaign.json Schema v1.md` — archived OQ3 draft (superseded; **not a contract** — the frozen grammar above and Tech Spec §4.2 are normative; word-for-word freeze review: `docs/design/schema-freeze-review.md`)
- `docs/PlotPin Visual UX Wireframes.html` — Iteration 4 frozen layout + tokens
- `docs/design/persistence-design.md` — persistence design spec (Stage 0, pp-00003)
- `docs/ADRs/` — seam + PlayerProjection decisions (DoD):
  [ADR-001 Storage Seam](docs/ADRs/ADR-001-storage-seam.md),
  [ADR-002 Viewport Seam](docs/ADRs/ADR-002-viewport-seam.md),
  [ADR-003 PlayerProjection](docs/ADRs/ADR-003-player-projection.md),
  [ADR-004 No georeferencing in v1](docs/ADRs/ADR-004-no-georeferencing-in-v1.md),
  [ADR-005 Lock Seam](docs/ADRs/ADR-005-lock-seam.md)
- `AGENTS.md` — canonical AI-agent instructions

## G4 perf measurement (Stage 0 spike, pp-00001)

```bash
npm run fixture:f2   # deterministic F2 fixture (8000x6000, 550 Pins, 320 panels, 3 routes)
npm run bench:g4     # warm-up + interleaved passes, p95 per interaction class -> tests/perf/reports/g4-report.json
```
Protocol (warm-up, interleaving, cold-run rejection) and report format:
[`tests/perf/README.md`](tests/perf/README.md).

### G4 spike prototype (pp-00002, disposable)

Leaflet `CRS.Simple` measurement prototype quarantined in
[`spike/leaflet-prototype/`](spike/leaflet-prototype/README.md);
archived verdict (**green**, p95 < 100 ms on all classes) in
[`docs/spike/G4-REPORT.md`](docs/spike/G4-REPORT.md). Nothing from
the prototype graduates to Stage 1 except the numbers.

### F2 viewport frame-path report (pp-00049, advisory)

```bash
npm run bench:viewport   # production viewport in headless Chromium -> docs/perf/f2-viewport-report.json
```
Measures input-to-frame and the frame-path counters on the real `MapViewport` and
Leaflet surface. Verdict and caveats: [`docs/perf/F2-VIEWPORT-REPORT.md`](docs/perf/F2-VIEWPORT-REPORT.md).
Advisory until the pp-00035 CI gate.

## Schema v1 (frozen, pp-00004)

```bash
npm run fixture:f0           # smoke fixture: tiny map, 5 Pins, 3 panels, 2 Event Links
npm run fixture:f1           # referential stress: planted orphans, unknown fields, absent playerVisible
npm run schema:check         # validates F0/F1/F2 against the frozen grammar + binding tests
```

Grammar: `schemas/campaign.schema.v1.json` (S1–S9). Binding: `src/domain/schema.ts` —
structural validation (JSON Schema) + referential integrity (S3) for the load and
write paths. Domain I/O: `src/domain/load.ts` (load stage 1) and
`src/domain/serialize.ts` (writer guard, INV-2). Freeze review:
`docs/design/schema-freeze-review.md`.

## Player Mode boundary (INV-5/INV-6, pp-00015)

`src/domain/playerProjection.ts` is the single boundary: `projectPlayerView(doc)` returns
only player-visible Pins and routes, panels referenced by a player-visible Pin (union
rule), Event Links whose endpoints are both included, maps referenced by included content
or `partyPosition`, and `partyPosition` itself. Ghost Preview is a typed INV-6 exception
that GM Mode owns and Player Mode can never receive. The lint rule
`plotpin/no-gm-store-read` rejects `campaign` / `deletionSession` / `undo` reads in every
player-named module.

```bash
npm run test:leak            # INV-5/INV-6 domain, property, type and lint suite
```

Matrix and release-gate notes: [`docs/design/leak-testing.md`](docs/design/leak-testing.md)
(LK1–LK16).

## Layout

`src/domain/` · `src/storage/` · `src/viewport/` · `src/ui/` · `src/store/` · `src-tauri/` · `schemas/` · `tests/fixtures/` (F0–F4, F-crash, F-leak generator).

## Compliance notes for agents

- UI copy: **Pin / Map / Campaign / Event** (code type `marker` never user-facing; links shown as **Event Links**).
- Player Mode renders only from `projectPlayerView()`; pin/route `playerVisible` defaults to `false`, while panels use the S9 tri-state (absent derives, `false` force-hides, `true` no-op); player-named modules may not read `campaign`, `deletionSession` or `undo` (lint-enforced).
- Rust core owns writes (tmp → fsync → `.bak` → rename → fsync dir). Single-slot `.bak` (newest proven-hydratable file — schema + containment + no hard integrity finding; see `docs/GLOSSARY.md`; no history stack in v1 — OS/user backups own deeper history). Zero network (lint-enforced).
