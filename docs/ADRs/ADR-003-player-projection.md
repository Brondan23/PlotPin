# PlotPin ADR-003 — PlayerProjection boundary (INV-5/INV-6)

- Status: Accepted
- Date: 2026-11-29
- Context: Tech Spec §5.6 / §5.7 + FR-7 / FR-8
- Decision: Player Mode renders exclusively from
  `projectPlayerView(doc): PlayerProjection`
  (`src/domain/playerProjection.ts`, pure + memoized). It includes only
  Pins with `playerVisible === true`, routes with `playerVisible === true`,
  `partyPosition`, visited badges, and panel bodies of visible Pins.
  GM-only bodies are structurally absent, not flagged. No Player Mode
  component may read `store.campaign` (lint-enforced). Ghost Preview is a
  typed INV-6 exception: GM Mode only, 15% opacity, non-interactive,
  excluded from hit-testing, behind a global top-bar kill-switch.
- Consequences: Spoiler leaks are a data-loss-class defect, verified by
  property sweep (zero `playerVisible === false` in any projection),
  rapid-toggle fuzzing, and export/screenshot/clipboard tests running
  against the projection. `playerVisible` defaults to `false`.
- Verification: F-leak adversarial fixtures (nested GM-only panels linked
  from visible Pins, ghost-enabled docs); ≤150 ms projection build on F2.
