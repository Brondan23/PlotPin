---
name: PlotPin Guardrails
description: PlotPin build rules, invariants, seams, and terminology. Load before any PlotPin feature or fix.
---

# PlotPin guardrails

Local-first single-user campaign mapper. Tauri 2 + React 18 + TypeScript strict + Leaflet 1.9 (`CRS.Simple`). No database, no network, no telemetry.

## Load first

`AGENTS.md` (canonical), then the frozen contracts in `docs/`: Technical Specification v1.1 (INV-1..6, FR-1..8, DoD §13), Architecture & Design Doc (seams, pipelines, store shape). The schema grammar is `schemas/campaign.schema.v1.json`; Tech Spec §4.2 wins on field conflicts. Read sections on demand per the AGENTS.md table — they are not auto-loaded.

## Non-negotiables

- **Terminology:** UI/docs say Pin / Map / Campaign / Event. `marker` is code-types only. `journalLinks` renders as "Event Links".
- **Mutations:** every mutation goes through `dispatch(command)` in `src/domain/` (apply → inverse → dirty → `AutosaveScheduler.tick()`, 2s idle debounce). No direct store mutation from components.
- **Seams:** only `storage/` (persistence) and `viewport/` (raster, coord transforms, overlays). Dependency rules: `ui → store → domain → (nothing)`; `ui → viewport` bridge only; `storage/`, `viewport/ → domain` types only; `domain/` imports nothing above it.
- **Player boundary:** `projectPlayerView(doc)` in `src/domain/playerProjection.ts` is the single boundary. Player Mode renders only from the projection. Pin/route `playerVisible` defaults to `false`; panels use the S9 tri-state (absent derives, `false` force-hides, `true` no-op). Ghost Preview is 15% opacity, non-interactive, GM-only, behind its kill-switch.
- **Frame path:** zero React reconciliation during pan/zoom. `CoordMapper` owns all zoom arithmetic.
- **Persistence:** Rust owns writes (tmp → fsync → `.bak` → rename → fsync dir). TS validates, Rust re-validates. Corrupt files become `campaign.json.corrupt-<ts>`, never deleted.
- **Zero network:** `fetch`/sockets fail lint.
- **Strictness:** TS strict, zero `any` in `domain/`, `storage/`, `viewport/`.

## Branches

`<type>/<slug>`; type one of `feature`, `bugfix`, `docs`, `refactor`, `chore`, `test`. With an issue number: `<type>/pp-<NNNNN>-<slug>` (for example `docs/agents-md-optimization`, `feature/pp-00015-player-projection`). Never commit to `main`.

## Build order

`domain/` → Rust core + `storage/` → `viewport/` + canvas → React shell + store → panels/lookup/links/recovery → Playwright E2E.

## Verify

`npm run typecheck`, `npm run lint`, schema round-trip, INV-1..6 tests for the touched area. Use `/verify` and `/leak-sweep`.
