[pp-00015] Implement playerProjection with lint-enforced INV-5 boundary

## Description

Milestone M1 — the earliest possible landing of the spoiler-leak defense. Implements `src/domain/playerProjection.ts`: the **single boundary** through which Player Mode reads data, per Technical Specification v1.1 §5.6 (corresponds to INV-V in the frozen design handoff).

Scope:
- Pure function `projectPlayerView(doc: CampaignDoc): PlayerProjection` including only: pins with `playerVisible === true`, routes with `playerVisible === true`, `partyPosition`, visited badges (`visitedAt`), and panel bodies of player-visible pins. GM-only panel bodies are **structurally absent**, not flagged.
- Projection type `PlayerProjection` with `pinCardReadonly: true` marker (used by M3 UI, typed here).
- Memoization strategy: computed once per mode entry and per dispatch delta; never re-derived per frame (P-6 budget belongs to [pp-00033], but the computation must be incremental-friendly from day one).
- **Lint-enforced boundary**: an ESLint rule forbidding direct `store.campaign` access from any player-mode UI module — the architectural promise becomes machine-checked, not aspirational.
- Declared INV-6 exception site: a typed distinction (ghost-preview containers exist only in GM Mode and are formally outside this projection) reserved in the type system, so the exception is documented at the boundary itself per the Q19 ruling.

The property test proving INV-5 must be green here, before any Player Mode UI exists — that is the point of scheduling this in M1.

Epic: leak. Depends on [pp-00011]. Blocks [pp-00030], [pp-00031], [pp-00034], [pp-00030].

*Source: Technical Specification v1.1 §5.6, §5.7; Breakdown PP-015.*

## Acceptance Criteria

- [ ] `projectPlayerView` is a pure function with no I/O and no store dependency; included/excluded entity classes match §5.6 exactly (property-tested).
- [ ] Property test: for randomized campaign documents (adversarial visibility mixes from F-leak), the projection contains **zero** entities with `playerVisible === false` — including nested panel bodies and event-link targets.
- [ ] GM-only panel bodies are structurally absent from the projection (not present-but-flagged), verified by property test.
- [ ] ESLint rule blocks `store.campaign` access from player-mode UI modules; the rule is active in CI (test: a deliberate violation fails the build).
- [ ] The INV-6 ghost exception is represented as a type-level distinction at the boundary with explanatory documentation, per the Q19 audit requirement.
- [ ] Property test suite runs in CI as release-blocking (labeled/marked so [pp-00034] includes it in the release gate).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Property tests are deterministic and run on every CI pass; F-leak fixtures integrated.
- [ ] Build green; ADR or design-note for the projection boundary updated (spec §13 requires this ADR).

*Source: Technical Specification v1.1 §5.6, §5.7, §13; Breakdown PP-015.*
