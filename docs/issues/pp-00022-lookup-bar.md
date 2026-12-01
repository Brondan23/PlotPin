[pp-00022] Implement global lookup bar meeting the 3-interaction budget

## Description

Milestone M2, critical path. Implements the lookup feature per Technical Specification v1.1 §6 (FR-4) — product Goal G2: **finding any entity must take at most 3 user interactions** (open bar → type → pick). This is an acceptance criterion verified in E2E, not an aspiration.

Scope:
- Global lookup bar (Ctrl/Cmd+K): fuzzy substring search across pins, panels, and maps (name + panel body text).
- Results grouped by type, keyboard-navigable (arrow keys + Enter), Escape closes.
- Selecting a result centers the viewport on the pin and/or opens the panel — navigation actions count as interactions, so the budget is measured to *result*, not to highlight.
- Search runs against the loaded document through the store; Player Mode lookup (if kept) operates on the projection only — a GM-only pin must never be findable via search in Player Mode (leak surface class; tested with F-leak variants).
- UX/Copy strings from the frozen copy spec (DE/EN catalog), no ad-hoc wording.

Epic: lookup. Depends on [pp-00018] (viewport navigation target), [pp-00021] (panel corpus), [pp-00029] (i18n catalog); the G1/G2 funnel dependencies in the empty state land via [pp-00027].

*Source: Technical Specification v1.1 §6 (FR-4), §13 (E2E acceptance); Breakdown PP-026.*

## Acceptance Criteria

- [ ] Ctrl/Cmd+K opens the bar; fuzzy substring search covers pins, panels, and maps (name + body).
- [ ] Selecting a result centers the viewport on the pin and/or opens its panel; the full open-type-pick path is measurable and lands at <= 3 interactions in an E2E test (release-blocking per spec §13).
- [ ] Results are grouped by type and keyboard-navigable; Escape and blur close cleanly.
- [ ] In Player Mode, search operates exclusively on the projection — F-leak adversarial fixtures prove GM-only entities are unfindable.
- [ ] All user-facing strings come from the i18n catalog (DE/EN), honoring the terminology contract.

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] E2E test (<= 3 interactions) is part of the release-gate suite ([pp-00034]).
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §6, §13; Breakdown PP-026.*
