[pp-00021] Implement panel editor with CommonMark subset and asset handling

## Description

Milestone M2, critical path. Implements panels per Technical Specification v1.1 §6 (FR-3) and §4.4:

- Panel editor: markdown textarea with live preview toggle.
- CommonMark subset only: headings, emphasis, lists, links, code blocks, blockquotes, images referencing `assetPaths`. **No arbitrary HTML.** Sanitized, deterministic rendering (parser choice: `marked` or equivalent, per spec).
- Asset attachment: file picker copies the file into `assets/` and references it relatively in the panel's `assetPaths`.
- Panel state participates in the dirty state and the atomic save pipeline (no separate save path).
- **Player Mode contract pre-wiring**: panel bodies render from the document in GM Mode; the player-facing renderer consumes the projection only ([pp-00015] boundary) — a GM-only panel must never reach the Player Mode render tree, which this issue respects by reading through the same projection interface once Player Mode exists.
- Pin↔panel binding: create/open panels from a pin, attach/detach via `panelIds` (binding UI in this issue; pin card layout from the frozen contract).

Epic: panels. Depends on [pp-00011] (schema) and [pp-00012] (save pipeline); pairs with [pp-00019].

*Source: Technical Specification v1.1 §4.4, §6 (FR-3); Breakdown PP-024.*

## Acceptance Criteria

- [ ] Editor supports the frozen CommonMark subset; live preview reflects it faithfully; unsupported constructs (arbitrary HTML, scripts) are stripped by the sanitizer ( XSS-style security test required, not assumed).
- [ ] Rendering is deterministic: same input yields identical output (test with snapshot or equivalent).
- [ ] File attachments are copied into `assets/` and referenced relatively; moving the campaign folder keeps attachments working.
- [ ] Pin→panel→edit→autosave flow works end-to-end; panel changes participate in the unified dirty state.
- [ ] Panels with visibility-restricted pins cannot render their body via any path other than the projection boundary once Player Mode lands (interface prepared; enforced fully in [pp-00032]).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Sanitizer test suite runs in CI (release-blocking classification handled by [pp-00034]).
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §4.4, §6; Breakdown PP-024.*
