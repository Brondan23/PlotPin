# Changelog

Notable changes to PlotPin. Dates are UTC. The frozen contracts in `docs/` and `AGENTS.md` outrank anything written here.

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
