[pp-00019] Implement pin CRUD with soft-delete undo semantics

## Description

Milestone M2, critical path. Implements pin (marker) management per Technical Specification v1.1 §6 (FR-2), on top of the Viewport Seam ([pp-00018]):

- **Create**: double-click on map (or button) places a point at click position → inline editor for name/category → Enter commits, Esc cancels.
- **Move**: drag with snapping threshold of 8 screen px toward other pins.
- **Edit**: context menu — rename, recategorize, open panels, delete with confirm.
- **Delete**: confirm dialog listing attached panels and event links; **soft-delete in session (undoable), permanent only on confirmed save** (INV-4 domain half from [pp-00014]; this wires the UI contract).
- Deleting an entity deletes its incident event links after confirm (FR-5 contract).
- Every editing affordance includes the visibility toggle wiring point (`playerVisible` field), surfaced visually in [pp-00020]; this issue owns the data plumbing of the toggle.

Commands flow through the domain command layer (Store → commands), keeping the undo stack coherent (per-mode undo stacks: GM commands only — Player Mode performs no commands per FR-7).

Keyboard access to Pins follows the pp-00006 verdict: one DOM focus proxy + arrow-key virtual cursor, Enter opens the Pin card, Escape closes it; never one Tab stop per Pin. See [`docs/spike/canvas-keyboard-focus.md`](../spike/canvas-keyboard-focus.md).

Epic: pins. Depends on [pp-00012] (save pipeline) and [pp-00018].

*Source: Technical Specification v1.1 §6 (FR-2), §5.3 (INV-4); Breakdown PP-021.*

## Acceptance Criteria

- [ ] Pin create/move/edit/delete work end-to-end on a live campaign document; Esc cancels cleanly, Enter commits.
- [ ] Drag-move snaps to other pins at the 8-px threshold; snapping is a documented constant.
- [ ] Delete confirm dialog enumerates attached panels and incident event links; deleting cascades to links only after confirm.
- [ ] INV-4 honored: deletion is undoable within the session; hard deletion occurs only via confirm + successful save (tested: undo after delete but before save restores the pin and its links).
- [ ] `playerVisible` toggle is plumbed through the command layer and persisted.
- [ ] All operations keep the persistence invariants green (run existing INV suites after the PR).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] E2E happy path: create → edit → move → delete → undo → save survives app restart (reload check).
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §6 (FR-2); Breakdown PP-021.*
