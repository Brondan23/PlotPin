# PlotPin — Agent Guide

> Local-first single-user campaign mapper. Tauri 2 + React 18 + TypeScript strict + Leaflet 1.9 (`CRS.Simple`). No database, no network, no telemetry.

This file is the single source of truth for AI-agent behavior in this repo (OpenCode). Edit behavior here.

## How to work in this repo

0. **Always do work in a separate branch** — never commit work directly to `main`. This applies to implementation, infra, config, documentation, bugfix, and refactor work alike. Create a branch named `pp-<NNNNN>-<short-slug>` (e.g. `pp-00002-leaflet-prototype`) from up-to-date `main` before making changes, and keep all work on that branch (PR merges back to `main`). For work without an issue number, use the next free `<NNNNN>` slot.
1. **Read the frozen contracts first** — they outrank any issue text:
   - `docs/PlotPin Technical Specification.md` (v1.1: build rules, INV-1..6, FR-1..8, DoD §13)
   - `docs/PlotPin Architecture & Design Doc.md` (seam interfaces, pipelines, store shape)
   - `docs/PlotPin campaign.json Schema v1.md` (on-disk format draft; Tech Spec §4.2 is normative on conflicts)
   - `docs/PlotPin Visual UX Wireframes.html` (Iteration 4 frozen layout + tokens)
2. **Build in dependency order** — each layer compiles and tests green before the next:
   `domain/` → Rust core + `storage/` client → `viewport/` + canvas layer → React shell + store → panels/lookup/links/recovery → Playwright E2E.
3. **Route every mutation through `dispatch(command)`** (`src/domain/`): apply → push inverse → mark dirty → `AutosaveScheduler.tick()` (2 s idle debounce). No component mutates store state directly.
4. **Verify before finishing**: `npm run typecheck`, `npm run lint` (includes zero-network + seam-boundary rules), schema round-trip tests, and any INV-1..6 tests touching your change. E2E happy paths: onboarding ≤15 min, lookup ≤3 interactions, recovery drill, quit-with-unsaved guard, mode-toggle fuzz, ghost containment.
5. **Review-Driven Implementation Loop** — all implementation work must pass a `code-review` with zero findings before a PR is opened. If `code-review` returns findings, re-execute the implementation step (with fixes applied) and re-review. Repeat until the review passes cleanly. This loop applies to features, refactors, and non-trivial bug fixes.
6. **Skill loading — mandatory triggers (expanded)**

Do not write implementation code until the matching skills are loaded. Call `skill(id: "<id>")` at the start of each phase.

| Phase | Skills to load | Why |
|-------|----------------|-----|
| Planning & branching | `brainstorming`, `plotpin-guardrails`, `find-skills`, `dev-team`, `branch-discipline` | Plan and design thinking; load build/invariants/seams/terminology guardrails; discover needed skills; multi-person alignment; create correct `pp-<NNNNN>-<slug>` branches |
| Design / UI | `frontend-design`, `writing-docs`, `review-design` | Distinctive visual design for React/Leaflet UI; docs (README, API, wireframes); evaluate document quality |
| Code writing / refactoring | `clean-code`, `stop-slop` | TDD/test-first, naming, complexity reduction, separation of concerns, error handling; remove AI prose patterns |
| Implementing tasks from a plan (PLN-XXX) | `implement` | Turn written plan into code (TDD internally) |
| Coupling / module interfaces | `codebase-design` | Seam boundaries, dependency rules, where code belongs |
| Storage / persistence | `storage` (TS client over Rust core) — covered by `clean-code` | Atomic writes, INV-1..4, schema validation |
| Viewport / canvas / rendering | `viewport` (RasterSource, CoordMapper, CanvasLayer, HitTest, overlays) — covered by `codebase-design` | Raster, coord transforms, overlays |
| Review before PR | `code-review` | 10-point checklist (correctness, tests, error handling, types, naming, security, performance), exit gate |
| Pre-PR merge prep | `setup-github-repo`, `github-issue-reader`, `create-github-pr` | Repo scaffold, track ticket, PR creation |
| Documentation | `writing-for-agents`, `report`, `retro`, `reverse-engineer-anything` | ADRs, schema, wireframes, README, bug reports, retrospective, decompile native/browser targets |
| Reporting / debugging | `report` | Publish bug/issue reports; recovery drills, F-leak adversarial cases |

