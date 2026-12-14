# PlotPin — Agent Guide

Local-first single-user campaign mapper. Tauri 2 + React 18 + TypeScript strict + Leaflet 1.9 (`CRS.Simple`). No database, no network, no telemetry.

This file governs agent behaviour. Frozen product contracts in `docs/` outrank it and any issue text. Precedence on conflict: Technical Specification, then Architecture & Design Doc. (`schemas/campaign.schema.v1.json` is the normative schema grammar; the old Schema v1 draft is archived under `docs/archive/` and is not a contract.)

## Working model

Branch for every change. Never commit to `main`. Branch format: `<type>/<slug>`, type one of `feature`, `bugfix`, `docs`, `refactor`, `chore`, `test`. With an issue number, insert it: `<type>/pp-<NNNNN>-<slug>`. After a merge, fast-forward local `main` to `origin/main`. Merge only on explicit instruction. Done means: the tier verify steps pass, docs match any contract change in the same commit, and every invariant touched has its test run.

| Tier | Applies to | Verify | Review |
|------|-----------|--------|--------|
| Fast | README, typos, prose docs. No contract text, no `src/`, `src-tauri/`, `schemas/`, no lint or build config | Run typecheck/lint only when the change touches files those commands read (lint config, tsconfig, `package.json`). Record the checks done. | Self-check. No `code-review` loop. |
| Standard | `src/` changes that do not touch INV-1..6, plus lint or build config changes | `npm run typecheck`, `npm run lint`, targeted tests for the touched area | One `code-review` pass. Fix blockers, re-check, then PR-ready. |
| Heavy | Touches INV-1..6, Rust core, `playerProjection.ts`, schema JSON, or contract text in Technical Specification §4–5 | Standard, plus INV-1..6 tests for the touched invariant and schema round-trip | Review loop until zero findings. CI green before PR opens. |

Build in dependency order when starting a layer from scratch: `domain/` → Rust core + `storage/` → `viewport/` → React shell + store → panels/lookup/links/recovery → Playwright E2E. Each layer compiles and tests green before the next.

## Non-negotiables

- **Terminology.** UI strings, docs, and UX copy say Pin / Map / Campaign / Event. `marker` appears in code types only. `journalLinks` renders as "Event Links".
- **Mutations go through `dispatch(command)`** in `src/domain/`: apply → push inverse → mark dirty → `AutosaveScheduler.tick()` (2 s idle debounce). Components dispatch; they never mutate store state directly.
- **Player Mode boundary is one function:** `projectPlayerView(doc): PlayerProjection` in `src/domain/playerProjection.ts`. Player Mode renders from the projection: visible pins, visible routes, `partyPosition`, visited badges, panel bodies of visible pins (a panel is included only when a referencing Pin is player-visible and the panel is not force-hidden via `panels[].playerVisible === false`; absent derives, `true` is a no-op — S9), Event Links with both endpoints included, and maps referenced by included content. Pin/route `playerVisible` defaults to `false`; an unset field hides. Player-named modules may not read `campaign`, `deletionSession` or `undo` (lint-enforced). Ghost Preview (15% opacity, non-interactive, GM Mode only) is the declared INV-6 exception, typed as such, behind its top-bar kill-switch.
- **Frame path stays clean.** React drives authoring through commands. Leaflet drives viewport through events. Zero React reconciliation during pan/zoom. `CoordMapper` in `viewport/` owns zoom arithmetic; code outside `viewport/` does not multiply by zoom factors.
- **Rust owns writes.** tmp → fsync → rotate `.bak` → rename → fsync dir. TS validates before save, Rust re-validates. `.bak` holds the newest file proven hydratable (schema + containment + no hard integrity finding; quarantine-class findings may remain and are repaired on load — see `docs/GLOSSARY.md`). Corrupt live files become `campaign.json.corrupt-<ts>` and stay there. The app never boots an empty campaign over existing files.
- **Two seams only:** `storage/` for persistence, `viewport/` for raster, coord transforms, and overlays. Dependency direction: `ui → store → domain`; `ui → viewport` (bridge only); `storage/`, `viewport/ → domain` (types only); `domain/` imports nothing above it. Enforced by lint and dependency-cruiser.
- **Zero network.** `fetch`/socket imports fail lint. No telemetry, no analytics, Tauri updater disabled.
- **TypeScript strict, zero `any`** in `domain/`, `storage/`, `viewport/`.

## Contracts: read on demand

Load the doc your change touches before editing code that implements it.

| Trigger | Read |
|---------|------|
| Any schema, persistence, or lock change | Technical Specification §4–5; `schemas/campaign.schema.v1.json` is the normative grammar |
| Player Mode, Ghost Preview, visibility, export/share | Technical Specification §5.6–5.7, §6 FR-7/FR-8 |
| Seam interface, store shape, command flow | Architecture & Design Doc |
| Layout, tokens, visible UI structure | Visual UX Wireframes (Iteration 4) |
| Performance work or fixture changes | Technical Specification §7–8 |

Invariants INV-1..6, performance budgets, fixtures (F0–F4, F-crash, F-leak), and the Definition of Done live in the Technical Specification (§5.3, §5.6, §7, §8, §13). This file points there instead of copying them; a copy would drift.

## Skills

Load at the start of the matching phase. Trivial Fast-tier changes need none of these.

| Phase | Skills |
|-------|--------|
| Planning, seams, architecture decisions | `plotpin-guardrails`, `codebase-design`|
| Implementation | `clean-code`, `tdd`, `frontend-design` (only for UI work) |
| Documentation | `writing-for-agents`, `writing-docs` per the tier table above |
| Reviewing | `code-review`, `clean-code`, `codebase-design` |
| Pull Request | `pr`|


## Documentation contract

Update the doc in the same change when your change alters a documented contract: schema → `schemas/campaign.schema.v1.json` + Technical Specification §4.2; seam interface → Architecture Doc; build rule, invariant, or terminology → Technical Specification + this file; new contract or boundary → new file under `docs/`. Change no doc for a change that alters no contract.

## Open questions

Do not decide these unilaterally: DD-1 (`journalLinks` derived vs author-editable), DD-2 (default locale), DD-5 (GM/Player shortcuts), DD-6 (route-recording interaction), DD-7 (pin-overlap rule; interim "offset + expand on hover" behind a constant), OQ1 (brand), OQ4 (packaging), OQ6 (georeferencing; default no, sidecar only if reversed, never in the render path). Full register: Technical Specification §12.
