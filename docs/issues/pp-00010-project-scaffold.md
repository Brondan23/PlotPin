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

- [x] App boots in a Tauri 2 window on the reference machine; `npm run build` and `npm run test` pass.
- [x] TypeScript strict mode is active; a deliberate `any` in `src/domain|storage|viewport` fails lint.
- [x] A deliberate `fetch` import fails lint/CI (zero-network rule enforced).
- [x] Directory skeleton matches spec §3.2; toolchain versions pinned and CI installs reproducibly.
- [x] CI pipeline (lint + unit) runs on push and is green on the bootstrap commit.

## Definition of Done

- [x] All acceptance criteria met.
- [x] Build green, tests added where meaningful (smoke test that the app mounts).
- [x] README quickstart drafted (how to run, how to test).
- [x] Related documentation/index updated (if the repo keeps one).

## Outcome

Scaffold landed on `pp-00010-project-scaffold`:

- React 18.3.1 + Zustand 5.1.0 + Vite 7.3.8; Tauri 2.13.0 CLI/API and a
  minimal `src-tauri/` shell (no commands, no plugins, no updater).
- `src/main.tsx`, `src/ui/App.tsx`, typed store shape, and a jsdom mount smoke
  test. `npm run typecheck`, `npm run lint`, `npm run test`, and
  `npm run frontend:build` are green locally.
- Negative lint probes confirmed: `any` in `domain/` and `fetch` in `ui/` both
  fail ESLint, then were removed.
- CI gained `npm run frontend:build`; native Tauri build stays local because it
  needs Rust + WebKit system dependencies.

**Native build verified** on the CachyOS reference machine (`npx tauri info`
green for webkit2gtk-4.1, rsvg2, rustc, cargo, rustup). `npm run build`
compiled `plotpin` in release mode and produced `.deb`, `.rpm`, `.AppImage`,
and pacman bundles. The identifier was changed from `dev.plotpin.app` to
`dev.plotpin.desktop` to clear Tauri's macOS bundle-extension warning.
`src-tauri/Cargo.lock` is committed so the Rust resolution is reproducible.

**Verification:** the project owner confirmed the interactive Tauri window on
the CachyOS reference machine and a green CI run on push (2026-12-03). The
earlier Freedesktop-container limitation was environmental only; no code work
remains open for this issue.

*Source: Technical Specification v1.1 §2, §3.2, §13; Breakdown PP-010.*