Skipping a matching row is a defect. This rule applies to features, refactors, and non-trivial bug fixes alike. `code-review` is the exit gate (rule #5); the other rows are entry/working gates.
7. **Keep `main` in sync** — never commit directly to `main`. After merging a PR, run `git fetch origin && git checkout -b main && git pull origin main` (or fast-forward) so `main` reflects `origin/main`. This follows the "always do work in a separate branch" rule and keeps `main` ready for the next iteration.

## Rules that fail the build when broken

- **Terminology contract (binding):** UI strings, docs, and UX copy say **Pin / Map / Campaign / Event**. The word `marker` lives in code types only — never in a user-facing string. `journalLinks` renders as **"Event Links"**.
- **Two seams only.** `storage/` (persistence) and `viewport/` (raster, coord transforms, overlays). See dependency rules below.
- **Player Mode boundary is one function:** `projectPlayerView(doc): PlayerProjection` in `src/domain/playerProjection.ts`. Player Mode renders exclusively from the projection — never from `store.campaign`, never via CSS hiding, never by component branching on the flag. `playerVisible` defaults to `false`; an unset field hides, never leaks. Ghost Preview (15% opacity, non-interactive, GM Mode only) is the single declared INV-6 exception and must stay typed as such plus behind its top-bar kill-switch.
- **Frame path stays clean:** zero React reconciliation during pan/zoom. React → commands for authoring; Leaflet → events for viewport. `CoordMapper` owns all arithmetic; nothing outside `viewport/` multiplies by zoom factors.
- **Atomic persistence (Rust owns writes):** tmp → fsync → rotate `.bak` → rename → fsync dir. Invalid state never reaches the writer (TS validates, Rust re-validates). `.bak` holds the newest file proven valid; corrupt live files are preserved as `campaign.json.corrupt-<ts>`, never deleted. App never boots an empty campaign over existing files.
- **Zero network:** any `fetch`/socket import fails lint. No telemetry, no analytics, Tauri updater disabled.
- **TypeScript strict, zero `any`** in `domain/`, `storage/`, `viewport/`.

## Documentation contract

Keep `docs/` in step with the implementation. When a change touches a documented contract (schema, seam, build rule, invariant, terminology), update the matching doc file in the same change. When a change introduces a new contract, seam, or boundary with no existing doc, create a new doc file under `docs/` describing it. Update docs only for contracts that actually changed — there is no implementation-step log to maintain.

Trigger branches (one per branch):

- Schema change → `docs/PlotPin campaign.json Schema v1.md` and `schemas/campaign.schema.v1.json`
- Seam interface change → `docs/PlotPin Architecture & Design Doc.md`
- Build rule / invariant / terminology change → `docs/PlotPin Technical Specification.md` and this file (`AGENTS.md`)
- New seam / boundary / contract → new doc file under `docs/`

Completion criteria:

- Every modified documented contract has its doc updated in the same change
- No doc states something the implementation no longer does
- Every new contract, seam, or boundary introduced has a doc file

```
# Module dependency rules (enforced by dependency-cruiser in CI)
ui → store → domain → (nothing)
ui → store → storage (save orchestration only; bytes, no domain logic)
ui → viewport (bridge only)
storage/ (TS client) → domain (types only)   # and nothing above it
viewport/ → domain (types only)
domain/ → nothing              # pure, no imports above it
Rust core → serde/jsonschema only
```

## Invariants (all release-blocking, all automated)

| ID | Statement |
|----|-----------|
| INV-1 | Crash at any save instruction leaves old *or* new complete valid file |
| INV-2 | Saving invalid state is impossible |
| INV-3 | Recovery never drops data silently (quarantine + `campaign.recovery-report.md`) |
| INV-4 | Pin/panel deletion is soft in session (undoable), hard only after confirm + successful save |
| INV-5 | PlayerProjection contains zero entities with `playerVisible === false`, including nested panel bodies and link targets; exports/screenshots/clipboard in Player Mode read the projection |
| INV-6 | Ghost Preview never reaches Player Mode, export, screenshot, or sharing contexts |

Property tests: crash-injection across the pipeline (INV-1), `apply ∘ inverse = identity` for every command (undo), randomized-doc leak sweep + rapid-toggle fuzzing (INV-5/6). Fixtures: F0 smoke, F1 referential stress, **F2 perf gate** (8000×6000, 500+ pins), F3/F4 advisory, F-crash, F-leak adversarial visibility mixes.

## Performance budgets (G4)

p95 input-to-frame < 100 ms per interaction class (pan/zoom/add/drag) on F2; cold start ≤ 3 s on F2; mode-toggle + projection build ≤ 150 ms on F2 (advisory); ghost layer must not regress P-1. Red path binds: G4 failure at Day 4 ⇒ Kill or one time-boxed 2-day Tiling pivot; second red kills. Tiling (R1.4) lands behind the Viewport Seam, never before.

## Stack & layout

Tauri 2 · React 18 · TypeScript strict · Leaflet 1.9 `CRS.Simple` · Zustand (serializable domain state only) · Vitest + Playwright + property tests. Toolchain pinned via `.nvmrc` + `package.json` engines.

```
src/domain/      # types, schema binding, commands + inverses, playerProjection.ts
src/storage/     # TS client over Rust core (the ONLY door to disk)
src/viewport/    # RasterSource, CoordMapper, CanvasLayer, HitTest, overlays
src/ui/          # React components incl. ViewModeToggle, GhostLayer, read-only Player Pin Card
src/store/       # Zustand stores (ui / campaign / status / undo, cap 100, coalesced text)
src-tauri/       # load_campaign, save_campaign, lock/unlock, probe_asset + atomic pipeline
schemas/         # campaign.schema.v1.json — normative grammar, validated on load AND write
tests/fixtures/ # F0–F4, F-crash, F-leak (deterministic generator)
docs/ADRs/       # one ADR per seam + one for the PlayerProjection boundary (DoD)
```

## Open questions — do not decide unilaterally

DD-1 `journalLinks` derived projection (recommended) vs author-editable · DD-2 default locale DE/EN · DD-5 GM/Player shortcuts · DD-6 route-recording interaction · DD-7 pin-overlap rule (interim: "offset + expand on hover" behind a constant) · OQ1 brand · OQ4 packaging · OQ6 georeferencing (default: no; if ever reversed, sidecar field only, never in render path). Flag: Roadmap dating (22 Feb vs 07 Mar 2027; Stage 1 from 7 Dec vs Stage 0 ending 5 Dec) needs PM confirmation.
