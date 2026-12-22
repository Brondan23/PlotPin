# PlotPin — Agent Guide

Local-first single-user campaign mapper. Tauri 2 + React 18 + TypeScript strict + Leaflet 1.9 (`CRS.Simple`). No database, no network, no telemetry.

This file governs agent behaviour. Frozen product contracts in `docs/` outrank it and any issue text. Precedence on conflict: Technical Specification, then Architecture & Design Doc.

## Working model

Branch for every change. Never commit to `main`. Branch format: `<type>/<slug>`, type one of `feature`, `bugfix`, `docs`, `refactor`, `chore`, `test`. With an issue number, insert it: `<type>/pp-<NNNNN>-<slug>`. After a merge, fast-forward local `main` to `origin/main`. Merge only on explicit instruction. Done means: the tier verify steps pass, docs match any contract change in the same commit, and every invariant touched has its test run.

| Tier | Applies to | Verify | Review |
|------|-----------|--------|--------|
| Fast | README, typos, prose docs. No contract text, no `src/`, `src-tauri/`, `schemas/`, no lint or build config | Run typecheck/lint only when the change touches files those commands read (lint config, tsconfig, `package.json`). Record the checks done. | Self-check. No `code-review` loop. |
| Standard | `src/` changes that do not touch INV-1..6, plus lint or build config changes | `npm run typecheck`, `npm run lint`, targeted tests for the touched area | One `code-review` pass. Fix blockers, re-check, then PR-ready. |
| Heavy | Touches INV-1..6, Rust core, `playerProjection.ts`, schema JSON, or contract text in Technical Specification §4–5 | Standard, plus INV-1..6 tests for the touched invariant and schema round-trip | Review loop until zero findings. CI green before PR opens. |

Build in dependency order when starting a layer from scratch: `domain/` → Rust core + `storage/` → `viewport/` → React shell + store → panels/lookup/links/recovery → Playwright E2E. Each layer compiles and tests green before the next.

## Rules that are not lint-enforced

- **Terminology.** Pin / Map / Campaign / Event in UI, docs and copy; `marker` is a code type only; `journalLinks` renders as "Event Links".
- **Mutations** go through `dispatch(command)` in `src/domain/` (apply → inverse → mark dirty → `AutosaveScheduler.tick()`). Components dispatch, never mutate state.
- **Docs move with the contract.** Same commit: schema change → `schemas/` + Tech Spec §4.2; seam → Architecture Doc; build rule/invariant/terminology → Tech Spec + this file; new boundary → new file in `docs/`. No contract change, no doc change.

**Already enforced — run `npm run lint` and do not work around it:** zero-network, seam dependency
direction (depcruise), Player-Mode boundary (`plotpin/no-gm-store-read`), zero `any` in
domain/storage/viewport, no `setState` in `ui/`.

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

## Open questions

Do not decide these unilaterally: DD-1 (`journalLinks` derived vs author-editable), DD-2 (default locale), DD-5 (GM/Player shortcuts), DD-6 (route-recording interaction), DD-7 (pin-overlap rule; interim "offset + expand on hover" behind a constant), OQ1 (brand), OQ4 (packaging), OQ6 (georeferencing; default no, sidecar only if reversed, never in the render path). Full register: Technical Specification §12.
