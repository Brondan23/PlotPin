[pp-00015] Implement playerProjection with lint-enforced INV-5 boundary

## Description

Milestone M1 — the earliest possible landing of the spoiler-leak defense. Implements `src/domain/playerProjection.ts`: the **single boundary** through which Player Mode reads data, per Technical Specification v1.1 §5.6 (corresponds to INV-V in the frozen design handoff).

Scope:
- Pure function `projectPlayerView(doc: CampaignDoc): PlayerProjection` including only: pins with `playerVisible === true`, routes with `playerVisible === true`, `partyPosition`, visited badges (`visitedAt`), panel bodies of player-visible pins, Event Links with both endpoints included, and maps referenced by included content/`partyPosition` (see the §5.6 amendment). GM-only panel bodies are **structurally absent**, not flagged.
- Projection type `PlayerProjection` with `pinCardReadonly: true` marker (used by M3 UI, typed here).
- Memoization strategy: computed once per mode entry and per dispatch delta; never re-derived per frame (P-6 budget belongs to [pp-00033], but the computation must be incremental-friendly from day one).
- **Lint-enforced boundary**: an ESLint rule forbidding direct GM-slice access (`campaign`, `deletionSession`, `undo`) from any player-mode module — the architectural promise becomes machine-checked, not aspirational.
- Declared INV-6 exception site: a typed distinction (ghost-preview containers exist only in GM Mode and are formally outside this projection) reserved in the type system, so the exception is documented at the boundary itself per the Q19 ruling.

The property test proving INV-5 must be green here, before any Player Mode UI exists — that is the point of scheduling this in M1.

Epic: leak. Depends on [pp-00011]. Blocks [pp-00016], [pp-00017], [pp-00027], [pp-00030], [pp-00031], [pp-00034].

*Source: Technical Specification v1.1 §5.6, §5.7; Breakdown PP-015.*

> **Scope notes (pp-00015):**
> - F-leak ships as the seeded generator `tests/fixtures/leakCases.ts`. pp-00016 owns the committed `F-leak.campaign.json` + manifest because it depends on this issue.
> - An additive `panels[].playerVisible` override is out of scope and tracked in <https://github.com/Brondan23/PlotPin/issues/71>.
> - Tech Spec §5.6/§5.7 were amended in this change to include linked maps, the panel union rule, both-endpoint Event Links and the three-slice lint scope. The AC wording below matches the amended text.
> - `journalEntryIds` referential semantics remain open (DD-1); D4 filters fail-closed against included entity ids.

## Acceptance Criteria

- [x] `projectPlayerView` is a pure function with no I/O and no store dependency; included/excluded entity classes match §5.6 as amended (property-tested).
- [x] Property test: for randomized campaign documents (adversarial visibility mixes from F-leak), the projection contains **zero** entities with `playerVisible === false` — including nested panel bodies, event-link targets, and unreferenced maps.
- [x] GM-only panel bodies are structurally absent from the projection (not present-but-flagged), verified by property test.
- [x] ESLint rule blocks `store.campaign` (and the `deletionSession`/`undo` GM slices) from every player-named module, including viewport overlays; the rule is active in CI (test: a deliberate violation fails the build).
- [x] The INV-6 ghost exception is represented as a type-level distinction at the boundary with explanatory documentation, per the Q19 audit requirement.
- [x] Property test suite runs in CI as release-blocking (labeled/marked so [pp-00034] includes it in the release gate).

## Definition of Done

- [x] All acceptance criteria met.
- [x] Property tests are deterministic and run on every CI pass; F-leak generator integrated (committed fixture files land in pp-00016).
- [x] Build green; ADR or design-note for the projection boundary updated (spec §13 requires this ADR).

## Evidence

- Boundary: `src/domain/playerProjection.ts`; cases LK1–LK10/LK13–LK15 in `tests/domain/playerProjection.test.ts`. Hidden/visible inclusion is checked against an independent oracle (`expectedProjection` in `tests/fixtures/leakCases.ts`) that derives the boundary from the source document and flags, never from the projection output.
- Property corpus: `tests/fixtures/leakCases.ts`; 50 seeded documents, each validated with `validateCampaignDoc` before the sweep.
- Type-level INV-6: `tests/domain/playerProjection.types.test.ts` (LK11) — container brand, element brand and brand-required assertions; also covered by `npm run typecheck`.
- Lint: `tools/eslint-rules/no-gm-store-read.js`, `eslint.config.js`, `tests/meta/player-boundary-lint.test.ts` (LK12/LK16) — literal, constant-folded, dynamic (fail-closed) and reflective store reads; capitalised directory globs; every real player-named module under `src/` asserted covered; CI runs `npm run lint`.
- Freeze depth: projected Pins copy and freeze `panelIds`, `geometry` and `journalEntryIds`, so a player surface cannot write into the live document (LK14).
- Release gate: `docs/design/leak-testing.md`, `npm run test:leak`, CI step in `.github/workflows/ci.yml`; MT1/MT2 guard both matrices.
- Contracts: `docs/PlotPin Technical Specification.md` §5.6/§5.7 amendment; `docs/ADRs/ADR-003-player-projection.md` amendment (2026-12-11).

*Source: Technical Specification v1.1 §5.6, §5.7, §13; Breakdown PP-015.*
