[pp-00024] Implement multi-map management and map switcher

## Description

Milestone M2. Implements multi-map support per Technical Specification v1.1 §6 (FR-1/FR-6) and schema rule S5 — `maps` is an **array** (decision D13), and multi-map must work from day one, never as a v2 migration.

Scope:
- Create additional maps (import image), rename, delete (with confirm, respecting INV-4 cascade to pins on that map).
- Map switcher: base behavior per the frozen layout contract. **The "Map-Switcher-Open-State" screen was declared frozen-contract backlog (Iteration 5) — this issue implements only the base behavior and documents the deviation** (open-question anchor, exchanged once Iteration 5 lands).
- Switching maps preserves app state (selection, dirty state, mode) — viewport re-binds through the seam ([pp-00018]) without reload.
- Deleting a map quarantines its pins per the recovery-report contract (no silent loss; cascade confirm lists affected pins/panels/links).

Epic: viewport. Depends on [pp-00018] (seam) and [pp-00012] (pipeline).

*Source: Technical Specification v1.1 §4 (S5), §6; Breakdown PP-028.*

## Acceptance Criteria

- [ ] Maps can be created (image import), renamed, and deleted; the `maps` array is the single source of truth (D13 respected everywhere — no singular `map` slips in; grep-gate added).
- [ ] Map switching re-binds the viewport through the seam with no state loss; measured switch is seamless for the user (no full app re-init).
- [ ] Map deletion presents a confirm listing affected pins, panels, and links; deletion cascades only after confirm, and quarantines entities per the recovery-report contract rather than silent-dropping.
- [ ] The open-state gap is documented in-repo (issue comment or doc note referencing the Iteration 5 backlog).
- [ ] All strings from the i18n catalog (DE/EN); terminology contract holds ("Map").

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Round-trip test: create 3 maps, populate pins on each, save, reload — all maps and pins intact.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §4 (S5), §6; Breakdown PP-028.*
