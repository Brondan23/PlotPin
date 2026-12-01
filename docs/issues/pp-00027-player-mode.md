[pp-00027] Build view-mode toggle and Player Mode rendering from the projection

## Description

Milestone M3 opener (PM scope-guard satisfied: GM core flow M2 is complete — Player Mode may now take priority). Implements FR-7 per Technical Specification v1.1 §6 and the frozen Design Handoff Rev. 0.3/0.4:

**C15 View-Mode Toggle** (frozen decision record: Segmented Control in the top bar; label/switch alternatives rejected and documented):
- Permanent mode visibility: the active mode must be **always visible** — a GM must never be uncertain which view is on screen (spoiler-leak-by-confusion is the failure mode this decision guards).
- Mode state lives in the store; switching re-projects via [pp-00015], never re-loads the map (seam contract from [pp-00018]).
- Keyboard shortcuts (candidate G/P) are **reserved but not assigned** — DD-5 open until alpha.

**Player Mode rendering** — exclusively from `PlayerProjection`:
- **C16 Route Overlay**: gold line with dark casing, from projected routes.
- **C17 Party Position Marker**: current position + trail from `partyPosition`.
- Visited pins render the frozen ✓ badge ("Visited on <date>" from `visitedAt`).
- Read-only navigation only: pan/zoom, pin selection; all mutating commands structurally unreachable — enforced by the projection boundary, not by disabling buttons.

Epic: playermode. Depends on [pp-00015] (boundary + property tests green), [pp-00018], [pp-00020]. Blocks [pp-00028], [pp-00025], [pp-00033]...

*Source: Technical Specification v1.1 §6 (FR-7), §5.6; Design Handoff Rev. 0.3/0.4 (screens 7–9); Breakdown PP-030/PP-031.*

## Acceptance Criteria

- [ ] Segmented Control in the top bar with permanently visible active mode; the frozen decision record (rejected alternatives documented) is honored in implementation notes.
- [ ] Player Mode renders only projected entities: pins with `playerVisible===true`, gold-cased routes, party marker, visited badges; F-leak fixture variants show zero GM-only content on screen (asserted by DOM/render-tree snapshot against the projection).
- [ ] No mutating command is reachable in Player Mode (structural test: command dispatcher refuses mutations when mode is player, independent of UI state).
- [ ] Mode toggle re-projects without map reload and without state loss; toggle latency within the P-6 advisory budget (formal measurement in [pp-00033]).
- [ ] Mode state and Player Mode strings use the frozen Player-View copy set (DE/EN catalog slots from [pp-00025]).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] INV-5/6 property suites still green after Player Mode UI exists (they were green before it — that was the point of [pp-00015]).
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §6 (FR-7), §5.6; Breakdown PP-030/031.*
