[pp-00010] Bootstrap project scaffold (React 18, TypeScript strict, Zustand, Tauri 2)

## Description

Milestone M1 opener. Creates the PlotPin application skeleton per Technical Specification v1.1 §2/§3.2:

- React 18 + TypeScript in **strict mode** (zero `any` in domain/storage/viewport — enforced, not encouraged).
- Zustand (or equivalent minimal store) for state; stores hold only serializable domain state, one directional flow Store → View.
- Tauri 2 shell as app target (browser prototype allowed in Stage 0 only — after M0, production work targets Tauri).
- Directory skeleton per spec §3.2: `src/domain`, `src/storage`, `src/viewport`, `src/ui`, `src/store`, `schemas/`, `tests/`, `docs/`.
- Toolchain pinned (`.nvmrc`, `package.json` engines), Vite build, CI pipeline with lint + unit tests green.
- Lint rules encoding product constraints: no `any` in the three domain layers; **no network calls** (lint fails on `fetch`/socket imports — zero-network is CI-enforced, per spec).

Epic: foundation. Unblocks [pp-00011] and all subsequent implementation issues. Blocks nothing else in M0; requires M0 gate green.

*Source: Technical Specification v1.1 §2, §3.2; Breakdown PP-010.*

## Acceptance Criteria

- [ ] App boots in a Tauri 2 window on the reference machine; `npm run build` and `npm run test` pass.
- [ ] TypeScript strict mode is active; a deliberate `any` in `src/domain|storage|viewport` fails lint.
- [ ] A deliberate `fetch` import fails lint/CI (zero-network rule enforced).
- [ ] Directory skeleton matches spec §3.2; toolchain versions pinned and CI installs reproducibly.
- [ ] CI pipeline (lint + unit) runs on push and is green on the bootstrap commit.

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Build green, tests added where meaningful (smoke test that the app mounts).
- [ ] README quickstart drafted (how to run, how to test).
- [ ] Related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §2, §3.2, §13; Breakdown PP-010.*
