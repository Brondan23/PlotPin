[pp-00031] Implement read-only player pin card and player strings

## Description

Milestone M3 tail. Completes the Player Mode read-only experience per Technical Specification v1.1 §6 (FR-7) and the frozen wireframe (Screen 7):

- **C18 Player Pin Card (read-only):** selecting a pin in Player Mode opens the side panel as a read-only card — panel body rendered from the projection, "Visited on <date>" line from `visitedAt`, no editing affordances.
- **Structural enforcement:** the card component consumes `PlayerProjection` only (typed via `pinCardReadonly: true` from [pp-00015]) — no editor component may mount in the Player Mode render tree; enforcement is structural (typing + lint boundary), not UI state disabling.
- **Player-Mode strings:** frozen Player-View copy set from the UX-Copy freeze (DE/EN), adopted verbatim; no ad-hoc wording ("Visited on 12 Nov 2026" pattern from the frozen wireframe).
- Error/empty states in Player Mode inherit Recovery/Save UX but never show GM-only hints ([pp-00025] catalog slots for player surfaces).

Epic: playermode. Depends on [pp-00027] (mode machinery + projection rendering), [pp-00025] (catalog slots).

*Source: Technical Specification v1.1 §6 (FR-7), §9; Wireframe Iteration 3 (Screen 7); Breakdown PP-032/PP-033.*

## Acceptance Criteria

- [ ] Player pin card renders title/body/visited-line from the projection; body is the sanitized CommonMark output ([pp-00019] renderer).
- [ ] No editor component mounts in Player Mode (structural snapshot test on the render tree).
- [ ] "Visited on <date>" line formats per the frozen copy pattern, localized DE/EN.
- [ ] All Player Mode user-facing strings come from the frozen copy slots; a catalog-completeness check passes for player surfaces.
- [ ] Recovery/Save UX in Player Mode contains zero GM-only information (inspected via copy audit on error-path strings used in player mode).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §6, §9; Breakdown PP-032/033.*
