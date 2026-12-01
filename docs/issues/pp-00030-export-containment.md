[pp-00030] Restrict export, screenshot, and share paths to the PlayerProjection

## Description

Milestone M4. Implements the export/share containment per Technical Specification v1.1 §5.6 (verification item 3, Q19 mandatory equipment):

- All export-like functions — **image export, screenshot function, clipboard payloads, any future share surface** — must operate on `PlayerProjection` when Player Mode is active; in GM Mode they operate on the full document (explicit, not accidental).
- **"Ghost ON + Player Mode" must never reach any of these paths**: the leak test from Q19 is implemented here as a release-blocking case (same hardness class as INV-1, verified on the export pipeline).
- Export implementation basics: map-frame image export at current viewport (including visible overlays, badges, route line) in GM and Player Mode.
- The path-level rule: exports consume the same entity set the screen renders — no separate "export" data assembly that could diverge from the render tree (divergence risk is exactly how leaks happen).

Epic: leak. Depends on [pp-00027] (projection + mode), [pp-00025] (ghost guard).

*Source: Technical Specification v1.1 §5.6 (verification 3), §6 (FR-8 equipment); Q19 ruling; Breakdown PP-042.*

## Acceptance Criteria

- [ ] Image export and clipboard paths derive their content from the projection when Player Mode is active (structural test, not visual inspection only).
- [ ] Leak test case (release-blocking): with Ghost ON and Player Mode active, exported/screenshot/clipboard outputs contain zero GM-only entities and zero ghost content (verified on F-leak fixtures with adversarial mixes).
- [ ] GM Mode export explicitly includes full document content (and is visually distinguished as such in the UI, so the GM knows what they are exporting).
- [ ] Export and render consume the same entity source (single data-assembly function; divergence test guards it).
- [ ] No share/export surface bypasses the containment (grep/architecture test: no export path reads `store.campaign` directly — extends the [pp-00015] lint boundary to export modules).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Leak test cases are part of the release-gate suite ([pp-00035]).
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §5.6, §6; Breakdown PP-042.*
