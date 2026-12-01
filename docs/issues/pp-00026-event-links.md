[pp-00026] Implement event links with backlinks and integrity-safe deletion

## Description

Milestone M2 tail. Implements event links (journal links) per Technical Specification v1.1 §6 (FR-5):

- Directed links between pins and panels (`journalLinks`), created from pin/panel context menu or `[[]]`-style autocomplete inside panel markdown (rendered as clickable links).
- **Backlinks view**: selecting an entity lists everything linking to it.
- Integrity enforced at load (S3, via [pp-00011]/[pp-00014] quarantine); deleting an entity deletes its incident links after confirm (cascade contract shared with [pp-019]).
- DD-1 open: `journalLinks` are stored in the document per the frozen schema. If DD-1 resolves to "derived projection", the stored list becomes a derived artifact — model the command/query separation so the flip changes the write side only. No speculative implementation; the decision is tracked in open questions.

Epic: panels. Depends on [pp-00019] (panel editor + markdown), [pp-019] (pin CRUD).

*Source: Technical Specification v1.1 §6 (FR-5), §12 (DD-1); Breakdown PP-025.*

## Acceptance Criteria

- [ ] Links can be created from pin and panel context menus and via `[[]]` autocomplete in panel markdown; they render as clickable links in preview.
- [ ] Backlinks view lists, for any selected entity, all entities linking to it, in both directions reachable from the selection UX.
- [ ] Deleting a linked entity removes its incident links only after explicit confirm (same dialog contract as [pp-019]: enumerate affected links).
- [ ] Loading a document with dangling links (F1 fixture) quarantines them per the recovery-report contract — no crash, no silent drop.
- [ ] Player Mode behavior: links created on GM-only entities must not surface through the projection (covered by F-leak tests once Player Mode UI exists; interface prepared now).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §6, §12; Breakdown PP-025.*
